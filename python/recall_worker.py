"""Offline Turkish/English retrieval. Runs only for normal MERGEN sessions."""
import json
import os
from pathlib import Path
import queue
import re
import sqlite3
import sys
import threading
import unicodedata

os.environ["RAYON_NUM_THREADS"] = "1"
os.environ["OPENBLAS_NUM_THREADS"] = "1"
import numpy as np
if "MERGEN_RECALL_WORKER" not in globals():
    from documents import Encoder


def normalized(text):
    return "".join(c for c in unicodedata.normalize("NFKD", text.casefold().replace("ı", "i"))
                   if not unicodedata.combining(c))


def words(text):
    return set(re.findall(r"[a-z0-9]{3,}", normalized(text))) - {
        "the", "and", "which", "what", "was", "did", "our", "previous", "ben", "icin",
        "bir", "bana", "hangi", "neydi", "daha", "once", "gecen", "hatirla", "konusma"}


def variants(query):
    # Compare both the original and its topic, e.g. "what was the name of ...".
    short = re.sub(r"\b(what|where|when|which|the|did|was|were|our|we|is|of|name|"
                   r"hangi|gün|neydi|nedir|ismi|adı|ne|zaman|daha|önce|hatırlıyor|musun)\b",
                   " ", query, flags=re.IGNORECASE)
    short = " ".join(short.split()).strip(".,?! ")
    # The multilingual encoder is cased. Include an uncapitalized topic so
    # sentence-initial capitalization does not decide a cross-language match.
    return list(dict.fromkeys([query, short, short.lower()])) if len(short) >= 5 else [query]


def lexical(query_words, excerpt):
    tokens = words(excerpt)
    bonus = 0
    for word in query_words:
        if word in tokens:
            bonus += .09 if len(word) >= 5 else .035
        elif len(word) >= 7 and any(token[:6] == word[:6] for token in tokens):
            bonus += .16  # shared stem with different Turkish suffixes
    return min(.21, bonus)


def sensitive(excerpt):
    return re.search(r"@|<\||\d{7}|\b(password|sifre|parola|token|secret|iban|api key|gizli)",
                     normalized(excerpt))


def windows(text):
    # Overlap the slices to preserve facts straddling a boundary.
    text = " ".join(text.split())
    for offset in range(0, len(text), 210):
        yield text[offset:offset + 280]
        if offset + 280 >= len(text):
            break


def highlights(rows, limit):
    """Pick distinct passages, favoring decisions over greetings and repetitions."""
    rows = [r for r in rows if not sensitive(r[2])]
    if not rows:
        return []
    matrix = np.frombuffer(b"".join(r[3] for r in rows), "<f2").reshape(-1, 384).astype(np.float32)
    rank = matrix @ matrix.mean(axis=0)
    rank += np.linspace(.12, 0, len(rows))
    for i, (_, role, text, _) in enumerate(rows):
        rank[i] += .1 if len(text) >= 25 else -.2
        if role == 0:
            rank[i] += .12
            if re.search(r"\b(karar|sectik|hedef|plan|sonuc|decided|chose|agreed|goal|deadline)\b",
                         normalized(text)):
                rank[i] += .38
    result = []
    for _ in range(limit):
        i = int(rank.argmax())
        if rank[i] < -10:
            break
        tid, role, text, _ = rows[i]
        result.append((tid, role, text))
        similarity = matrix @ matrix[i]
        rank -= .45 * np.maximum(similarity, 0)
        rank[similarity > .96] = -100
        rank[[r[0] == tid for r in rows]] = -100
    return result


class Index:
    def __init__(self, db, encoder):
        self.db = db
        self.encoder = encoder
        self.db.execute("PRAGMA foreign_keys=ON")
        self.db.execute("PRAGMA secure_delete=ON")
        self.profile = {}
        self.compacting = False
        # A digest stores only pointers into the index. Queue old blocks once
        # on migration, and refresh affected blocks as the transcript changes.
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name='recall_digest'").fetchone():
            db.executescript("""
                BEGIN IMMEDIATE;
                CREATE TABLE recall_digest(
                    chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
                    turn_id INTEGER NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
                    role INTEGER NOT NULL, PRIMARY KEY(chat_id,turn_id)
                ) WITHOUT ROWID;
                CREATE INDEX digest_turn ON recall_digest(turn_id);
                CREATE TABLE recall_dirty(
                    chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
                    block INTEGER NOT NULL, PRIMARY KEY(chat_id,block)
                ) WITHOUT ROWID;
                INSERT OR IGNORE INTO recall_dirty SELECT chat_id,id/24 FROM turns;
                CREATE TRIGGER digest_insert AFTER INSERT ON recall_v1
                WHEN NEW.role=0 AND NEW.part=0 BEGIN
                    INSERT OR IGNORE INTO recall_dirty SELECT chat_id,id/24 FROM turns WHERE id=NEW.turn_id;
                END;
                CREATE TRIGGER digest_retire AFTER INSERT ON recall_hidden BEGIN
                    DELETE FROM recall_digest WHERE turn_id=NEW.turn_id;
                    INSERT OR IGNORE INTO recall_dirty SELECT chat_id,id/24 FROM turns WHERE id=NEW.turn_id;
                END;
                COMMIT;
            """)

    def compact(self):
        job = self.db.execute("SELECT chat_id,block FROM recall_dirty ORDER BY chat_id DESC,block DESC LIMIT 1").fetchone()
        if not job:
            return False
        chat, block = job
        bounds = (chat, block*24, block*24+23)
        with self.db:
            # Bound the transaction to 24 turns. All vectors already exist.
            if not self.db.execute("DELETE FROM recall_dirty WHERE chat_id=? AND block=?", job).rowcount:
                return True
            rows = self.db.execute("""
                SELECT turn_id,role,excerpt,embedding FROM turns t JOIN recall_v1 r ON t.id=r.turn_id
                WHERE chat_id=? AND t.id BETWEEN ? AND ? AND part=0
                AND NOT EXISTS (SELECT 1 FROM recall_hidden h WHERE h.turn_id=t.id)
                ORDER BY t.id DESC,role
            """, bounds).fetchall()
            self.db.execute("DELETE FROM recall_digest WHERE chat_id=? AND turn_id BETWEEN ? AND ?", bounds)
            self.db.executemany("INSERT INTO recall_digest VALUES(?,?,?)",
                                [(chat, tid, role) for tid, role, _ in highlights(rows, 3)])
        return True

    def extend(self, interrupted=None):
        if self.compacting:
            return self.compact()
        # Encode outside write transactions. Check the row again in case it
        # was deleted (or its ID reused) while the encoder was running.
        rows = self.db.execute("""
            SELECT id,prompt,answer FROM turns t
            WHERE NOT EXISTS(SELECT 1 FROM recall_v1 r WHERE r.turn_id=t.id)
            ORDER BY id DESC LIMIT 4
        """).fetchall()
        if not rows:
            self.compacting = True
            return self.compact()
        chunks = [(i, role, n, part) for i, row in enumerate(rows)
                  for role, text in enumerate(row[1:]) for n, part in enumerate(windows(text))]
        batches = []
        for j in range(0, len(chunks), 4):
            if interrupted and interrupted.is_set():
                return True
            batches.append(self.encoder.encode([r[3] for r in chunks[j:j+4]]))
        vectors = np.vstack(batches)
        with self.db:
            for (i, role, n, part), vector in zip(chunks, vectors):
                self.db.execute("""
                    INSERT OR IGNORE INTO recall_v1(turn_id,role,part,excerpt,embedding)
                    SELECT id,?,?,?,? FROM turns WHERE id=? AND prompt=? AND answer=?
                """, (role, n, part, vector.astype("<f2").tobytes(), *rows[i]))
        return True

    def search(self, req):
        text = req["query"].strip()
        # Keep follow-up instructions about answer format out of the search.
        query = text.split("?", 1)[0].strip() or text
        vectors = self.encoder.encode(variants(query))
        profile = req.get("profile", [])
        ratings = []
        if profile:
            keys = [p[1] for p in profile]
            missing = [k for k in keys if k not in self.profile]
            for i in range(0, len(missing), 8):
                batch = missing[i:i+8]
                self.profile.update(zip(batch, self.encoder.encode(batch)))
            self.profile = {k: self.profile[k] for k in keys}
            ratings = [[pid, float((vectors @ self.profile[k]).max()) + lexical(words(query), k)] for pid, k in profile]
        if not req["archive"]:
            return {"profile": ratings, "hits": []}
        # Search in bounded batches. Never mix a conversation's live tail
        # with recalled records or treat old model text as user facts.
        # Web turns are questions with a sourced answer, not user facts, so
        # they only answer a question about earlier conversations.
        query_words = words(query)
        cursor = self.db.execute("""
            SELECT t.chat_id,r.turn_id,r.role,r.excerpt,r.embedding,
                EXISTS (SELECT 1 FROM turn_kinds k WHERE k.turn_id=t.id AND kind='web') FROM recall_v1 r
            JOIN turns t ON t.id=r.turn_id
            WHERE r.role=0 AND NOT EXISTS (
                SELECT 1 FROM recall_hidden h WHERE h.turn_id=r.turn_id)
                AND r.turn_id NOT IN (SELECT id FROM turns WHERE chat_id=?
                    AND NOT EXISTS (SELECT 1 FROM recall_hidden h WHERE h.turn_id=turns.id)
                    ORDER BY id DESC LIMIT ?)
        """, (req["active"], req["recent"]))
        best = {}
        while rows := cursor.fetchmany(512):
            matrix = np.frombuffer(b"".join(row[4] for row in rows), dtype="<f2").reshape(len(rows), 384)
            scores = (matrix.astype(np.float32) @ vectors.T).max(axis=1)
            for i in scores.argsort()[-12:]:
                chat, turn, role, excerpt, _, web = rows[i]
                score = float(scores[i]) + lexical(query_words, excerpt)
                threshold = .50 if req["explicit"] else (.62 if "?" in text else .78)
                if score < threshold or normalized(excerpt) == normalized(text):
                    continue
                # A question with a trailing formatting request is still a
                # question. It cannot supply evidence for its own answer.
                if sensitive(excerpt) or (not req["explicit"] if web else "?" in excerpt):
                    continue
                if turn not in best or score > best[turn]["score"]:
                    best[turn] = dict(chat=chat, turn=turn, role=role, text=excerpt, score=score)
                    best[turn]["web"] = web
        hits = sorted(best.values(), key=lambda hit: (hit["score"], hit["turn"]), reverse=True)[:1]
        for hit in hits:
            if hit.pop("web"):
                reply, = self.db.execute("SELECT substr(answer,1,400) FROM turns WHERE id=?", (hit["turn"],)).fetchone()
                if not sensitive(reply):
                    hit["reply"] = reply
        return {"profile": ratings, "hits": hits}

    def summary(self, active, query):
        # Extract representative passages. No generative pass and no new facts.
        text = normalized(query)
        previous = any(cue in text for cue in ("onceki sohbet", "onceki konusma", "gecen sefer",
                       "last time", "previous chat", "previous conversation", "last chat"))
        current = any(cue in text for cue in ("bu sohbet", "bu konusma", "this chat", "this conversation"))
        if previous or (active is None and not current):
            row = self.db.execute(
                "SELECT chat_id FROM turns WHERE chat_id IS NOT ? ORDER BY id DESC LIMIT 1",
                (active,)).fetchone()
            active = row[0] if row else None
        rows = self.db.execute("""
            WITH recent AS (SELECT id FROM turns WHERE chat_id=? ORDER BY id DESC LIMIT 24),
            candidates AS (
                SELECT r.turn_id,r.role FROM recent JOIN recall_v1 r ON r.turn_id=recent.id WHERE part=0
                UNION SELECT turn_id,role FROM (SELECT turn_id,role FROM recall_digest
                    WHERE chat_id=? ORDER BY turn_id DESC LIMIT 384)
            )
            SELECT r.turn_id,r.role,r.excerpt,r.embedding FROM candidates c
            JOIN recall_v1 r ON r.turn_id=c.turn_id AND r.role=c.role AND r.part=0
            WHERE NOT EXISTS (SELECT 1 FROM recall_hidden h WHERE h.turn_id=r.turn_id)
            ORDER BY r.turn_id DESC,r.role
        """, (active, active)).fetchall()
        selected = [dict(chat=active, turn=tid, role=role, text=text)
                    for tid, role, text in highlights(rows, 5)]
        # What the app did belongs in a recap, even though search ignores it.
        actions = self.db.execute("""
            SELECT t.id,t.prompt,t.answer FROM turns t JOIN turn_kinds k ON k.turn_id=t.id
            WHERE t.chat_id=? AND kind='action'
            AND NOT EXISTS (SELECT 1 FROM turn_retired r WHERE r.turn_id=t.id)
            ORDER BY t.id DESC LIMIT 3
        """, (active,)).fetchall()
        for tid, prompt, answer in actions:
            text = " ".join(f"{prompt[:60]} -> {answer[:60]}".split())
            if not sensitive(text):
                selected.append(dict(chat=active, turn=tid, role=2, text=text))
        return {"hits":sorted(selected, key=lambda hit: hit["turn"])}


def main():
    jobs = queue.Queue()
    paused = threading.Event()

    def receive():
        for line in sys.stdin:
            job = json.loads(line)
            if job is None:
                break
            if job.get("idle") is False:
                paused.set()
            jobs.put(job)
        paused.set()
        jobs.put(None)

    threading.Thread(target=receive, daemon=True).start()
    encoder = Encoder(Path(sys.argv[1]))
    index = None
    pending = False
    documents_pending = False
    while True:
        try:
            job = jobs.get(block=not (pending or documents_pending) or paused.is_set())
        except queue.Empty:
            if not pending:
                try:
                    documents_pending = extend_documents(home, encoder)
                except Exception:
                    documents_pending = False
                continue
            try:
                pending = index.extend(paused)
            except sqlite3.OperationalError:
                pending = False
            continue
        if job is None:
            if index is not None:
                index.db.close()
            break
        if "open" in job:
            home = Path(job["open"]).parent
            documents_pending = (home / "documents.sqlite3").is_file()
            path = Path(job["open"]).resolve().as_uri() + "?mode=rw"
            index = Index(sqlite3.connect(path, uri=True, timeout=.3), encoder)
            pending = True
        elif "documents_changed" in job:
            documents_pending = True
        elif "documents" in job:
            try:
                if documents_pending:
                    documents_pending = extend_documents(home, encoder)
                result = execute(home, "ara", job["documents"], encoder)
                result["indexing"] = documents_pending
            except Exception:
                result = {"fallback": True}
            result["id"] = job.get("id")
            print(json.dumps(result), flush=True)
        elif "index" in job:
            index.compacting = False
            pending = True
        elif "idle" in job:
            if job["idle"]:
                paused.clear()
            else:
                paused.set()
        else:
            try:
                # On demand, make newly saved turns available even if input
                # was piped faster than the idle indexer could run.
                if pending and (job.get("summary") or job.get("explicit")) and not index.compacting:
                    pending = index.extend()
                result = index.summary(job["active"], job["query"]) if job.get("summary") else index.search(job)
                result["pending"] = pending
            except Exception as error:
                result = {"error": type(error).__name__}
            result["id"] = job.get("id")
            print(json.dumps(result, allow_nan=False), flush=True)


if __name__ == "__main__":
    if "MERGEN_RECALL_WORKER" not in globals():
        from documents import extend_documents, execute
    main()
