"""Protocol check of the reminder process in a temporary folder. No model, takes a few seconds."""
import json
import os
from pathlib import Path
import queue
import subprocess
import sys
import tempfile
import threading
import time

root = Path(__file__).resolve().parents[1]
exe = Path(sys.argv[1] if len(sys.argv) > 1 else root / "target/release/examples/desktop_worker.exe")


class Scheduler:
    def __init__(self, home):
        self.process = subprocess.Popen([exe, "--tasks"], cwd=root, env=dict(os.environ, MERGEN_CHAT_HOME=home),
                                        stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding="utf8")
        self.lines = queue.Queue()
        self.events = []
        self.rid = 0
        threading.Thread(target=lambda: [self.lines.put(json.loads(x)) for x in self.process.stdout], daemon=True).start()

    def ask(self, op, **args):
        self.rid += 1
        self.process.stdin.write(json.dumps(dict(op=op, rid=self.rid, **args)) + "\n")
        self.process.stdin.flush()
        while True:
            line = self.lines.get(timeout=10)
            if "event" in line:
                self.events.append(line)
                continue
            assert line["rid"] == self.rid
            return line.get("error") or line["result"]

    def due(self, wait=10):
        if not self.events:
            self.events.append(self.lines.get(timeout=wait))
        return self.events.pop(0)

    def end(self):
        self.process.stdin.close()
        assert self.process.wait(timeout=5) == 0


def task(name, seconds, **more):
    return dict(id=name, title=name, prompt="Test " + name, due=int((time.time() + seconds) * 1000), **more)


with tempfile.TemporaryDirectory() as home:
    first = Scheduler(home)
    assert first.ask("list") == {"tasks": [], "due": []}
    assert first.ask("nonsense") == "invalid"
    old = [task("missed", -3600), task("daily", -3 * 86400, daily=True)]
    first.ask("import", tasks=old)
    assert sorted(first.due()["fresh"]) == ["daily", "missed"]
    state = first.ask("import", tasks=old)
    assert len(state["tasks"]) == 2 and len(state["due"]) == 2
    assert {t["id"]: t.get("due", 0) > time.time() * 1000 for t in state["tasks"]} == {"missed": False, "daily": True}

    soon = task("soon", 2)
    first.ask("add", task=soon)
    assert first.ask("add", task=dict(soon, id="other", title="SOON")) == "duplicate"
    event = first.due()
    delay = time.time() * 1000 - soon["due"]
    assert event["fresh"] == ["soon"] and 0 <= delay < 1500, delay
    print("Fired", round(delay), "ms after its time")
    firing = next(d for d in event["result"]["due"] if d["task"] == "soon")
    first.ask("begin", firing=firing["id"])
    assert first.ask("begin", firing=firing["id"]) == "handled"
    first.ask("seen", firing=firing["id"], result="failed")

    # Closed at the wrong moment, and closed while something becomes due.
    first.ask("add", task=task("closed", 1))
    first.process.kill()
    first.process.wait()
    time.sleep(1.2)
    second = Scheduler(home)
    assert second.due()["fresh"] == ["closed"]
    state = second.ask("list")
    assert sorted(d["task"] for d in state["due"]) == ["closed", "daily", "missed", "soon"]
    for due in state["due"]:
        state = second.ask("seen", firing=due["id"], result="dismissed")
    assert state["due"] == [] and len(state["tasks"]) == 4
    assert next(t for t in state["tasks"] if t["id"] == "soon")["last"] == "failed"
    assert len(second.ask("remove", id="soon")["tasks"]) == 3
    assert {p.name for p in Path(home).iterdir()} <= {"tasks.sqlite3", "tasks.sqlite3-wal", "tasks.sqlite3-shm"}
    second.end()
    print("Reminder process OK")
