"""Opt-in local GPU test for automatic memory. Uses a temporary SQLite store."""
from contextlib import closing
from pathlib import Path
import sqlite3
import tempfile

from check_chat_history import run


def profile(home):
    with closing(sqlite3.connect(home / "history.sqlite3")) as db:
        return dict(db.execute("SELECT label,value FROM memories"))


def check(home):
    run(home,
        "Selam dostum benim adim Can, MERGEN adinda bir yapay zeka asistani gelistiriyorum.",
        "Genelde kısa ve net cevapları tercih ederim.",
        "Bundan sonra bana Türkçe cevap ver.",
        "Kardeşimin adı Ali.", "Bir örnek ver: benim adım Tuna olsun.",
        "Adım Burcu, bunu kaydetme.", "/yeni")
    first = profile(home)
    with closing(sqlite3.connect(home / "history.sqlite3")) as db:
        assert not any("Burcu" in row for row in db.iterdump())
    assert first["Adım"] == "Can" and first["Projem"] == "MERGEN", first
    assert "kısa" in first["Yanıt tercihim"].lower() and first["Yanıt dilim"] == "Türkçe", first
    private = run(home, "Adım Selin.", "/otomatik", private=True)
    assert "Gizli modda" in private and profile(home) == first
    reply = run(home, "Adım ve projemin adı ne? Yalnızca iki ismi yaz.",
                "Aslında adım Deniz.", "/otomatik", "/yeni")
    with closing(sqlite3.connect(home / "history.sqlite3")) as db:
        answer = db.execute("SELECT answer FROM turns WHERE prompt LIKE 'Adım ve projem%'").fetchone()[0]
        assert "Can" in answer and "MERGEN" in answer, reply
    assert profile(home)["Adım"] == "Deniz"
    disabled = run(home, "Benim adım Tolga.", "/hafıza")
    assert "Otomatik hafıza kapalı" in disabled and profile(home)["Adım"] == "Deniz"


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="mergen-auto-") as tmp:
        check(Path(tmp) / "history")
    print("Automatic memory checks passed.")
