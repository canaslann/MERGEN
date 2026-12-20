"""Read images and scanned pages with installed Windows components only."""
import json
import os
import re
import subprocess
from io import BytesIO
from pathlib import Path

if "WINDOWS_OCR" not in globals():
    WINDOWS_OCR = Path(__file__).with_name("windows_ocr.ps1").read_text(encoding="utf8")


class OcrUnavailable(ValueError):
    def __init__(self):
        super().__init__("Windows OCR kullanılamıyor. Türkçe veya İngilizce metin tanımayı kontrol edin.")


def best_lines(results):
    def quality(item):
        text = " ".join(line["text"] for line in item["lines"]).lower()
        words = set(re.findall(r"\w+", text))
        common = ("the and for from of is to in with this" if item["language"].startswith("en")
                  else "ve bir ile için bu olan de da veya gibi")
        return (len(words.intersection(common.split())) * 3 +
                min(4, len(re.findall("[şçğıöü]", text))) + sum(c.isalnum() for c in text) * .01)
    return max(results, key=quality)["lines"]


def windows_lines(data, pages):
    if os.name != "nt":
        raise OcrUnavailable()
    command = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    try:
        result = subprocess.run([str(command), "-NoProfile", "-NonInteractive", "-Command", WINDOWS_OCR],
                                input=data, capture_output=True, check=True, creationflags=0x08000000,
                                env=dict(os.environ, MERGEN_OCR_PAGES=",".join(map(str, pages))),
                                timeout=30 + 10 * len(pages))
        rows = result.stdout.decode("utf8").strip().split("\n")
        return {p: best_lines(json.loads(row)) for p, row in zip(pages, rows, strict=True)}
    except (OSError, subprocess.SubprocessError, ValueError) as exc:
        raise OcrUnavailable() from exc


def chart_text(image, lines):
    """Only compare solid vertical bars with similar widths and a shared baseline."""
    import numpy as np
    rgb = np.asarray(image)
    high = rgb.max(axis=2)
    mask = (high - rgb.min(axis=2) > 55) & (high > 80)
    w, h = image.size
    columns = mask.sum(axis=0) > .06 * h
    edges = np.flatnonzero(np.diff(np.r_[False, columns, False])).reshape(-1, 2)
    bars = []
    for left, right in edges:
        if not .012 * w < right - left < .4 * w:
            continue
        block = mask[:, left:right]
        ys = np.flatnonzero(block.mean(axis=1) > .85)
        if len(ys) < .06 * h or len(ys) < .95 * (ys[-1] - ys[0]):
            continue
        bars.append(((left + right) / 2, right - left, ys[0], ys[-1]))
    if not 2 <= len(bars) <= 20:
        return ""
    widths = [b[1] for b in bars]
    if max(widths) > min(widths) * 1.25 or np.ptp([b[3] for b in bars]) > .015 * h:
        return ""
    labels = []
    heights = []
    for i, (center, width, top, bottom) in enumerate(bars, 1):
        near = [s for s in lines if abs((s["x"] + s["right"]) / 2 - center) < width * .65]
        below = [s for s in near if 0 <= s["y"] - bottom < .16 * h]
        above = [s for s in near if 0 <= top - s["bottom"] < .12 * h
                 and re.fullmatch(r"[%$€₺]?\s*[\d.,]+\s*%?", s["text"])]
        label = min(below, key=lambda s: s["y"])["text"] if below else f"#{i}"
        if above:
            label += " (" + max(above, key=lambda s: s["bottom"])["text"] + ")"
        labels.append(label)
        heights.append(bottom - top + 1)
    order = sorted(range(len(labels)), key=lambda i: -heights[i])
    groups = [[order[0]]]
    for i in order[1:]:
        if heights[groups[-1][0]] - heights[i] > max(2, .005 * h):
            groups.append([])
        groups[-1].append(i)
    return "Estimated bar heights, tallest first (OCR labels) " + " > ".join(
        " ≈ ".join(labels[i] for i in group) for group in groups)


def read_visual(data, pages, info):
    image = None
    if pages is None:
        from PIL import Image, ImageOps
        with Image.open(BytesIO(data), formats=["PNG", "JPEG", "BMP", "WEBP"]) as src:
            if src.width * src.height > 32_000_000:
                raise ValueError("Image too large")
            original = src.size
            src.thumbnail((2200, 2200))
            rgba = ImageOps.exif_transpose(src).convert("RGBA")
            image = Image.new("RGB", rgba.size, "white")
            image.paste(rgba, mask=rgba.getchannel("A"))
        if max(image.size) < 1000:
            image = image.resize((image.width * 2, image.height * 2))
        output = BytesIO()
        image.save(output, "PNG")
        data, pages = output.getvalue(), ["image"]
    texts = {}
    try:
        recognized = windows_lines(data, pages)
    except OcrUnavailable:
        if image is None or not info.get("_vision"):
            raise
        info["partialOcr"] = True
        recognized = {"image": []}
    for page, lines in recognized.items():
        body = "\n".join(line["text"] for line in lines).strip()
        if body:
            info["ocr"] = info.get("ocr", 0) + 1
        if image is not None:
            chart = chart_text(image, lines)
            if chart:
                info["chart"] = True
                body = chart + "\n" + body
            if info.get("_vision"):
                import base64
                image.thumbnail((768, 768))
                jpeg = BytesIO()
                image.save(jpeg, "JPEG", quality=92)
                info["image"] = base64.b64encode(jpeg.getvalue()).decode()
                info["vision"] = True
                if not body:
                    body = f"Image {original[0]} × {original[1]} px."
            elif not body:
                info["dimensionsOnly"] = True
                body = f"Image {original[0]} × {original[1]} px. No readable text. Object recognition unavailable."
        texts[page] = body
    return texts
