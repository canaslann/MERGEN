"""Install local speech recognition and the spoken voice inside the project only.

A 670 MB download, about 950 MB on disk. Everything runs on the CPU and works without a network afterwards.
"""
import hashlib
from pathlib import Path
import subprocess
import sys
import tarfile

ROOT = Path(__file__).resolve().parents[1] / ".tools" / "speech"
SHERPA = "https://github.com/k2-fsa/sherpa-onnx/releases/download/"
KULAK = "https://huggingface.co/veripazari/ufakzeka-kulak/resolve/main/sherpa-onnx-tdt/"
VOICE = "sherpa-onnx-supertonic-3-tts-int8-2026-05-11"
ENGLISH = "sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-560ms-int8-2026-06-11"
# Path below ROOT, address, SHA-256.
FILES = [
    ("silero_vad.onnx", SHERPA + "asr-models/silero_vad.onnx",
     "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6"),
    ("ufakzeka-kulak/encoder.int8.onnx", KULAK + "encoder.int8.onnx",
     "8b19aa33674fc55ef6a37f01569be19e1b7fed5057ec1bea483c19d3ef07e4ea"),
    ("ufakzeka-kulak/decoder.int8.onnx", KULAK + "decoder.int8.onnx",
     "ef9ae1cc76112970f959da1351b702436ace8a3c94e7631952ba54cb4c806919"),
    ("ufakzeka-kulak/joiner.int8.onnx", KULAK + "joiner.int8.onnx",
     "526499204410eb962dac609aed2140dbeff8d5f7e98037c187d735031ef80664"),
    ("ufakzeka-kulak/tokens.txt", KULAK + "tokens.txt",
     "af3092629f214e420ee9a4b563663227cd1998cdd23e1a08a41d489142499c03"),
]
# Folder below ROOT, a file that proves it is complete, archive, SHA-256.
ARCHIVES = [
    (VOICE, "voice.bin", SHERPA + "tts-models/", "82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427"),
    (ENGLISH, "tokens.txt", SHERPA + "asr-models/", "c6bf5e0df765f9d5b43bc9e0536d4b4b3e7d40bdf5ecf13e45f134c51c05ae3a"),
]


def valid(path, digest):
    if not path.is_file():
        return False
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest() == digest


def fetch(target, address, digest):
    if valid(target, digest):
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    part = target.with_suffix(".part")
    subprocess.run(["curl.exe", "-fsSL", "--retry", "3", "--max-time", "3600", address, "-o", str(part)], check=True)
    if not valid(part, digest):
        part.unlink()
        raise ValueError(f"Unexpected digest: {target.name}")
    part.replace(target)


def main():
    ROOT.mkdir(parents=True, exist_ok=True)
    if not (ROOT / "sherpa_onnx-2.0.4.dist-info").is_dir():
        subprocess.run([sys.executable, "-m", "pip", "install", "--target", str(ROOT), "--only-binary=:all:", "--no-deps",
                        "sherpa-onnx==2.0.4", "sherpa-onnx-core==2.0.4"], check=True)
    for name, address, digest in FILES:
        fetch(ROOT / name, address, digest)
        print("ready", name, flush=True)
    for name, proof, address, digest in ARCHIVES:
        if not (ROOT / name / proof).is_file():
            archive = ROOT / (name + ".tar.bz2")
            fetch(archive, address + archive.name, digest)
            with tarfile.open(archive) as package:
                package.extractall(ROOT, filter="data")
            archive.unlink()
        print("ready", name, flush=True)
    print("Local speech is ready.")


if __name__ == "__main__":
    main()
