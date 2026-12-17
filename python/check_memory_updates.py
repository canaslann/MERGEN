"""Check automatic consolidation and stale recall using only a temporary GPU session."""
from contextlib import closing
from pathlib import Path
import sqlite3
import tempfile

from check_chat_history import run


def check(home):
    path = home / "history.sqlite3"
    run(home, "Projemin adı Kuzey.", "My project is called KUZEY.",
        "My project is now called Atlas.", "Yeni sohbet aç.",
        "Projemin adı neydi? Yalnızca ismi yaz.")
    with closing(sqlite3.connect(path)) as db:
        assert db.execute("SELECT label,value FROM memories WHERE label='Projem'").fetchall() == [("Projem", "Atlas")]
        assert db.execute("SELECT turn_id FROM recall_hidden WHERE turn_id IN (1,2) ORDER BY 1").fetchall() == [(1,), (2,)]
        assert db.execute("SELECT count(*) FROM turns").fetchone() == (4,)
        answer = db.execute("SELECT answer FROM turns WHERE id=4").fetchone()[0].lower()
        assert "atlas" in answer and "kuzey" not in answer, answer
    run(home, "Yeni sohbet aç.", "What is the name of my project? Reply with just the name.",
        "Projemin adı Yıldız, bunu kaydetme.", "What do you remember about me?")
    with closing(sqlite3.connect(path)) as db:
        answer = db.execute("SELECT answer FROM turns ORDER BY id DESC LIMIT 1").fetchone()[0].lower()
        assert "atlas" in answer and "kuzey" not in answer, answer
        assert not any("Yıldız" in line for line in db.iterdump())
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="mergen-updates-") as tmp:
        check(Path(tmp) / "history")
    print("Automatic profile updates and recall checks passed.")
