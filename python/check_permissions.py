"""Use a disposable profile to verify desktop authorization before side effects."""
import json
import os
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def check(home):
    folder = home / "allowed"
    folder.mkdir()
    inside = folder / "sample.md"
    inside.write_text("Document permission test 4521", encoding="utf8")
    outside = home / "outside.md"
    outside.write_text("not authorized", encoding="utf8")
    env = dict(os.environ, MERGEN_CHAT_HOME=str(home))
    exe = ROOT / "target/release/examples/desktop_worker.exe"
    with subprocess.Popen([exe], cwd=ROOT, env=env, text=True, encoding="utf8",
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as worker:
        def send(op, error=None, **params):
            print(json.dumps(dict(op=op, **params)), file=worker.stdin, flush=True)
            while True:
                row = json.loads(worker.stdout.readline())
                assert row.get("error") == error, row
                if error or row.get("done"):
                    return row.get("result")

        def mode(tool, mode):
            return send("setPermission", tool=tool, mode=mode)

        mode("root", str(folder))
        send("addFile", "folder", arg=str(folder / ".." / outside.name))
        send("extractPath", "folder", arg=str(outside), key="outside")
        send("attachment", "folder", name=inside.name, key="anonymous")
        send("extract", "folder", name=inside.name, key="anonymous", data="QQ==")
        assert not send("files")["files"]
        assert "4521" in str(send("extractPath", arg=str(inside), key="inside"))
        assert send("permissions")["history"][0][-1] == "ok"
        mode("files", "ask")
        assert send("addFile", arg=str(inside))["challenge"]["tool"] == "files"
        send("decision", "permission", approve=False)
        send("decision", "permission", approve=True)
        assert send("addFile", arg=str(inside))["challenge"]
        item = send("decision", approve=True)["files"][0]
        mode("files", "allow")
        assert send("dropFile", arg=item["id"])["challenge"]
        send("decision", "permission", approve=False)
        assert send("files")["files"] == [item]
        mode("microphone", "ask")
        assert send("dictate", capture="no-grant")["challenge"]
        send("decision", "permission", approve=False)
        mode("microphone", "allow")
        mode("web", "block")
        send("webLink", "permission", url="https://example.org")
        mode("clipboard", "block")
        previous = send("permissions")["history"]
        send("paste", "permission", private=True)
        send("microphone", private=True)
        assert send("permissions")["history"] == previous
        send("paste", "permission")
        mode("paused", "yes")
        for op in ("attachment", "dictate", "clipboard", "files", "microphone"):
            send(op, "permission")
        send("chat", "permission", web="always", prompt="weather today")
        assert mode("reset", "")["paused"]
        assert send("permissions")["root"] == ""
        worker.stdin.close()
        assert worker.wait(timeout=10) == 0
    reply = subprocess.check_output([exe], cwd=ROOT, env=env, text=True,
                                    input=json.dumps({"op":"permissions"})+chr(10))
    assert json.loads(reply)["result"]["paused"]


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        check(Path(folder))
    print("Desktop permission checks passed")
