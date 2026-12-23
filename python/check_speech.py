"""Live check of hearing, speaking and a whole spoken exchange.

MERGEN speaks the test questions itself, so no microphone is opened. Run while
MERGEN is closed. Add a folder with tr.json/en.json recordings to test real people.
"""
import base64
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import uuid
import wave

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "python"))
from check_chat_history import chat_env
from speech import RATE, content

SAID = [
    ("tr", "Not defterini aç."), ("tr", "Selam, nasılsın?"), ("tr", "Bugün hava nasıl olacak?"), ("tr", "Beni duyabiliyor musun?"),
    ("tr", "Yarın saat dokuzda bana toplantıyı hatırlat."), ("tr", "Türkiye'nin başkenti neresi?"),
    ("en", "What is the weather like today?"), ("en", "Open the calculator, please."), ("en", "Tell me a short story about a bird."),
]


class Worker:
    def __init__(self, home, preload):
        self.child = subprocess.Popen([ROOT / "target/release/examples" / ("desktop_worker.exe" if os.name == "nt" else "desktop_worker")], cwd=ROOT,
                                      env=dict(chat_env(home), MERGEN_PRELOAD=preload), stdin=subprocess.PIPE,
                                      stdout=subprocess.PIPE, text=True, encoding="utf8")

    def send(self, **data):
        print(json.dumps(data, ensure_ascii=False), file=self.child.stdin, flush=True)

    def lines(self):
        while True:
            line = self.child.stdout.readline()
            if not line:
                raise RuntimeError("worker exited")
            data = json.loads(line)
            yield data
            if data.get("done") or "error" in data:
                return

    def ask(self, **data):
        self.send(**data)
        last = list(self.lines())[-1]
        return last.get("result", last)

    def close(self):
        self.child.stdin.close()
        try:
            self.child.wait(30)
        except subprocess.TimeoutExpired:
            self.child.kill()


def samples(audio):
    """Spoken reply to what a 16 kHz microphone would deliver."""
    with wave.open(io.BytesIO(base64.b64decode(audio))) as sound:
        rate = sound.getframerate()
        data = np.frombuffer(sound.readframes(sound.getnframes()), "<i2").astype(np.float32) / 32768
    tap = np.arange(-96, 97)
    low = np.sinc(2 * 7600 / rate * tap) * np.hamming(193)
    data = np.convolve(data, low / low.sum(), "same")
    return np.interp(np.arange(int(len(data) * RATE / rate)) * rate / RATE, np.arange(len(data)), data)


def packed(audio):
    return base64.b64encode((np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes()).decode()


def listen(worker, capture, audio, spoken="", tail=2.0):
    """Play audio into the worker at normal speed, as the interface does."""
    audio = np.concatenate([np.zeros(RATE // 2), audio, np.zeros(int(RATE * tail))])
    noise = np.random.default_rng(1).normal(0, .0015, len(audio))
    begin, position, first, partials, stopped = time.time(), 0, True, [], None
    ending = (len(audio) / RATE) - tail
    while position < len(audio):
        ready = min(len(audio), int((time.time() - begin) * RATE))
        if ready - position < 2560 and ready < len(audio):
            time.sleep(.01)
            continue
        result = worker.ask(op="hear", capture=capture, start=first, data=packed((audio + noise)[position:ready]), spoken=spoken)
        first, position = False, ready
        if result.get("partial"):
            partials.append(result["partial"])
        if result.get("interrupt") and stopped is None:
            stopped = time.time() - begin - .5
        if "final" in result or result.get("noise") or "error" in result:
            return result, time.time() - begin - ending, partials, stopped
    return {}, 0, partials, stopped


def main(folder, chatting=True):
    failed = []

    def check(good, *text):
        print("OK  " if good else "FAIL", *text, flush=True)
        if not good:
            failed.append(str(text[0]))

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as home:
        speech, chat = Worker(home, "0"), Worker(home, "1" if chatting else "0")
        try:
            capture = str(uuid.uuid4())
            begin = time.time()
            speech.ask(op="microphone", capture=capture)
            first = speech.ask(op="hear", capture=capture, start=True, data=packed(np.zeros(2560)))
            check("error" not in first, "ears ready", f"{time.time() - begin:.1f}s", first)
            begin = time.time()
            check("audio" in speech.ask(op="speak", text="Merhaba.", lang="tr", voice="deep"), "voice ready", f"{time.time() - begin:.1f}s")
            if chatting:
                chat.ask(op="chat", prompt="Merhaba", web="off", private=True)
            right, waits, clips = 0, [], {}
            for lang, text in SAID:
                begin = time.time()
                clips[text] = samples(speech.ask(op="speak", text=text, lang=lang, voice="clear")["audio"])
                made = time.time() - begin
                result, wait, partials, _ = listen(speech, capture, clips[text])
                heard = (result.get("final") or {}).get("text", "")
                good = content(heard) == content(text)
                right += good
                waits.append(wait)
                print("  ok  " if good else "  miss", f"voice {made:.2f}s, message {wait:.2f}s after the last word,", repr(text), "->", repr(heard),
                      (result.get("final") or {}).get("language"), f"{len(partials)} drafts", flush=True)
            check(right >= len(SAID) - 2, "own voice understood", f"{right}/{len(SAID)}, median wait {np.median(waits):.2f}s")

            # Its own voice must not interrupt it, a person must.
            reply = "Bugün hava on sekiz derece ve açık, dışarı çıkmak için güzel bir gün."
            echo = samples(speech.ask(op="speak", text=reply, lang="tr", voice="deep")["audio"])
            result, _, _, stopped = listen(speech, capture, echo * .5, spoken=reply)
            check(stopped is None and "final" not in result, "echo ignored", result)
            person = clips["Beni duyabiliyor musun?"]
            result, _, _, stopped = listen(speech, capture, person, spoken=reply)
            check(stopped is not None and "final" in result, "interruption", f"after {stopped or 0:.2f}s of speech", result.get("final"))
            burst = np.random.default_rng(2).normal(0, .2, RATE // 5) * np.hanning(RATE // 5)
            result, *_ = listen(speech, capture, burst)
            check("final" not in result, "a knock sends nothing", result)

            # A whole exchange: last word of the question to first sound of the reply.
            for lang, question in (("tr", "Türkiye'nin başkenti neresi?"), ("tr", "Selam, nasılsın?"), ("en", "Tell me a short story about a bird."))[:3 if chatting else 0]:
                result, wait, _, _ = listen(speech, capture, clips[question])
                asked, begun = time.time(), None
                chat.send(op="chat", prompt=(result.get("final") or {}).get("text", question), web="off", private=True, voice=True, lang="tr")
                answer, sound = "", None
                for data in chat.lines():
                    answer += data.get("text", "")
                    begun = begun or (time.time() - asked if answer else None)
                    if sound is None and re.search(r"[.!?…](?:\s|$)", answer) and len(answer) > 9:
                        ready = time.time() - asked
                        speech.ask(op="speak", text=re.split(r"(?<=[.!?…])\s", answer)[0], lang=lang, voice="deep")
                        sound = time.time() - asked
                check(sound is not None and wait + sound < 4, "exchange", f"{wait + sound if sound else 0:.1f}s from last word to reply (heard {wait:.1f}, first word {begun or 0:.1f}, sentence {ready:.1f}, voice {sound - ready:.1f})", repr(question), "->", repr(answer[:300]))

            # Dictation keeps everything, including the pause.
            text = "Merhaba Ayşe Hanım, yarınki toplantıya katılamayacağım. Notları bana gönderirseniz çok sevinirim."
            audio = samples(speech.ask(op="speak", text=text, lang="tr", voice="clear")["audio"])
            audio = np.concatenate([audio, np.zeros(RATE * 3), clips["Yarın saat dokuzda bana toplantıyı hatırlat."]])
            for start in range(0, len(audio), 8000):
                speech.ask(op="hear", capture=capture, start=start == 0, hold=True, data=packed(audio[start:start + 8000]))
            begin = time.time()
            result = speech.ask(op="hear", capture=capture, hold=True, end=True, data="")
            check("katılamayacağım" in result.get("text", "") and "hatırlat" in result.get("text", ""), "dictation", f"{time.time() - begin:.2f}s to finish", result)

            for lang in ("tr", "en"):
                index = folder / f"{lang}.json" if folder else None
                if not index or not index.is_file():
                    continue
                import soundfile
                wrong = total = 0
                for name, truth in json.loads(index.read_text("utf8"))[:20]:
                    data, rate = soundfile.read(str(folder / name), dtype="float32", always_2d=True)
                    data = data.mean(axis=1)
                    if rate > RATE:
                        tap = np.arange(-128, 129)
                        low = np.sinc(2 * 7600 / rate * tap) * np.hamming(257)
                        data = np.convolve(data, low / low.sum(), "same")
                    data = np.interp(np.arange(int(len(data) * RATE / rate)) * rate / RATE, np.arange(len(data)), data)
                    speech.ask(op="hear", capture=capture, start=True, hold=True, data=packed(data))
                    heard = speech.ask(op="hear", capture=capture, hold=True, end=True, data="").get("text", "")
                    a, b = content(truth), content(heard)
                    row = list(range(len(b) + 1))
                    for i, x in enumerate(a, 1):
                        last, row[0] = row[0], i
                        for j, y in enumerate(b, 1):
                            last, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, last + (x != y))
                    wrong, total = wrong + row[-1], total + len(a)
                print(f"  people, {lang}: {100 * wrong / total:.1f}% of words wrong", flush=True)
            speech.ask(op="voiceEnd", capture=capture)
        finally:
            speech.close()
            chat.close()
    return failed


if __name__ == "__main__":
    chatting = "--no-chat" not in sys.argv
    given = [a for a in sys.argv[1:] if not a.startswith("--")]
    folder = Path(given[0]) if given else None
    if folder and (folder.parent / "lib").is_dir():
        sys.path.append(str(folder.parent / "lib"))
    problems = main(folder, chatting)
    print("RESULT", "FAILED: " + ", ".join(problems) if problems else "PASSED")
    sys.exit(bool(problems))
