"""Desktop-only in-memory extraction, passage selection and local voice input."""
import base64
import os
import zlib

if "MERGEN_RECALL_WORKER" not in globals():
    import json, re, sqlite3, sys
    from contextlib import closing
    from pathlib import Path
    from documents import Encoder, STOP, chunks, normalize, rerank, LIMIT


def read_attachment(req):
    path = Path(req["name"])
    if "_checked_path" in req:
        source = Path(req.pop("_checked_path"))
        if source.resolve(strict=True) != source or not source.is_file():
            raise ValueError("invalidFile")
        with source.open("rb") as stream:
            data = stream.read(40 * 1024 * 1024 + 1)
        if len(data) > 40 * 1024 * 1024:
            raise ValueError("invalidFile")
    else:
        data = base64.b64decode(req.pop("data"), validate=True)
    info = {"_vision": req.get("_vision", False)}
    try:
        parts = list(chunks(path, data, info))
    except ValueError as exc:
        if str(exc).startswith("Windows OCR"):
            return {"error": "ocrUnavailable"}
        raise
    if not parts:
        return {"error": "emptyFile"}
    info.pop("_vision", None)
    result = {**info, "name":path.name, "size":len(data), "key":req["key"]}
    if len(parts) > 2048:
        payload = json.dumps(parts, ensure_ascii=False, separators=(",", ":")).encode()
        result["packed"] = base64.b64encode(zlib.compress(payload, 1)).decode()
    else:
        result["parts"] = parts
    return result


def unpack(doc):
    if "packed" not in doc:
        return doc["parts"]
    stream = zlib.decompressobj()
    data = stream.decompress(base64.b64decode(doc["packed"], validate=True), LIMIT * 4)
    if not stream.eof:
        raise ValueError("Invalid snapshot")
    return json.loads(data)


def populate_fts(db, texts):
    db.execute("CREATE VIRTUAL TABLE snippets USING fts5(body,content='')")
    db.executemany("INSERT INTO snippets(rowid,body) VALUES (?,?)", enumerate(texts))
    db.commit()


def sample_ids(n):
    return list(range(n)) if n <= 128 else [round(i * (n - 1) / 63) for i in range(64)]


def build_index(doc, root):
    parts = unpack(doc)
    with closing(sqlite3.connect(":memory:")) as db:
        db.execute("PRAGMA temp_store=MEMORY")
        populate_fts(db, (normalize(text) for _, text in parts))
        index = {"version": 1, "fts": base64.b64encode(zlib.compress(db.serialize(), 1)).decode()}
    if len(parts) > 1 and os.getenv("MERGEN_RECALL") != "off" and (root / "model_quint8_avx2.onnx").is_file():
        try:
            os.environ["RAYON_NUM_THREADS"] = "1"
            encoder = Encoder(root)
            ids = sample_ids(len(parts))
            buffers = []
            for start in range(0, len(ids), 8):
                batch = [parts[i][1] for i in ids[start:start+8]]
                buffers.append(encoder.encode(batch).astype("<f2").tobytes())
            index["minilm"] = base64.b64encode(b"".join(buffers)).decode()
        except Exception:
            pass  # Keep the lexical index even when the optional encoder fails.
    return index


def lexical_ranks(texts, terms, index=None):
    # The shared Documents database must never receive a chat attachment.
    if not terms:
        return {}
    with closing(sqlite3.connect(":memory:")) as db:
        db.execute("PRAGMA temp_store=MEMORY")
        if index and index.get("version") == 1:
            try:
                stream = zlib.decompressobj()
                raw = stream.decompress(base64.b64decode(index["fts"], validate=True), LIMIT * 6)
                if not stream.eof:
                    raise ValueError("Index too large")
                db.deserialize(raw)
                db.execute("PRAGMA trusted_schema=OFF")
                db.execute("SELECT rowid FROM snippets LIMIT 1")
            except (KeyError, AttributeError, sqlite3.Error, ValueError, zlib.error):
                return lexical_ranks(texts, terms)
        else:
            populate_fts(db, texts)
        tokens = ['"' + w[:5] + '"*' if w.isalpha() and len(w) >= 5 else '"' + w + '"'
                  for w in sorted(terms)[:48]]
        rows = db.execute("SELECT rowid FROM snippets WHERE snippets MATCH ? ORDER BY rank,rowid",
                          (" OR ".join(tokens),))
        return {idx: rank for rank, (idx,) in enumerate(rows)}


def semantic_ranks(encoder, prompt, parts, lexical, index=None):
    # Bound first-turn latency on very large files. Cover the whole file
    # lexically, then combine top matches and evenly spaced samples.
    n = len(parts)
    ids = sample_ids(n)
    query = encoder.encode([prompt])[0]
    scores = {}
    if index and index.get("version") == 1 and index.get("minilm"):
        import numpy as np
        try:
            raw = base64.b64decode(index["minilm"], validate=True)
            matrix = np.frombuffer(raw, dtype="<f2").reshape(len(ids), len(query))
            scores = dict(zip(ids, map(float, matrix @ query)))
        except ValueError:
            pass
    if n > 128:
        ids = list(dict.fromkeys(list(lexical)[:64] + ids))
    ids = [i for i in ids if i not in scores]
    for start in range(0, len(ids), 8):
        batch = ids[start:start+8]
        vectors = encoder.encode([parts[i][1] for i in batch])
        for i, score in zip(batch, vectors @ query):
            scores[i] = float(score)
    return {idx: (rank, scores[idx]) for rank, idx in enumerate(
        sorted(scores, key=scores.get, reverse=True)) if scores[idx] >= .30}


def passages(req, root=None):
    files = req["files"]
    query = normalize(req["prompt"])
    skip = STOP | set("please lutfen bana belge dosya file document which can could give me this and for".split())

    def terms(s):
        return {w for w in re.findall(r"\w+", s) if w not in skip and (len(w) > 1 or w.isdigit())}

    terms_now = terms(query)
    hint = terms(normalize(req.get("previous") or "")) - terms_now
    summary = any(w in query for w in ("ozet", "summar", "overview", "ana fikir", "genel bakis"))
    identifiers = [w for w in re.findall(r"\w+(?:[-./]\w+)*", query) if any(c.isdigit() for c in w)]
    exact = [re.compile(r"(?<!\w)" + re.escape(w) + r"(?!\w)") for w in identifiers]
    encoder = None
    if (root and not summary and os.getenv("MERGEN_RECALL") != "off"
            and any("packed" in doc or len(doc["parts"]) > 1 for doc in files)
            and (root / "model_quint8_avx2.onnx").is_file()):
        try:
            os.environ["RAYON_NUM_THREADS"] = "1"
            os.environ["OPENBLAS_NUM_THREADS"] = "1"
            encoder = Encoder(root)
        except Exception:
            pass  # Optional dependencies. BM25 remains available offline.
    chosen, extra = [], []
    for doc in files:
        parts = unpack(doc)
        texts = [normalize(text) for _, text in parts]
        lexical = lexical_ranks(texts, terms_now, doc.get("index"))
        semantic = {}
        mode = "excerpt" if len(parts) == 1 else "summary" if summary else "keyword"
        if encoder and len(parts) > 1:
            try:
                semantic = semantic_ranks(encoder, req["prompt"], parts, lexical, doc.get("index"))
                mode = "hybrid" if len(parts) <= 128 else "sampled"
            except Exception:
                encoder = None
        ranked = []
        for idx, (page, text) in enumerate(parts):
            # Reciprocal rank fusion with exact identifier matches taking priority.
            score = 3 / (3 + lexical[idx]) if idx in lexical else 0
            if idx in semantic:
                rank, similarity = semantic[idx]
                score += 3 * (0.65 + similarity) / (3 + rank)
            score += 5 * sum(bool(pattern.search(texts[idx])) for pattern in exact)
            if hint:
                score += min(.45, .15 * len(terms(texts[idx]) & hint))
            if summary and idx in (0, len(parts) - 1):
                score += 2
            ranked.append((score, idx, page, text, mode))
        ranked.sort(key=lambda item: -item[0])
        if not summary:
            ranked = rerank(ranked[:8], req["prompt"], encoder)
        chosen.append((doc, ranked[0]))
        extra.extend((doc, item) for item in ranked[1:3])
        del parts, texts, lexical, ranked
    chosen.sort(key=lambda pair: -pair[1][0])
    extra.sort(key=lambda pair: -pair[1][0])
    count = max(len(chosen), min(3 if summary else 2, len(chosen) + len(extra)))
    seen = {normalize(row[3]) for _, row in chosen}
    for doc, row in extra:
        if len(chosen) >= count:
            break
        if normalize(row[3]) not in seen:
            chosen.append((doc, row))
            seen.add(normalize(row[3]))
    result = []
    budget = 1100 - len(req["prompt"].encode())
    if len(files) > 1:
        budget -= sum(len(doc["name"].encode()[:40]) + 3 for doc, _ in chosen)
    for i, (doc, (_, idx, page, text, mode)) in enumerate(chosen):
        size = budget // (len(chosen) - i)
        # For long passages center the excerpt on the requested term.
        if len(text.encode()) > size:
            words = list(re.finditer(r"\w+", text))
            matches = [m for pattern in exact if (m := pattern.search(normalize(text)))]
            if not matches:
                matches = [m for m in words if normalize(m.group()) in terms_now]
            if matches:
                offset = len(text[:matches[0].start()].encode())
                start = min(max(offset - size//3, 0), len(text.encode())-size)
            else:
                start = 0
            text = text.encode()[start:start+size].decode(errors="ignore")
        budget -= len(text.encode())
        result.append({"mode":mode, "reranked":mode in ("hybrid","sampled","keyword"),
                       "name": doc["name"], "part": idx+1, "page":page, "text":text})
    return result


def speech_audio(samples):
    """Remove DC and long quiet margins while preserving soft consonants."""
    import numpy as np
    if len(samples) < 4000:
        return None
    audio = samples.astype(np.float32) / 32768
    audio -= audio.mean()
    frames = audio[:len(audio)//320*320].reshape(-1, 320)
    rms = np.sqrt(np.mean(frames ** 2, axis=1))
    # Require more than a click. Keep 240 ms on either side of detected speech.
    threshold = max(.00055, float(np.percentile(rms, 95)) * .045)
    active = np.flatnonzero(rms >= threshold)
    if len(active) < 6:
        return None
    start = max(0, (active[0]-12)*320)
    stop = (active[-1]+13)*320
    audio = audio[start:stop]
    gain = min(24., .85 / max(.001, float(np.abs(audio).max())))
    return np.pad(audio * gain, (1600, 3200))


def speech_like(audio):
    """Filter stationary noise, tones and very short bursts before decoding."""
    import numpy as np
    frames = audio[:len(audio)//320*320].reshape(-1, 320)
    energy = np.sqrt(np.mean(frames**2,axis=1))
    active = frames[energy > max(.003, np.percentile(energy,95)*.13)]
    if len(active)<10:
        return False
    bins = np.abs(np.fft.rfft(active*np.hanning(320),axis=1))**2
    power = bins.sum(axis=1)+1e-10
    speech = bins[:,3:81].sum(axis=1)/power
    peaked = bins.max(axis=1)/power
    if np.count_nonzero((speech>.58)&(peaked<.66))<6:
        return False
    env=np.sqrt(np.mean(active**2,axis=1))
    return np.std(env) > .11*np.mean(env)


def transcribe_speech(engine, audio):
    # Short clips can rank an unrelated language first. Compare the two
    # supported spoken languages independently of the menu language.
    _, scores = engine.auto_detect_language(audio)
    primary, other = sorted(("tr", "en"), key=scores.get, reverse=True)

    quality={}
    def decode(language):
        import math
        segments = engine.transcribe(audio, language=language, translate=False, extract_probability=True)
        probs = [getattr(s,"probability",math.nan) for s in segments if s.text.strip()]
        quality[language]=min((p for p in probs if math.isfinite(p)),default=0.)
        return " ".join(s.text.strip() for s in segments if s.text.strip()).strip()

    text = decode(primary)
    alternative = ""
    if not text or scores[primary] < .60 or scores[other] > .20:
        alternative = decode(other)
    if not text:
        text, alternative, primary = alternative, "", other
    if not text:
        return {"error":"noSpeech"}
    import re
    # Common subtitle hallucinations and decoder loops must never auto-send.
    words = re.findall(r"\w+",text.casefold())
    if not words or (len(words)>=6 and len(set(words))<=len(words)/3):
        return {"error":"noSpeech"}
    phrases = ("altyazı", "altyazi", "abone ol", "izlediğiniz için", "izlediginiz icin",
               "thanks for watching", "please subscribe", "subtitles by", "müzik", "applause")
    result = {"text":text, "language":primary}
    if (quality[primary]<.56 or scores[primary]<.45 or scores[other]>.24 or
            any(x in text.casefold().replace("i̇","i") for x in phrases) or
            (audio is not None and len(words)>max(4,len(audio)/16000*5.5))):
        result["review"]=True
    if alternative and alternative.casefold() != text.casefold():
        result["alternative"] = alternative
    return result


def speech_model(root, live=False):
    # Only use installed weights. Live turns favor latency on a laptop CPU.
    names = ["ggml-small.bin", "ggml-base.bin"]
    model = next(root / name for name in names if (root / name).is_file())
    sys.path.insert(0, str(root))
    from pywhispercpp.model import Model
    return Model(str(model), params_sampling_strategy=0 if live else 1,
                 no_context=True, n_threads=4, no_speech_thold=.45, temperature_inc=0., print_progress=False, print_realtime=False,
                 print_timestamps=False, redirect_whispercpp_logs_to=None)


def dictation(req, root, engine=None):
    if engine is None:
        try:
            engine = speech_model(root)
        except StopIteration:
            return {"error": "voiceMissing"}
    import numpy as np
    samples = np.frombuffer(base64.b64decode(req["data"], validate=True), dtype="<i2")
    if len(samples) > 16000 * 65:
        return {"error": "length"}
    audio = speech_audio(samples)
    if audio is None or not speech_like(audio):
        return {"error": "noSpeech"}
    return transcribe_speech(engine, audio)


def speech_session(root):
    engine = speech_model(root, live=True)
    for line in sys.stdin.buffer:
        try:
            result = dictation(json.loads(line), root, engine)
        except Exception:
            result = {"error": "voiceMissing"}
        print(json.dumps(result), flush=True)
        del line, result


def media(req, root):
    if req["op"] == "web":
        if "MERGEN_RECALL_WORKER" not in globals():
            from web_search import web_search as search_web
        else:
            search_web = web_search
        def reading():
            print(json.dumps({"progress":{"phase":"pages","percent":40}}), flush=True)
        return search_web(req["query"], reading)
    if req["op"] in ("analysis", "compare"):
        if "MERGEN_RECALL_WORKER" not in globals():
            from full_document import analyze as scan
        else:
            scan = analyze
        def report(index, files, done, count):
            print(json.dumps({"progress":{"phase":"scan","file":index+1,"files":files,
                  "done":done,"total":count,"percent":int(55*(index+done/max(1,count))/files)}}),
                  flush=True)
        if req["op"] == "compare":
            if "MERGEN_RECALL_WORKER" not in globals():
                from compare_documents import compare_documents as compare
            else:
                compare = compare_documents
            def progress(percent):
                print(json.dumps({"progress":{"phase":"align","percent":percent}}),flush=True)
            return compare(req, unpack, report, progress, root / "recall")
        return scan(req, unpack, report)
    if req["op"] == "index":
        return build_index(req["file"], root / "recall")
    if req["op"] == "dictate":
        return dictation(req, root / "voice")
    sys.path.insert(0, str(root / "documents"))
    if req["op"] == "extract":
        req["_vision"] = not req.get("ocrOnly") and (root / "ollama/vision-model.json").is_file()
        return read_attachment(req)
    return passages(req, root / "recall")


if __name__ == "__main__":
    request = json.load(sys.stdin)
    try:
        result = media(request, Path(sys.argv[1]))
    except Exception:
        result = {"error":"voiceMissing" if request["op"] == "dictate" else "invalidFile"}
    print(json.dumps(result, ensure_ascii=False))
