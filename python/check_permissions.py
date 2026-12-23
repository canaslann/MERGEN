"""Use a disposable profile to verify desktop authorization before side effects."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def check(home):
    folder = home / "allowed"
    folder.mkdir()
    inside = folder / "sample.md"
    inside.write_text("Document permission test 4521", encoding="utf8")
    outside = home / "outside.md"
    outside.write_text("not authorized", encoding="utf8")
    env = dict(os.environ, MERGEN_CHAT_HOME=str(home), MERGEN_DESKTOP=str(home), MERGEN_PRELOAD="0")
    exe = ROOT / ("target/release/examples/desktop_worker" + (".exe" if os.name == "nt" else ""))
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

        # Requests run directly by default. Nothing is asked, limits still apply.
        assert send("permissions")["confirm"] == "direct"
        send("createFolder", desktop=True, path="direct")
        assert (home / "direct").is_dir()
        assert send("closeApp", app="Spotify")["direct"] is True
        assert send("volume", command="set", value=30)["act"] == "volume"
        for bad in [dict(op="volume", command="set", value=900), dict(op="openSettings", command="ms-settings:about"),
                    dict(op="typeText", app="cmd", content="dir\n"), dict(op="windowAction", command="minimize", app="C:/a.exe"),
                    dict(op="webLink", url="file:///C:/Windows"), dict(op="webLink", url="http://example.org")]:
            send(bad.pop("op"), "permission", **bad)
        # Everything below asks before a change.
        assert mode("confirm", "critical")["confirm"] == "critical"
        send("listFolder", "folder", root="", path="")
        root = mode("root", str(folder))["root"]
        send("createFolder", "folder", desktop=True, path="escape")
        assert not (home / "escape").exists()
        send("openApp", "permission", app="C:/foo.exe")
        assert send("openApp", app="Spotify")["appAction"] == "openApp"
        assert send("closeApp", app="Spotify")["challenge"]["action"] == "closeApp"
        send("decision", "permission", approve=False)
        mode("apps", "block")
        send("openApp", "permission", app="Firefox")
        mode("apps", "ask")
        assert send("openApp", app="Visual Studio Code")["challenge"]["tool"] == "apps"
        send("decision", "permission", approve=False)
        assert send("closeApp", app="Steam")["challenge"]["tool"] == "apps"
        assert send("decision", approve=True)["appAction"] == "closeApp"
        send("terminalInfo", "permission", command="invalid")
        assert send("terminalInfo", command="hostname")["challenge"]["tool"] == "terminal"
        assert send("decision", approve=True)["output"]
        send("listFolder", "folder", root=str(home), path="")
        send("readText", "folder", root=root, path="../outside.md")

        def change(op, path, error=None, approve=True, **args):
            challenge = send(op, root=root, path=path, **args)["challenge"]
            assert challenge["action"] == op and path in challenge["detail"]
            return send("decision", error, approve=approve)

        assert send("listFolder", root=root, path="")["entries"][0]["name"] == inside.name
        change("createFolder", "notes")
        change("createText", "notes/test.txt", "permission", approve=False, content="no")
        assert not (folder / "notes/test.txt").exists()
        change("createText", "notes/test.txt", content="İstanbul")
        change("createText", "notes/test.txt", "duplicate", content="replacement")
        assert send("readText", root=root, path="notes/test.txt")["content"] == "İstanbul"
        assert send("readText", root=root, path="Notes/TEST.txt")["content"] == "İstanbul"
        change("copyDocument", "notes/test.txt", to="copy.txt")
        change("moveDocument", "copy.txt", "duplicate", to="notes/test.txt")
        change("moveDocument", "copy.txt", "permission", approve=False, to="renamed.txt")
        assert (folder / "copy.txt").exists() and not (folder / "renamed.txt").exists()
        change("moveDocument", "copy.txt", to="renamed.txt")
        assert not (folder / "copy.txt").exists()
        assert (folder / "renamed.txt").read_text(encoding="utf8") == "İstanbul"
        for target in ("../escape.txt", "notes/../../escape.txt", "CON.txt", "x:stream.txt", "C:/escape.txt"):
            change("createText", target, "folder", content="blocked")
        change("moveDocument", "renamed.txt", "folder", to="../escape.txt")
        change("copyDocument", "../outside.md", "folder", to="inside.md")
        change("createText", "run.cmd", "invalidFile", content="blocked")
        assert not (home / "escape.txt").exists() and (folder / "renamed.txt").exists()
        change("editText", "renamed.txt", "changed", before="stale", content="overwritten")
        change("editText", "renamed.txt", "permission", approve=False, before="İstanbul", content="new")
        assert (folder / "renamed.txt").read_text(encoding="utf8") == "İstanbul"
        change("editText", "renamed.txt", before="İstanbul", content="new")
        assert (folder / "renamed.txt").read_text(encoding="utf8") == "new"
        change("recycleDocument", "renamed.txt", "permission", approve=False)
        assert (folder / "renamed.txt").exists()
        change("recycleDocument", "../outside.md", "folder")
        if "--recycle" in sys.argv:
            change("createText", "MERGEN-temporary-check.txt", content="Temporary permission check")
            change("recycleDocument", "MERGEN-temporary-check.txt")
            assert not (folder / "MERGEN-temporary-check.txt").exists()
        mode("files", "block")
        send("createFolder", "permission", root=root, path="blocked")
        assert not (folder / "blocked").exists()
        mode("files", "allow")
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
        send("listFolder", "permission", root=root, path="")
        send("createText", "permission", root=root, path="paused.md", content="blocked")
        assert not (folder / "paused.md").exists()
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
