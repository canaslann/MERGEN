"""Local, on-demand document index. Optional shared CPU encoder, no network or chat database access."""
import json
import re
import sqlite3
import sys
import unicodedata
from contextlib import closing
from functools import lru_cache
from pathlib import Path

LIMIT = 40 * 1024 * 1024
STOP = set("bir ve ile bana bu su icin mi nedir neydi nasil hangi ne zaman kac kadar kim nerede neler belgede gore nedir the is are in of to what when where how much was".split())


class Encoder:
    def __init__(self, root):
        import onnxruntime as ort
        from tokenizers import Tokenizer
        self.tokenizer = Tokenizer.from_file(str(root / "tokenizer.json"))
        self.tokenizer.enable_truncation(max_length=128)
        self.tokenizer.enable_padding(pad_id=1, pad_token="<pad>")
        opt = ort.SessionOptions()
        opt.intra_op_num_threads = 2
        opt.inter_op_num_threads = 1
        opt.add_session_config_entry("session.intra_op.allow_spinning", "0")
        self.model = ort.InferenceSession(str(root / "model_quint8_avx2.onnx"), opt,
                                          providers=["CPUExecutionProvider"])
        self.inputs = [item.name for item in self.model.get_inputs()]

    def encode(self, texts):
        import numpy as np
        batch = self.tokenizer.encode_batch(texts)
        ids = np.array([item.ids for item in batch], dtype=np.int64)
        mask = np.array([item.attention_mask for item in batch], dtype=np.int64)
        feed = {"input_ids": ids, "attention_mask": mask, "token_type_ids": np.zeros_like(ids)}
        hidden = self.model.run(None, {name: feed[name] for name in self.inputs})[0]
        pooled = np.sum(hidden * mask[:, :, None].astype(np.float32), axis=1)
        return pooled / np.maximum(np.linalg.norm(pooled, axis=1, keepdims=True), 1e-9)



@lru_cache(maxsize=1)
def shared_encoder(root):
    """Loading takes over a second, so a process keeps the encoder it loaded."""
    return Encoder(root)


def normalize(value):
    if value.isascii():
        return value.lower()
    value = unicodedata.normalize("NFKD", value.casefold().replace("ı", "i"))
    return "".join(c for c in value if not unicodedata.combining(c))


def visual(data, numbers, info):
    reader = globals().get("read_visual")
    if reader is None:
        from visual_reader import read_visual as reader
    return reader(data, numbers, info if info is not None else {})


def decode_text(data):
    """UTF-8, or what Turkish Excel and Notepad write: UTF-16 and Windows-1254."""
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return data.decode("utf-16")
    if b"\0" in data:
        # Without a byte order mark, UTF-16 still leaves nearly every second byte
        # empty. Other data keeps its NUL and is rejected as invalid text.
        sample = data[:65536]
        even, odd = sample[::2].count(0), sample[1::2].count(0)
        if len(data) % 2 == 0 and min(even, odd) == 0 and max(even, odd) * 4 > len(sample):
            return printable(data.decode("utf-16-le" if odd else "utf-16-be"))
        return data.decode("utf-8-sig")
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        # A damaged UTF-8 file has more valid sequences than broken ones. Read as
        # Windows-1254 it would silently turn into wrong letters.
        text = data.decode("utf8", "replace")
        broken = text.count("\ufffd")
        if len(text) - len(text.encode("ascii", "ignore")) > 2 * broken:
            raise
    return printable(data.decode("cp1254"))


def printable(text):
    if re.search(r"[\x00-\x08\x0e-\x19\x1b-\x1f]", text):
        raise ValueError("Metin çok uzun veya geçersiz.")
    return text


def docx_text(root):
    """One line per paragraph, with the tabs and line breaks inside it."""
    lines = []
    stack = [(root, None)]
    while stack:
        node, line = stack.pop()
        name = node.tag.rpartition("}")[2]
        if name in ("pPr", "rPr"):
            continue  # Settings. Tab stops here are not text.
        children = list(node)
        if name == "p":
            # A paragraph in a text box gets its own line.
            line = []
            lines.append(line)
        elif name == "AlternateContent":
            # The same content for newer and older versions of Word.
            children = [c for c in children if c.tag.endswith("}Choice")][:1] or children
        elif line is not None:
            if name == "t":
                line.append(node.text or "")
            elif name in ("tab", "ptab"):
                line.append("\t")
            elif name in ("br", "cr"):
                line.append("\n")
        stack.extend((child, line) for child in reversed(children))
    return "\n".join(map("".join, lines))


def pages(path, data=None, info=None):
    from io import BytesIO
    if data is None and (not path.is_file() or path.stat().st_size > LIMIT):
        raise ValueError("Dosya bulunamadı veya 40 MiB sınırını aşıyor.")
    if data is not None and len(data) > LIMIT:
        raise ValueError("40 MiB")
    if path.suffix.lower() in (".txt", ".md", ".csv"):
        yield decode_text(path.read_bytes() if data is None else data)
    elif path.suffix.lower() == ".pdf":
        try:
            from pypdf import PdfReader
        except ImportError:
            raise ValueError("PDF desteği için pypdf kurulmalı.") from None
        with (path.open("rb") if data is None else BytesIO(data)) as stream:
            reader = PdfReader(stream)
            if reader.is_encrypted or len(reader.pages) > 500:
                raise ValueError("Şifreli veya 500 sayfadan uzun PDF desteklenmiyor.")
            texts, scans, total = [], [], 0
            for number, page in enumerate(reader.pages, 1):
                text = page.extract_text() or ""
                total += len(text.encode())
                if total > LIMIT:
                    raise ValueError("40 MiB")
                texts.append(text)
                if len(text.strip()) < 80:
                    resources = page.get("/Resources")
                    objects = resources.get_object().get("/XObject") if resources else None
                    if not text.strip() or (objects and any(
                            obj.get_object().get("/Subtype") == "/Image"
                            for obj in objects.get_object().values())):
                        scans.append(number)
            if scans:
                try:
                    recognized = visual(path.read_bytes() if data is None else data, scans, info)
                except ValueError:
                    if not any(t.strip() for t in texts):
                        raise
                    if info is not None:
                        info["partialOcr"] = True
                    recognized = {}
                for n, body in recognized.items():
                    native = texts[n-1].strip()
                    texts[n-1] = body if native in body else native + "\n" + body
            yield from texts
    elif path.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp", ".bmp"):
        yield visual(path.read_bytes() if data is None else data, None, info)["image"]
    elif path.suffix.lower() == ".docx":
        import zipfile
        from xml.etree import ElementTree
        with zipfile.ZipFile(path if data is None else BytesIO(data)) as archive:
            if archive.getinfo("word/document.xml").file_size > LIMIT:
                raise ValueError("DOCX metni çok büyük.")
            root = ElementTree.fromstring(archive.read("word/document.xml"))
            yield docx_text(root)
    else:
        raise ValueError("Desteklenen dosyalar: TXT, MD, CSV, DOCX, PDF, PNG, JPEG, WebP, BMP.")


def chunks(path, data=None, info=None):
    total = 0
    for page, raw in enumerate(pages(path, data, info), 1):
        total += len(raw.encode("utf8"))
        if total > LIMIT or "\0" in raw:
            raise ValueError("Metin çok uzun veya geçersiz.")
        # Split bounded blocks so millions of short words do not become
        # simultaneous Python string allocations on a large text import.
        body = "".join(re.sub(r"[^\S\n]+", " ", raw[i:i+65536])
                       for i in range(0, len(raw), 65536)).strip()
        start = 0
        while start < len(body):
            end = min(start + 410, len(body))
            # Two passages must fit alongside the question in the 2K model.
            sample = body[start:end].encode()[:460].decode(errors="ignore")
            end = start + len(sample)
            if end < len(body):
                cut = body.rfind(" ", start + len(sample) * 3 // 4, end)
                if cut > 0:
                    end = cut
            yield page, body[start:end]
            if end == len(body):
                break
            start = end - 60


def add(db, path):
    path = path.resolve()
    db.execute("INSERT OR IGNORE INTO docs(path) VALUES(?)", (str(path),))
    key, = db.execute("SELECT id FROM docs WHERE path=?", (str(path),)).fetchone()
    remove_parts(db, key)
    count = 0
    for count, (page, body) in enumerate(chunks(path), 1):
        cursor = db.execute("INSERT INTO parts VALUES(?,?,?,?,?)",
                            (normalize(body), key, page, count, body))
        db.execute("INSERT INTO vectors_v1(id,doc) VALUES(?,?)", (cursor.lastrowid, key))
    if not count:
        raise ValueError("Okunabilir metin bulunamadı.")
    return f"#{key} {path.name} — {count} parça dizine eklendi."


def remove_parts(db, key):
    db.execute("DELETE FROM vectors_v1 WHERE doc=?", (key,))
    db.execute("DELETE FROM parts WHERE doc=?", (key,))


def schema(db):
    if db.execute("PRAGMA user_version").fetchone()[0] >= 1:
        return
    db.execute("CREATE TABLE IF NOT EXISTS vectors_v1(id INTEGER PRIMARY KEY, doc INTEGER, embedding BLOB)")
    db.execute("CREATE INDEX IF NOT EXISTS pending_vectors ON vectors_v1(id) WHERE embedding IS NULL")
    db.execute("INSERT OR IGNORE INTO vectors_v1(id,doc) SELECT rowid,doc FROM parts")
    db.execute("PRAGMA user_version=1")
    db.execute("CREATE INDEX IF NOT EXISTS vectors_doc ON vectors_v1(doc)")
    db.commit()


def extend_documents(home, encoder):
    """Commit one small CPU batch. Never write stale vectors after replacement."""
    file = home / "documents.sqlite3"
    if not file.is_file():
        return False
    with closing(sqlite3.connect(file, timeout=.3)) as db, db:
        schema(db)
        rows = db.execute("""
            SELECT p.rowid,p.doc,p.body FROM vectors_v1 v CROSS JOIN parts p
            WHERE v.embedding IS NULL AND p.rowid=v.id LIMIT 9
        """).fetchall()
        if not rows:
            return False
        vectors = encoder.encode([row[2] for row in rows[:8]])
        for (idx, key, body), vector in zip(rows, vectors):
            db.execute("""UPDATE vectors_v1 SET embedding=? WHERE id=? AND doc=?
                AND EXISTS (SELECT 1 FROM parts WHERE rowid=vectors_v1.id AND body=?)""",
                       (vector.astype("<f4").tobytes(), idx, key, body))
        return len(rows) > 8


def semantic_scores(db, question, encoder):
    import numpy as np
    query = encoder.encode([question])[0]
    cursor = db.execute("SELECT id,embedding FROM vectors_v1 WHERE embedding IS NOT NULL")
    best = []
    while batch := cursor.fetchmany(512):
        matrix = np.frombuffer(b"".join(row[1] for row in batch), dtype="<f4").reshape(len(batch), -1)
        scores = np.einsum("ij,j->i", matrix, query)
        best.extend((float(scores[i]), batch[i][0]) for i in scores.argsort()[-8:] if scores[i] >= .46)
        best = sorted(best, reverse=True)[:8]
    return best


def rerank(rows, question, encoder):
    """Rescore a shortlist of (initial score, index, page, text, ...) tuples."""
    if len(rows) < 2:
        return rows
    query = normalize(question)
    tokens = set(re.findall(r"\w+", query))
    topic = tokens - STOP
    numeric = bool(tokens & {"when", "date", "deadline", "how", "cost", "price",
                             "tarih", "tarihi", "zaman", "kac", "kadar", "fiyat", "miktari"})
    ids = [re.compile(r"(?<!\w)" + re.escape(w) + r"(?!\w)")
           for w in re.findall(r"\w+(?:[-./]\w+)*", query) if any(c.isdigit() for c in w)]
    sentences = []
    owners = []
    for i, row in enumerate(rows):
        fragments = re.split(r"(?<=[.?!;])\s+", row[3])
        for fragment in fragments[:3]:
            owners.append(i)
            sentences.append(fragment)
    best = [0.] * len(rows)
    if encoder is not None:
        try:
            vectors = encoder.encode([question] + sentences)
            for i, score in zip(owners, vectors[1:] @ vectors[0]):
                best[i] = max(best[i], float(score))
        except Exception:
            best = [0.] * len(rows)

    def score(pair):
        i, row = pair
        text = normalize(row[3])
        words = set(re.findall(r"\w+", text))
        coverage = len(words & topic) / max(1, len(topic))
        # A repeated title or a copy of the question adds no answer evidence.
        echo = bool(words and words <= tokens and len(words) >= 2)
        value = numeric and any(w not in tokens and any(c.isdigit() for c in w) for w in words)
        exact = sum(bool(p.search(text)) for p in ids)
        return row[0] * .55 + best[i] + .45 * coverage + .35 * value + 4 * exact - 1.6 * echo

    ordered = sorted(enumerate(rows), key=score, reverse=True)
    return [(score(pair), *pair[1][1:]) for pair in ordered]


def search(db, question, encoder=None):
    words = list(dict.fromkeys(w for w in re.findall(r"\w+", normalize(question))
                               if w not in STOP and (len(w) >= 2 or w.isdigit())))[:12]
    if not words:
        return []
    def term(w):
        # Preserve IDs and dates exactly even if their prefixes coincide.
        return '"' + w[:6] + '"*' if len(w) >= 6 and w.isalpha() else '"' + w + '"'
    match = " OR ".join(map(term, words))
    db.execute("BEGIN")
    lexical = db.execute("""
        SELECT rowid FROM parts WHERE parts MATCH ? ORDER BY rank LIMIT 8
    """, (match,)).fetchall()
    ranks = {idx: 1 / (3 + i) for i, (idx,) in enumerate(lexical)}
    # Never substitute a semantically similar identifier for an exact code.
    if encoder is not None and not any(c.isdigit() for c in question):
        for i, (score, idx) in enumerate(semantic_scores(db, question, encoder)):
            ranks[idx] = ranks.get(idx, 0) + score * 1.5 / (3 + i)
    candidates = []
    for idx in sorted(ranks, key=ranks.get, reverse=True)[:8]:
        key, page, part, body, name = db.execute("""
            SELECT doc,page,part,body,path FROM parts JOIN docs ON doc=docs.id
            WHERE parts.rowid=?""", (idx,)).fetchone()
        path = Path(name)
        location = f"s. {page}, " if path.suffix.lower() == ".pdf" else ""
        candidates.append((3 * ranks[idx], idx, page, body, f"#{key} {path.name} ({location}parça {part})"))
    rows = rerank(candidates, question, encoder)
    return [{"source": row[4], "text": row[3]} for row in rows[:2]]


def execute(home, op, arg, encoder=None):
    file = home / "documents.sqlite3"
    if op != "ekle" and not file.exists():
        return {"message": "Dizin boş. /belge ekle <dosya>"}
    home.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(file)) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS docs(id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT UNIQUE)")
        db.execute("CREATE VIRTUAL TABLE IF NOT EXISTS parts USING fts5(words, doc UNINDEXED, page UNINDEXED, part UNINDEXED, body UNINDEXED)")
        schema(db)
        if op == "ekle":
            message = add(db, Path(arg.strip('"')))
        elif op == "liste":
            message = "\n".join(f"#{k} {p}" for k, p in db.execute("SELECT id,path FROM docs")) or "Dizin boş."
        elif op == "sil":
            if not re.fullmatch(r"[0-9]{1,12}", arg):
                raise ValueError("Kullanım: /belge sil <id>")
            key = int(arg)
            if not db.execute("DELETE FROM docs WHERE id=?", (key,)).rowcount:
                raise ValueError("Belge bulunamadı.")
            remove_parts(db, key)
            message = f"#{key} dizinden kaldırıldı. Dosya korundu."
        else:
            hits = search(db, arg, encoder)
            if hits:
                return {"hits": hits}
            message = "Belgelerde eşleşme yok."
        return {"message": message}


if __name__ == "__main__" and "MERGEN_RECALL_WORKER" not in globals():
    home, op, arg = json.load(sys.stdin)
    if op == "ekle":
        sys.path.insert(0, sys.argv[1])
    try:
        result = execute(Path(home), op, arg)
    except UnicodeError:
        result = {"message": "Metin dosyası UTF-8 olmalı."}
    except ValueError as error:
        result = {"message": str(error)}
    except Exception as error:
        result = {"message": f"Belge işlemi başarısız ({type(error).__name__})."}
    print(json.dumps(result))
