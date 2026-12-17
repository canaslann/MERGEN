"""Opt-in GPU test. Never use the actual personal history directory."""
from contextlib import closing
from pathlib import Path
import sqlite3
import tempfile

from check_chat_history import run


def check(home):
    path = home / "history.sqlite3"
    # Model an older installation with transcripts and no memories table.
    run(home, "Sadece TAMAM yaz.")
    with closing(sqlite3.connect(path)) as db:
        db.execute("DROP TABLE memories")
        db.commit()
    run(home, "/hatırla", "Adım", "Deniz", "/hatırla", "Proje kodum", "MAVI-847",
        "/yeni", "/hafıza")
    with closing(sqlite3.connect(path)) as db:
        assert db.execute("SELECT count(*) FROM turns").fetchone() == (1,)
        assert db.execute("SELECT count(*) FROM memories").fetchone() == (2,)
    before = path.read_bytes()
    private = run(home, "/hafıza", "/hatırla", "/unut",
                  "Proje kodumu biliyorsan yaz, bilmiyorsan sadece YOK yaz.", private=True)
    assert "MAVI-847" not in private and "Deniz" not in private
    assert path.read_bytes() == before
    normal = run(home, "Kayıtlı proje kodumu yaz. Yalnızca kodu yaz.",
                 "/hatırla", "Adım", "Defne", "evet", "/yeni",
                 "Benim adım ne? Yalnızca adımı yaz.",
                 "/unut", "2", "hayır", "/unut", "2", "sil", "/gizli", "/hafıza")
    assert "Silme iptal edildi" in normal
    with closing(sqlite3.connect(path)) as db:
        assert db.execute("SELECT label,value FROM memories").fetchall() == [("Adım", "Defne")]
        replies = db.execute("SELECT answer FROM turns ORDER BY id").fetchall()
        assert len(replies) == 3 and "MAVI-847" in replies[1][0], replies
        assert "Defne" in replies[2][0], replies
    after = run(home, "/yeni", "/hafıza",
                "Proje kodumu biliyorsan yaz, bilmiyorsan sadece YOK yaz.")
    assert "MAVI-847" not in after and "Defne" in after


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="mergen-memory-") as tmp:
        check(Path(tmp) / "history")
    print("Personal memory checks passed.")
