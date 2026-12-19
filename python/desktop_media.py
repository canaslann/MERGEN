"""Desktop-only in-memory extraction, passage selection and local voice input."""
import base64
import math


def read_attachment(req):
    path = Path(req["name"])
    data = base64.b64decode(req["data"], validate=True)
    parts = list(chunks(path, data))
    if not parts:
        return {"error": "emptyFile"}
    return {"name": path.name, "size": len(data), "key": req["key"], "parts": parts}


def passages(req):
    """Rank only the attached snapshots. Reserve space for every selected file."""
    files = req["files"]
    query = normalize(req["prompt"])
    previous = normalize(req.get("previous") or "")
    skip = STOP | set("please lutfen bana bu belge dosya file document what which can could give me this and for".split())

    def terms(s):
        return {w for w in re.findall(r"\w+", s) if w not in skip and len(w) > 1}

    terms_now = terms(query)
    hint = terms(previous) - terms_now
    summary = any(w in query for w in ("ozet", "summar", "overview", "ana fikir", "genel bakis"))
    chosen, extra = [], []
    for doc in files:
        ranked = []
        for idx, (page, text) in enumerate(doc["parts"]):
            words = terms(normalize(text))
            stems = {word[:5] for word in words if len(word) >= 5 and word.isalpha()}
            score = sum(6 if w.isdigit() else 3 for w in terms_now & words)
            score += sum(1.7 for w in terms_now - words if w.isalpha() and w[:5] in stems)
            score += .7 * len(words & hint)
            if summary and idx in (0, len(doc["parts"]) - 1):
                score += 2
            ranked.append((score, idx, page, text))
        ranked.sort(key=lambda item: -item[0])
        chosen.append((doc, ranked[0]))
        extra.extend((doc, item) for item in ranked[1:3])
    extra.sort(key=lambda pair: -pair[1][0])
    count = max(len(chosen), min(3 if summary else 2, len(chosen) + len(extra)))
    chosen.extend(extra[:count-len(chosen)])
    result = []
    budget = 1100 - len(req["prompt"].encode())
    for i, (doc, (_, idx, page, text)) in enumerate(chosen):
        size = budget // (len(chosen) - i)
        # For long passages center the excerpt on the requested term.
        if len(text.encode()) > size:
            words = list(re.finditer(r"\w+", text))
            matches = [m for m in words if normalize(m.group()) in terms_now]
            if matches:
                offset = len(text[:matches[0].start()].encode())
                start = min(max(offset - size//3, 0), len(text.encode())-size)
            else:
                start = 0
            text = text.encode()[start:start+size].decode(errors="ignore")
        budget -= len(text.encode())
        result.append({"name": doc["name"], "part": idx+1, "page":page, "text":text})
    return result


def dictation(req, root):
    # Never let the inference library download a missing model.
    model = root / "ggml-base.bin"
    if not model.is_file():
        return {"error": "voiceMissing"}
    sys.path.insert(0, str(root))
    import numpy as np
    from pywhispercpp.model import Model
    samples = np.frombuffer(base64.b64decode(req["data"], validate=True), dtype="<i2")
    if len(samples) > 16000 * 65:
        return {"error": "length"}
    audio = samples.astype(np.float32) / 32768
    if len(audio) < 4000 or not math.isfinite(float(audio.max())) or np.max(np.abs(audio)) < .005:
        return {"error": "noSpeech"}
    engine = Model(str(model), language="auto", n_threads=4,
                   print_progress=False, print_realtime=False, print_timestamps=False,
                   redirect_whispercpp_logs_to=None)
    text = " ".join(segment.text.strip() for segment in engine.transcribe(audio)).strip()
    return {"text":text} if text else {"error":"noSpeech"}


def media(req, root):
    if req["op"] == "dictate":
        return dictation(req, root / "voice")
    sys.path.insert(0, str(root / "documents"))
    if req["op"] == "extract":
        return read_attachment(req)
    return passages(req)


request = json.load(sys.stdin)
try:
    result = media(request, Path(sys.argv[1]))
except Exception:
    result = {"error":"voiceMissing" if request["op"] == "dictate" else "invalidFile"}
print(json.dumps(result, ensure_ascii=False))
