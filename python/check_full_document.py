"""Opt-in, end-to-end section reduction check with isolated saved history."""
import json
import subprocess
import tempfile
from pathlib import Path

from check_chat_history import ROOT, chat_env


def check(home):
    # Sixteen long, distinct passages require an intermediate model call for
    # each group within the desktop model's 2048-token context window.
    parts = [[i, f"Chapter {i}. Project team {i} will validate its backup procedures "
              f"with an independent reviewer before the launch on 15 May 2030 "
              f"and publish report R-{100+i} for the committee."] for i in range(1, 17)]
    doc = dict(key="plan", name="plan.pdf", size=5000, parts=parts)
    prompt = "When is launch scheduled? Give only the date."
    with subprocess.Popen([ROOT / "target/release/desktop_worker.exe"],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
                          encoding="utf8", cwd=ROOT, env=chat_env(home)) as worker:
        try:
            print(json.dumps(dict(op="chat", analysis=True, files=[doc], prompt=prompt)),
                  file=worker.stdin, flush=True)
            progress, answer = [], ""
            for line in worker.stdout:
                event = json.loads(line)
                assert "error" not in event, event
                if "progress" in event:
                    progress.append(event["progress"])
                answer += event.get("text", "")
                if event.get("done"):
                    result = event["result"]
                    break
            else:
                raise AssertionError("Analysis stopped early")
            print(answer)
            assert "2030" in answer
            # A saved chat also keeps an index of the file.
            assert {p["phase"] for p in progress} == {"index", "scan", "merge", "write"}, progress
            percentages = [p["percent"] for p in progress]
            assert percentages == sorted(percentages)
            assert len(result["sources"]) == 4
            assert [s["page"] for group in result["sources"]
                    for s in group["sections"]] == list(range(1, 17))
            print("16 sections, 4 groups, ordered progress OK")
        finally:
            worker.stdin.close()
            worker.wait(timeout=20)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        check(Path(tmp))
