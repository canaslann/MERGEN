"""Opt-in live test using a temporary history and the installed GPU model."""

import os
import sqlite3
import subprocess
import tempfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def run(home, *lines, private=False):
    launcher = "gizli-sohbet.cmd" if private else "sohbet.cmd"
    result = subprocess.run(
        [str(ROOT / launcher)], cwd=ROOT, encoding="utf-8",
        env=dict(os.environ, MERGEN_CHAT_HOME=str(home)),
        input="\n".join((*lines, "/cik", "")), capture_output=True, timeout=240,
    )
    print(result.stdout)
    if result.returncode:
        raise RuntimeError(result.stderr)
    return result.stdout


def check(home):
    path = home / "history.sqlite3"
    private = run(home, "Gizli kod 7432. Sadece TAMAM yaz.", "/durum", private=True)
    assert "Gizli sohbet" in private and not home.exists()
    run(home, "Kodum KIVI-804. Yalnızca TAMAM yaz.", "/yeni",
        "Kısaca merhaba de.", "/geçmiş", "/aç", "1", "/gizli",
        "Sadece GIZLI485 yaz.")
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT chat_id FROM selection").fetchone() == (1,)
        assert db.execute("SELECT count(*) FROM turns").fetchone() == (2,)
        assert not any("GIZLI485" in row for row in db.iterdump())
    db.close()
    resumed = run(home, "Kodum neydi? Sadece kodu yaz.", "/oku",
                  "/sil", "1", "hayır", "/sil", "2", "sil", "/geçmiş")
    assert "Sohbet #1 açıldı" in resumed and "Silme iptal edildi" in resumed
    assert "Kodum KIVI-804" in resumed and "Sohbet #2 silindi" in resumed
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT id FROM chats").fetchall() == [(1,)]
        assert db.execute("SELECT chat_id FROM turns").fetchall() == [(1,), (1,)]
        answer = db.execute("SELECT answer FROM turns ORDER BY id DESC LIMIT 1").fetchone()[0]
        assert "KIVI-804" in answer, answer
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    db.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="mergen-history-") as tmp:
        check(Path(tmp) / "history")
    print("GPU history checks passed.")
