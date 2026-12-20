"""Install local, multilingual CPU dictation in the project only."""
import hashlib
from pathlib import Path
import subprocess
import sys

root = Path(__file__).resolve().parents[1] / ".tools" / "voice"
root.mkdir(parents=True, exist_ok=True)
if not (root / "pywhispercpp-1.5.1.dist-info").exists():
    subprocess.run([sys.executable, "-m", "pip", "install", "--target", str(root),
                    "--only-binary=:all:", "--no-deps", "pywhispercpp==1.5.1"], check=True)
model = root / "ggml-small.bin"
digest = "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b"


def valid(path):
    if not path.exists():
        return False
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest() == digest


if not valid(model):
    part = model.with_suffix(".part")
    subprocess.run(["curl.exe", "-fsSL", "--retry", "2", "--max-time", "1800",
                    "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin",
                    "-o", str(part)], check=True)
    if not valid(part):
        raise ValueError("Unexpected Whisper model digest")
    part.replace(model)
print("Local voice model verified.")
