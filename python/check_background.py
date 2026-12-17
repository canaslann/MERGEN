"""Live GPU lifecycle and interruption checks using synthetic messages only."""
from contextlib import closing
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import time

from check_chat_history import ROOT


def check(home):
    with subprocess.Popen([str(ROOT / "sohbet.cmd")], cwd=ROOT,
                          env=dict(os.environ, MERGEN_CHAT_HOME=str(home)),
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT) as proc:
        def ask(text=None):
            if text is not None:
                proc.stdin.write((text+"\n").encode())
                proc.stdin.flush()
            output = bytearray()
            while not output.endswith(b"Sen     > "):
                byte = proc.stdout.read(1)
                if not byte:
                    raise RuntimeError(output.decode("utf8", "replace"))
                output.extend(byte)
            return output.decode("utf8")

        ask()
        with closing(sqlite3.connect(home / "history.sqlite3")) as db:
            def profile():
                return dict(db.execute("SELECT label,value FROM memories WHERE id NOT IN "
                                       "(SELECT memory_id FROM memory_inactive)"))

            ask("Benim adım Ece, Atlas adlı projeyi geliştiriyorum. Sadece MERGEN yaz.")
            time.sleep(.48)
            assert "MERGEN" in ask("Sadece MERGEN yaz.")
            deadline = time.monotonic() + 10
            while db.execute("SELECT count(*) FROM memory_pending").fetchone()[0]:
                assert time.monotonic() < deadline, "capture did not resume during idle time"
                time.sleep(.08)
            assert profile().get("Adım") == "Ece" and profile().get("Projem") == "Atlas", profile()
            question = ask("Orion adında yeni bir proje geliştiriyorum.")
            assert "yerini mi" in question and profile()["Projem"] == "Atlas", question
            ask("Both.")
            assert profile()["Projem"] == "Atlas, Orion", profile()
            ask("I work at Acme.")
            assert profile()["İşverenim"] == "Acme"
            ask("Geçen ay Acme'den ayrıldım.")
            assert "İşverenim" not in profile()
            assert db.execute("SELECT count(*) FROM memory_inactive").fetchone() == (1,)
            ask("Yeni sohbet aç.")
            answer = ask("Where do I currently work? Reply with the company or UNKNOWN.")
            assert "acme" not in answer.casefold(), answer
            assert not db.execute("PRAGMA foreign_key_check").fetchall()
        proc.communicate(b"/cik\n",timeout=20)
        assert proc.returncode == 0


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="mergen-idle-") as tmp:
        check(Path(tmp))
    print("Idle capture, project clarification and retraction checks passed.")
