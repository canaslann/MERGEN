"""Opt-in local benchmark. Use generated images and an isolated history."""
import base64
import io
import json
import subprocess
import tempfile
import time

from PIL import Image, ImageDraw

from check_chat_history import ROOT, chat_env


def picture(color):
    image = Image.new("RGB", (600, 400), "white")
    draw = ImageDraw.Draw(image)
    draw.ellipse((45, 100, 245, 300), fill=color)
    draw.rectangle((325, 100, 525, 300), fill="blue")
    buf = io.BytesIO()
    image.save(buf, "PNG")
    return base64.b64encode(buf.getvalue()).decode()


def send(worker, op, **args):
    start = time.perf_counter()
    print(json.dumps(dict(op=op, **args)), file=worker.stdin, flush=True)
    output = ""
    for line in worker.stdout:
        event = json.loads(line)
        if "error" in event:
            raise RuntimeError(event["error"])
        output += event.get("text", "")
        if event.get("done"):
            print(f"{op} {time.perf_counter()-start:.2f}s {output}", flush=True)
            return event["result"], output.lower()
    raise RuntimeError("Worker stopped")


def check(worker):
    image, _ = send(worker, "extract", name="test.png", key="first", data=picture("red"))
    first, answer = send(worker, "chat", files=[image],
                         prompt="Which shapes and colors are on the left and on the right? Answer briefly in English.")
    assert first["model"] == "qwen-vision"
    assert all(word in answer for word in ("red", "blue", "circle", "square")), answer
    _, answer = send(worker, "chat", id=first["id"], files=first["files"],
                     prompt="Soldaki şeklin rengi nedir? Sadece rengi yaz.")
    assert "kırmızı" in answer.replace("i", "ı"), answer
    changed, _ = send(worker, "extract", name="test.png", key="second", data=picture("yellow"))
    _, answer = send(worker, "chat", private=True, files=[changed],
                     prompt="What color is the left shape? One word.")
    assert "yellow" in answer, answer
    assert send(worker, "models")[0]["loaded"] == "qwen-vision"
    assert not send(worker, "unload")[0]["loaded"]


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as home, subprocess.Popen(
            [ROOT / "target/release/examples/desktop_worker.exe"], cwd=ROOT,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
            encoding="utf8", env=chat_env(home)) as worker:
        try:
            check(worker)
        finally:
            worker.stdin.close()
