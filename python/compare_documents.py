"""Bounded comparison of chat snapshots. Never opens the shared document index."""
import os
import re
import unicodedata

if "MERGEN_RECALL_WORKER" not in globals():
    from documents import normalize, shared_encoder, STOP


FIELDS = [
    ("Teslim tarihi", "Delivery date", r"teslim tarihi|son teslim tarihi|delivery date|due date|deadline"),
    ("Teslim süresi", "Delivery time", r"teslim suresi|delivery time|lead time"),
    ("Proje kodu", "Project code", r"proje kodu|project code|project id"),
    ("Bütçe", "Budget", r"butce(?:si)?|budget"),
    ("Fiyat", "Price", r"fiyat(?:i)?|price"),
    ("Maliyet", "Cost", r"maliyet(?:i)?|cost"),
    ("Garanti", "Warranty", r"garanti(?: suresi)?|warranty(?: period)?"),
    ("Ödeme koşulları", "Payment terms", r"odeme (?:kosullari|sartlari)|payment terms"),
    ("Başlangıç tarihi", "Start date", r"baslangic tarihi|start date"),
    ("Süre", "Duration", r"sure|duration"),
    ("Referans", "Reference", r"referans|reference"),
    ("Sorumlu", "Owner", r"sorumlu|owner"),
    ("Konum", "Location", r"konum|location"),
]
FIELD = re.compile(r"\b(?:" + "|".join(f"(?P<f{i}>{item[2]})" for i,item in enumerate(FIELDS)) + r")\b")
VARIANTS = str.maketrans("‐‑‒–—−’‘“”", "------''\"\"")
OVERLAP = 60  # The same as in documents.chunks.
LABEL = re.compile(r"^([^:=]{2,48}?)\s*[:=]\s*(.+)$")


def identify(line):
    """Only call explicitly labeled values comparable. Other alignments stay tentative."""
    norm = normalize(line)
    match = FIELD.search(norm)
    label = LABEL.match(line)
    if match and (match.start() == 0 or not label or match.start() < len(label[1])):
        tr, en, _ = FIELDS[int(match.lastgroup[1:])]
        tail = line[match.end():].lstrip(" \t:=")
        if tail and match.start() == 0:
            return "field:"+en, [tr,en], re.sub(r"^is\s+", "", tail, flags=re.I)
        return "topic:"+en, [tr,en], line
    if label and label[1][0].isalpha():
        name = label[1].strip()
        return "label:"+normalize(name), [name,name], label[2].strip()
    # Group the same sentence template with changed numbers, keeping original text.
    shape = re.sub(r"\d+(?:[.,]\d+)*", "#", norm)
    return "text:"+(shape if len(re.findall(r"[^\W\d_]+", shape))>=2 else norm), None, line


def comparable(value):
    """The same value may differ in spacing, letter case or final punctuation."""
    value = unicodedata.normalize("NFC", value).translate(VARIANTS).casefold()
    value = value.replace("ı", "i").replace("i\u0307", "i")
    value = re.sub(r"(?<=\d)\s+(?=[^\W\d]|[%₺€$£])|(?<=[%₺€$£])\s+(?=\d)", "", re.sub(r"\s+", " ", value))
    return value.strip(" .,;:") or value


def whole_lines(parts, report):
    """Undo the overlapping cuts of `chunks`, so that a line reads the same
    wherever the cut fell. Yields its part, page, surrounding text and the line."""
    step = max(1,len(parts)//60)
    tail, home, before = "", None, None
    for i,(page,body) in enumerate(parts):
        if (i+1)%step==0 or i+1==len(parts):
            report(i+1)
        joined = before is not None and before[0]==page and body[:OVERLAP]==before[1][-OVERLAP:]
        before = (page,body)
        fresh = body[OVERLAP:] if joined else body
        if not joined and tail:
            yield *home, tail
            tail = ""
        *lines, rest = re.split(r"\n+|(?<=[.!?;])\s+",tail+fresh)
        here = (i+1,page,body)
        if tail:
            # Began in an earlier part. Show both, unless this one has all of it.
            first = lines[0] if lines else rest
            origin = here if first in body else (home[0],page,home[2]+fresh)
        else:
            origin = here
        for line in lines:
            yield *origin, line
            origin = here
        tail, home = rest, origin
        if len(tail)>1000:
            yield *home, tail
            tail = ""
    if tail:
        yield *home, tail


def candidates(parts, focus, report):
    found = {}
    for part,page,body,raw in whole_lines(parts,report):
        line = raw.strip(" \t#*•").rstrip(".;")
        if len(line)<2:
            continue
        key, title, value = identify(line)
        terms = set(re.findall(r"\w+", normalize(line)))
        score = 5*len(terms & focus) + 2*bool(title) + bool(re.search(r"\d",line))
        item = dict(key=key, title=title, score=score, value=value, page=page,
                    part=part, text=line, context=body)
        old = found.get(key)
        if old is None or (not title and old["score"] < score):
            found[key] = item
        elif title and comparable(value) != comparable(old["value"]):
            old["multiple"] = True
        if len(found)>512:
            found = {c["key"]:c for c in sorted(found.values(),key=lambda x:-x["score"])[:128]}
    selected = sorted(found.values(),key=lambda c:-c["score"])[:48]
    if not selected:
        raise ValueError("emptyFile")
    return selected


def similarities(items, root, progress):
    if os.getenv("MERGEN_RECALL")=="off" or not (root/"model_quint8_avx2.onnx").is_file():
        return None
    try:
        import numpy as np
        encoder = shared_encoder(root)
        vectors = []
        for start in range(0,len(items),8):
            progress(57+int(32*start/len(items)))
            vectors.extend(encoder.encode([x["text"] for x in items[start:start+8]]))
        matrix = np.asarray(vectors)
        return matrix @ matrix.T
    except BrokenPipeError:
        raise
    except Exception:
        return None


def field_summary(rows, prompt):
    """For standard structured comparisons, quote the table values directly."""
    prompts = ("Bu belgeleri karşılaştır. Ortak noktaları ve farkları kaynaklarıyla kısaca açıkla.",
               "Compare these documents. Briefly explain similarities and differences with sources.")
    if prompt not in prompts or not all(r["title"] for r in rows):
        return None
    lang = prompts.index(prompt)
    sections = []
    for kind, tr, en in [("different","Farklı değerler","Different values"),
                         ("same","Aynı değerler","Matching values"),
                         ("single","Tek belgede bulunanlar","Found in one file"),
                         ("related","Kontrol gerektiren alanlar","Fields to review")]:
        lines = []
        for row in rows:
            if row["kind"] != kind:
                continue
            values = {}
            for i,c in enumerate(row["cells"],1):
                if c:
                    values.setdefault(comparable(c["value"]),(c["value"],[]))[1].append(f"[{i}]")
            facts = " · ".join(f"{v} {''.join(ids)}" for v,ids in values.values())
            lines.append(row["title"][lang]+" — "+facts)
        if lines:
            sections.append("**"+(tr,en)[lang]+"**\n"+"\n".join(lines[:3]))
    return "\n\n".join(sections)


def compare_documents(req, unpack, notify, progress, root):
    files = req["files"]
    size = len(files)
    if not 2<=size<=4:
        raise ValueError("invalidFile")
    focus = set(re.findall(r"\w{3,}",normalize(req["prompt"]))) - STOP
    for tr,en,pattern in FIELDS:
        if re.search(r"\b(?:"+pattern+r")\b",normalize(req["prompt"])):
            focus.update(normalize(tr+" "+en).split())
    columns = []
    for index,doc in enumerate(files):
        notify(index,size,0,0)
        parts = unpack(doc)
        columns.append(candidates(parts,focus,lambda done:notify(index,size,done,len(parts))))
        del parts
    progress(56)
    items = [c for column in columns for c in column]
    for i,c in enumerate(items):
        c["id"] = i
    # Reserve exact keys across all files before pairing paraphrases.
    aligned = {}
    for j,column in enumerate(columns):
        for c in column:
            aligned.setdefault(c["key"],[None]*size)[j] = c
    generic = [k for k in aligned if k.startswith("text:")]
    matrix = similarities(items,root,progress) if len(generic)>1 else None
    if matrix is not None:
        edges = []
        for i,key in enumerate(generic):
            for other in generic[i+1:]:
                score = max(float(matrix[a["id"],b["id"]]) for a in aligned[key] if a
                            for b in aligned[other] if b)
                if score>=.68:
                    edges.append((score,key,other))
        for _,key,other in sorted(edges, reverse=True):
            if key in aligned and other in aligned and not any(a and b for a,b in zip(aligned[key],aligned[other])):
                aligned[key] = [a or b for a,b in zip(aligned[key],aligned.pop(other))]
    rows = []
    for key,cells in aligned.items():
        filled = [c for c in cells if c]
        values = {comparable(c["value"]) for c in filled}
        if len(filled)==1:
            kind = "single"
        elif any(c.get("multiple") or c["key"]!=key for c in filled):
            kind = "related"
        elif len(values)==1:
            kind = "same"
        elif key.startswith(("label:", "field:")):
            kind = "different"
        else:
            kind = "related"
        rank = max(c["score"] for c in filled) + len(filled) + (kind=="different")
        rows.append(dict(kind=kind, title=filled[0]["title"], rank=rank, cells=cells))
    rows.sort(key=lambda row:-row["rank"])
    # Keep at least one source per file even with many unmatched fields.
    selected = rows[:20]
    for j in range(size):
        if not any(row["cells"][j] for row in selected):
            selected.append(next(row for row in rows if row["cells"][j]))
    sources = []
    budget = (1060-len(req["prompt"].encode()))//size-43
    for j,doc in enumerate(files):
        matches = [r["cells"][j] for r in selected if r["cells"][j]]
        evidence = []
        for c in matches:
            line = c["text"].replace("<|","< |")
            if len(("; ".join(evidence+[line])).encode())<=budget:
                evidence.append(line)
            elif not evidence:
                evidence.append(line.encode()[:budget].decode(errors="ignore"))
        sources.append(dict(name=doc["name"],page=matches[0]["page"],part=matches[0]["part"],
                            text="; ".join(evidence),mode="comparison"))
    progress(90)
    summary = field_summary(selected,req["prompt"])
    for row in selected:
        del row["rank"]
        for cell in row["cells"]:
            if cell:
                for field in ("key","title","score","id"):
                    del cell[field]
    return {"sources":sources,"summary":summary,
            "comparison":{"rows":selected,"semantic":matrix is not None}}
