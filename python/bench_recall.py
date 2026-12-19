"""Repeatable end-to-end latency and cross-chat recall check on synthetic data."""
import os
from check_chat_history import chat_command, chat_env
from pathlib import Path
import sqlite3
import statistics
import subprocess
import tempfile
import time
from contextlib import closing

ROOT = Path(__file__).resolve().parents[1]
PAIRS = [
    ("Yaz tatilinde kalacağımız otelin adı Mavi Çınar.", "Tatil için hangi otelde konaklayacaktık?", "Çınar"),
    ("Ofisteki yazıcının kartuş sipariş numarası KRT-782.", "Yazıcı mürekkebi için verdiğimiz siparişin kodu neydi?", "782"),
    ("Bahçedeki domatesleri her salı akşamı suluyoruz.", "Domateslere hangi gün su veriyorduk?", "salı"),
    ("The backup server is called PINE-642.", "Yedekleme sunucumuzun ismi neydi?", "642"),
    ("Konferans için ayırttığımız salonun adı Lale.", "Which room did we book for the conference?", "Lale"),
    ("We chose cedar wood for the kitchen cabinets.", "What material did we choose for the kitchen cupboards?", "cedar"),
]


def seed(home):
    with closing(sqlite3.connect(home / "history.sqlite3")) as db, db:
        db.executescript("""
        CREATE TABLE chats(id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL);
        CREATE TABLE turns(id INTEGER PRIMARY KEY, chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
            prompt TEXT, answer TEXT, tokens INTEGER, created TEXT DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE memory_settings(singleton INTEGER PRIMARY KEY, enabled INTEGER);
        INSERT INTO memory_settings VALUES(1,0);
        """)
        for prompt, _, _ in PAIRS:
            chat = db.execute("INSERT INTO chats(title) VALUES(?)", (prompt,)).lastrowid
            db.execute("INSERT INTO turns(chat_id,prompt,answer,tokens) VALUES(?,?,'Tamam.',3)", (chat,prompt))


def main():
    with tempfile.TemporaryDirectory(prefix="mergen-bench-") as tmp:
        seed(Path(tmp))
        start = time.perf_counter()
        with subprocess.Popen(chat_command(), cwd=ROOT,
                env=chat_env(tmp), stdin=subprocess.PIPE,
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT) as p:
            def read():
                data = bytearray()
                while not data.endswith(b"Sen     > "):
                    b = p.stdout.read(1)
                    if not b:
                        raise RuntimeError(data.decode("utf8", "replace"))
                    data.extend(b)
                return data.decode("utf8")

            def ask(text):
                now = time.perf_counter()
                p.stdin.write((text+"\n").encode())
                p.stdin.flush()
                out = read()
                return time.perf_counter()-now, out

            read()
            print("startup", round(time.perf_counter()-start, 3), flush=True)
            baseline = []
            hits = 0
            for chat, (_, question, expected) in enumerate(PAIRS, 1):
                ask("Yeni bir sohbet başlatalım.")
                elapsed, answer = ask("Sadece MERGEN yaz.")
                baseline.append(elapsed)
                ask("Start a new chat.")
                extra = " Answer briefly, say UNKNOWN if unsure." if question.startswith(("Which","What")) else " Çok kısa yanıtla, bilmiyorsan YOK yaz."
                elapsed, answer = ask(question+extra)
                print(round(elapsed,3), answer.strip()[:160], flush=True)
                hits += (expected.casefold() in answer.casefold()
                         and f"↳ Sohbet #{chat}\n" in answer)
            print("control", [round(v,3) for v in baseline], "median",round(statistics.median(baseline),3),
                  "recall", hits, "/", len(PAIRS))
            if os.environ.get("MERGEN_RECALL") != "off":
                assert hits == len(PAIRS)
                ask("Yeni sohbet aç.")
                ask("Festival için Papatya salonunu seçtik. Sadece TAMAM yaz.")
                _, summary = ask("Bu sohbeti tek cümlede özetle.")
                print(summary.strip())
                assert "↳ Sohbet #" in summary and "papatya" in summary.casefold()
                ask("Start a new chat.")
                _, previous = ask("What did we decide last time? Answer briefly.")
                print(previous.strip())
                assert "↳ Sohbet #" in previous and "papatya" in previous.casefold()
                assert any(word in previous.lower().split() for word in ("we", "the", "chose", "was", "selected")), previous
                _, unsaved = ask("Yedekleme sunucumuzun ismi neydi? Bunu kaydetme.")
                assert "↳ Sohbet #" not in unsaved and "642" not in unsaved
                private, _ = p.communicate(
                    "Gizli moda geç.\nNew chat\nWhat do you remember about me?\n"
                    "Yedekleme sunucumuzun ismi neydi? Kısaca yanıtla.\n".encode(), timeout=60)
                output = private.decode("utf8")
                assert "Yeni gizli sohbet" in output and "Gizli modda" in output
                assert "↳ Sohbet #" not in output and "642" not in output
                with closing(sqlite3.connect(Path(tmp) / "history.sqlite3")) as db:
                    assert db.execute("SELECT count(*) FROM turns").fetchone() == (3*len(PAIRS)+3,)
                print("Summary, private mode and unsaved turn checks passed.")
            else:
                p.communicate(timeout=20)
            assert p.returncode == 0

if __name__ == "__main__":
    main()
