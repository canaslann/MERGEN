"""Live check of chat, web search and cancelling with the installed model.

Nothing is opened or created. Chats use a temporary home.
Run while MERGEN is closed. Answers are printed so that a person can judge them.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "python"))
from check_main_model import chat_env

WEB = [
    "Van'da bugün deprem oldu mu?", "Dolar kaç TL?", "Malatya'da hava nasıl?", "Python'un en son sürümü hangisi?",
    "2026 Nobel Edebiyat Ödülü'nü kim kazandı?", "Who won the 2026 FIFA World Cup?", "İnönü Üniversitesi rektörü kim?",
    "Türkiye'de asgari ücret ne kadar?", "Fotosentez nedir?", "Galatasaray'ın son maçı kaç kaç bitti?",
    "What is the latest version of Rust?", "Zeynep Karataşlıoğlu'nun 2031 romanı ne anlatıyor?",
]


def main(web_only=False):
    failed = []
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as home, subprocess.Popen(
            [ROOT / "target/release/examples/desktop_worker.exe"], cwd=ROOT, env=chat_env(home),
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf8") as worker:
        def write(data):
            print(json.dumps(data, ensure_ascii=False), file=worker.stdin, flush=True)

        def read(stop_after=None):
            """Return the result, the text and the time of the first word."""
            start, text, first, stopped = time.time(), "", None, None
            while True:
                line = worker.stdout.readline()
                if not line:
                    raise RuntimeError("worker exited")
                data = json.loads(line)
                if data.get("text"):
                    first = first or time.time() - start
                    text += data["text"]
                if stop_after and not stopped and len(text) > stop_after[0]:
                    stopped = time.time()
                    write({"op": stop_after[1]})
                if data.get("done") or "error" in data:
                    return data.get("result", data), text, first, time.time() - (stopped or start)

        def ask(op, **args):
            write(dict(op=op, **args))
            return read()

        def check(good, *text):
            print("OK  " if good else "FAIL", *text, flush=True)
            if not good:
                failed.append(str(text[0]))

        try:
            ask("chat", prompt="Merhaba", web="off", private=True)
            if not web_only:
                # Stopping an answer must leave the model loaded and ready.
                long = "Osmanlı tarihini çok uzun ve ayrıntılı anlat."
                for how in ("cancel", "cut"):
                    write(dict(op="chat", prompt=long, web="off"))
                    result, text, _, took = read((120, how))
                    kept = "id" in result if how == "cut" else result.get("error") == "canceled"
                    check(kept and took < 1.5, f"stop with {how}", f"{took:.2f}s", str(result)[:80])
                    result, text, first, took = ask("chat", prompt="2+2 kaç eder?", web="off", private=True)
                    check("4" in text and took < 6, "next question", f"first word {first or 0:.2f}s", repr(text[:80]))
                write(dict(op="chat", prompt="Adım adım çöz: 17 kişi 5 kişilik masalara oturuyor, kaç masa gerekir?", web="off", private=True))
                time.sleep(3)
                write({"op": "cancel"})
                result, text, _, took = read()
                check(result.get("error") == "canceled", "stop while thinking", f"{took:.2f}s after cancel")
                # Spoken replies are short and have no markup.
                for prompt in ("Uykusuzluğa ne iyi gelir?", "Bana biraz kara deliklerden bahset", "What should I cook tonight?", "Merhaba, nasılsın?"):
                    result, text, first, took = ask("chat", prompt=prompt, web="off", private=True, voice=True)
                    check(len(text) < 420 and not any(c in text for c in "*#|") and "\n-" not in text, "spoken reply",
                          f"first {first or 0:.2f}s all {took:.1f}s", repr(text))
            for prompt in WEB:
                result, text, first, took = ask("chat", prompt=prompt, web="auto", lang="tr" if not prompt.startswith("W") else "en")
                found = [row.get("host") for row in (result.get("web") or {}).get("items", [])]
                print(f"  web {took:.1f}s", prompt, "->", repr(text[:700]), found, "missed" if result.get("webMissed") else "",
                      result.get("error", ""), flush=True)
        finally:
            worker.stdin.close()
            try:
                worker.wait(30)
            except subprocess.TimeoutExpired:
                worker.kill()
    return failed


if __name__ == "__main__":
    problems = main("--web" in sys.argv)
    print("RESULT", "FAILED: " + ", ".join(problems) if problems else "PASSED")
    sys.exit(bool(problems))
