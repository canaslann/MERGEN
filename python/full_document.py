"""Bounded, extractive first pass across every attachment, including private chats."""
import re

if "MERGEN_RECALL_WORKER" not in globals():
    from documents import normalize


HEADING = re.compile(
    r"(?:^|\s)(?:#{1,6}\s+|(?:chapter|section|bölüm|kısım)\s+\d+\s*[:.–-]?\s*|"
    r"(?=(?:conclusions?|introduction|recommendations|risks?|sonuç|giriş|öneriler|riskler)\s*[:–-]))"
    r"([^#.!?\n]{2,70})", re.I)
SIGNAL = re.compile(r"\b(?:risk|sonuç|karar|hedef|öner|teslim|bütçe|maliyet|gereki|"
                    r"conclu|impact|recommend|decision|deadline|cost|budget|must|finding)", re.I)


def ranges(parts, limit=16):
    """Prefer explicit section breaks, subdividing long ranges when necessary."""
    headings = {}
    previous = None
    for i, (_, text) in enumerate(parts):
        mark = HEADING.search(text)
        if mark and mark[0].strip() != previous:
            previous = mark[0].strip()
            headings[i] = previous.lstrip("# ").strip()
    starts = list(range(len(parts))) if len(parts) <= limit else sorted({0, *headings})
    if len(starts) > limit:
        starts = [starts[i * len(starts) // limit] for i in range(limit)]
    starts.append(len(parts))
    while len(starts) <= limit:
        size, pos = max((b-a, i) for i, (a, b) in enumerate(zip(starts, starts[1:])))
        if size <= 4:
            break
        starts.insert(pos+1, starts[pos] + size // 2)
    return [(a, b, headings.get(a, "")) for a, b in zip(starts, starts[1:])]


def analyze(req, unpack, notify):
    """Use document order for coverage and preserve verbatim evidence for navigation."""
    words = set(re.findall(r"\w{4,}", normalize(req["prompt"])))
    results = []
    files = req["files"]
    for index, doc in enumerate(files):
        notify(index, len(files), 0, 0)
        parts = unpack(doc)
        if not parts:
            raise ValueError("emptyFile")
        seen = set()
        sections = []
        step = max(1, len(parts)//100)
        for a, b, heading in ranges(parts):
            best = None
            for i in range(a, b):
                page, text = parts[i]
                for line in re.split(r"(?<=[.!?;])\s+|(?=\s#{1,6} )", text):
                    line = line.strip()
                    if not line:
                        continue
                    terms = set(re.findall(r"\w{4,}", normalize(line)))
                    score = (4 * len(words.intersection(terms)) + 2 * bool(SIGNAL.search(line))
                             + 1.2 * bool(re.search(r"\d", line)) + min(len(terms), 15) / 10
                             + .5 * line.endswith((".", "!", "?")) - 6 * (line in seen)
                             - 2 * (len(line) < 16) - 1 * (i > a and text.startswith(line)
                                                            and line[:30] in parts[i-1][1]))
                    if best is None or score > best[0]:
                        best = (score, i, page, line)
                if (i+1) % step == 0 or i+1 == len(parts):
                    notify(index, len(files), i+1, len(parts))
            _, picked, page, line = best
            seen.add(line)
            sections.append(dict(start=a+1, end=b, heading=heading, page=page,
                                 part=picked+1, text=line, context=parts[picked][1]))
        results.append(dict(name=doc["name"], count=len(parts), sections=sections))
        del parts
    return results
