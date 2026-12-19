"""Measure user-visible latency with automatic capture on and a private test DB."""
from check_chat_history import chat_command, chat_env
import argparse
import sqlite3
from contextlib import closing
from pathlib import Path
import statistics
import subprocess
import tempfile
import time
from threading import Thread

ROOT = Path(__file__).resolve().parents[1]
PROMPT = b"Sen     > "


def bench(home, delay):
    with subprocess.Popen(chat_command(), cwd=ROOT,
                          env=chat_env(home),
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT) as proc:
        def read(marker):
            buf = bytearray()
            while not buf.endswith(marker):
                byte = proc.stdout.read(1)
                if not byte:
                    raise RuntimeError(buf.decode("utf8", "replace"))
                buf.extend(byte)
            return buf

        def send(text):
            proc.stdin.write((text + "\n").encode())
            proc.stdin.flush()

        def measure(text):
            start = time.perf_counter()
            send(text)
            read(b"MERGEN  > ")
            first = proc.stdout.read(1)
            ttft = time.perf_counter() - start
            answer = first + read(PROMPT)
            elapsed = time.perf_counter() - start
            assert answer.splitlines()[0].strip().strip(b".!") in (b"OK", b"MERGEN"), answer[:200]
            return round(ttft*1000), round(elapsed*1000)

        read(PROMPT)
        measure("Sadece MERGEN yaz.")
        samples = []
        gpu = subprocess.Popen(["nvidia-smi", "--query-gpu=utilization.gpu,memory.used",
                                "--format=csv,noheader,nounits", "-lms", "100"],
                               stdout=subprocess.PIPE, text=True)

        def monitor():
            for line in gpu.stdout:
                samples.append(tuple(map(int, line.strip().split(","))))

        thread = Thread(target=monitor)
        thread.start()
        try:
            results = []
            for _ in range(6):
                send("Yeni sohbet aç.")
                read(PROMPT)
                a = measure("I usually prefer short answers. Reply with only OK.")
                time.sleep(delay)
                b = measure("Sadece MERGEN yaz.")
                results.append((*a, *b))
                print(results[-1], flush=True)
        finally:
            gpu.terminate()
            gpu.wait()
            thread.join()
            gpu.stdout.close()
        print("median ms (first, ready, follow-up first, ready)",
              list(map(statistics.median, zip(*results))))
        if samples:
            print("GPU utilization mean/peak %, peak MiB, samples",
                  round(statistics.mean(u for u, _ in samples), 1),
                  max(u for u, _ in samples), max(m for _, m in samples), len(samples))
        start = time.perf_counter()
        proc.communicate(b"/cik\n", timeout=30)
        print("shutdown ms", round((time.perf_counter()-start)*1000))
        assert proc.returncode == 0
        with closing(sqlite3.connect(Path(home) / "history.sqlite3")) as db:
            if db.execute("SELECT 1 FROM sqlite_master WHERE name='memory_pending'").fetchone():
                print("pending at exit", db.execute("SELECT count(*) FROM memory_pending").fetchone()[0])
                print("profile", db.execute("SELECT label,value FROM memories").fetchall())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--delay-ms", type=int, default=320)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="mergen-latency-") as temp:
        bench(temp, args.delay_ms/1000)
