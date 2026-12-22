"""Local integration smoke test. No actions run outside the test profile."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

root = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as home:
    start = time.monotonic()
    with subprocess.Popen(
        [root / "target/release/examples/desktop_worker.exe"], cwd=root,
        env=dict(os.environ, MERGEN_CHAT_HOME=home, MERGEN_DESKTOP=home,
                 MERGEN_PRELOAD="1", MERGEN_GPU_BACKEND="vulkan",
                 OLLAMA_VULKAN="true", CUDA_VISIBLE_DEVICES="-1"),
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding="utf8",
    ) as worker:
        def rpc(op, **args):
            worker.stdin.write(json.dumps(dict(op=op, **args)) + "\n")
            worker.stdin.flush()
            while True:
                line = json.loads(worker.stdout.readline())
                if "error" in line:
                    return line["error"]
                if line.get("done"):
                    return line["result"]

        state = rpc("models")
        assert state["preloading"] or state["loaded"] == "qwen-fast"
        assert rpc("setPermission", tool="hermes", mode="block")["hermes"] == "block"
        assert rpc("hermesPlan", prompt="test") == "permission"
        rpc("setPermission", tool="hermes", mode="allow")
        rpc("setPermission", tool="paused", mode="yes")
        assert rpc("hermesPlan", prompt="test") == "permission"
        rpc("setPermission", tool="paused", mode="no")
        while state["preloading"] and time.monotonic() - start < 150:
            time.sleep(.3)
            state = rpc("models")
        print("Startup", round(time.monotonic()-start, 2), state["loaded"], state["gpu"], flush=True)
        assert state["loaded"] == "qwen-fast"
        for prompt, expected in [
            ("Bilgisayar adımı ve kullanıcı adımı birlikte göster", ["hostname", "whoami"]),
            ("Masaüstünde Dersler isimli bir klasör oluşturabilir misin?", ["Dersler"])
        ]:
            t = time.monotonic()
            result = rpc("hermesPlan", prompt=prompt, private=True)
            print("Hermes", round(time.monotonic()-t, 2), result, flush=True)
            assert [s.get("command", s.get("path")) for s in result["steps"]] == expected
        assert not (Path(home)/"Dersler").exists()
        assert rpc(**result["steps"][0])["challenge"]["tool"] == "files"
        assert rpc("decision", approve=False) == "permission"
        assert not (Path(home)/"Dersler").exists()
        assert rpc(**result["steps"][0])["challenge"]["tool"] == "files"
        rpc("decision", approve=True)
        assert (Path(home)/"Dersler").is_dir()
        for prompt, expected in [
            ("Say hello in one word.", "qwen-fast"),
            ("Find the positive integer x where 3*x + 5 = 26. Answer briefly.", "qwen-chat")
        ]:
            t = time.monotonic()
            reply = rpc("chat", prompt=prompt, private=True, files=[], turns=[], web="off")
            print("Routing", round(time.monotonic()-t, 2), reply, flush=True)
            assert reply["model"] == expected
        worker.stdin.close()
