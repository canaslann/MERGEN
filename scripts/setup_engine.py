"""Explicit, project-local Ollama and test-model installation. Python stdlib only."""

import argparse
import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import shutil
import subprocess
import sys
import time
import urllib.request
import zipfile


ROOT = Path(__file__).resolve().parents[1]
ENGINE = ROOT / ".tools" / "ollama"
VERSION = "v0.35.0"
ARCHIVE_SHA = "d6f7d3dd4f5d013553a78c1e78b2521fcf41d43dd2863e4596cdc046fe6036db"
MANIFEST_SHA = "a8b0c51577010a279d933d14c2a8ab4b268079d44c5c8830c0a93900f1827c67"
CHAT_SHA = "359d7dd4bcdab3d86b87d73ac27966f4dbb9f5efdfcc75d34a8764a09474fae7"
INSTRUCT_SHA = "0edcdef34593eac1aa2be9c7d06c432dcf81945adca5eca2f27662c18f168ba0"
MAIN_SHA = "d8b0f5e9760cd1682034f292d7ef72ec46f432149be0df7574bf2d6e92e38c04"


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def parallel_download(url, partial, size, chunk_size=1024 * 1024):
    """Append verified byte ranges to an existing prefix; final SHA is checked by caller."""
    offset = partial.stat().st_size if partial.exists() else 0
    if offset > size:
        raise RuntimeError(f"Partial file is larger than expected: {partial}")
    ranges = [(start, min(start + chunk_size, size) - 1) for start in range(offset, size, chunk_size)]

    def fetch(bounds):
        start, end = bounds
        chunk = partial.with_name(f"{partial.name}.{start}-{end}.chunk")
        if chunk.exists() and chunk.stat().st_size == end - start + 1:
            return chunk
        for attempt in range(3):
            try:
                request = urllib.request.Request(url, headers={"Range": f"bytes={start}-{end}"})
                with urllib.request.urlopen(request, timeout=45) as response:
                    expected_range = f"bytes {start}-{end}/{size}"
                    if response.status != 206 or response.headers.get("Content-Range") != expected_range:
                        raise RuntimeError("Server did not honor the requested byte range")
                    with chunk.open("wb") as output:
                        shutil.copyfileobj(response, output, 1024 * 1024)
                if chunk.stat().st_size != end - start + 1:
                    raise RuntimeError("Incomplete download range")
                return chunk
            except (OSError, RuntimeError):
                if attempt == 2:
                    raise
                time.sleep(attempt + 1)

    pool = ThreadPoolExecutor(max_workers=8)
    try:
        with partial.open("ab") as output:
            for chunk in pool.map(fetch, ranges):
                with chunk.open("rb") as source:
                    shutil.copyfileobj(source, output, 1024 * 1024)
                output.flush()
                chunk.unlink()
                print(f"Downloaded {output.tell() / 1e6:.1f} / {size / 1e6:.1f} MB", flush=True)
    finally:
        pool.shutdown(wait=True, cancel_futures=True)


def download(url, destination, expected_sha, size=None):
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.is_file():
        if digest(destination) != expected_sha:
            raise RuntimeError(f"Existing file has wrong SHA-256; left untouched: {destination}")
        print(f"Verified cached {destination.name}", flush=True)
        return
    partial = destination.with_name(destination.name + ".part")
    print(f"Downloading {destination.name} (resumable)...", flush=True)
    if size and size > 16 * 1024 * 1024:
        parallel_download(url, partial, size, chunk_size=4 * 1024 * 1024)
    else:
        subprocess.run([
            "curl.exe", "--fail", "--location", "--silent", "--show-error",
            "--retry", "3", "--connect-timeout", "30", "--max-time", "120",
            "--continue-at", "-", "--output", str(partial), url,
        ], check=True)
    if digest(partial) != expected_sha:
        raise RuntimeError(f"SHA-256 mismatch; file was not installed: {partial}")
    partial.replace(destination)
    print(f"Verified {destination.name}", flush=True)


def main(with_model=False, with_chat=False, with_instruct=False, with_main=False):
    if sys.platform != "win32":
        raise RuntimeError("This installer targets Windows x64.")
    ENGINE.mkdir(parents=True, exist_ok=True)
    archive = ENGINE / "downloads" / "ollama-windows-amd64.zip"
    download(
        f"https://github.com/ollama/ollama/releases/download/{VERSION}/ollama-windows-amd64.zip",
        archive, ARCHIVE_SHA, 1461196158,
    )
    installed = ENGINE / VERSION
    marker = installed / ".archive-sha256"
    if not (marker.is_file() and marker.read_text().strip() == ARCHIVE_SHA
            and (installed / "ollama.exe").is_file()):
        installed.mkdir(parents=True, exist_ok=True)
        print("Extracting verified engine archive...", flush=True)
        with zipfile.ZipFile(archive) as bundle:
            for entry in bundle.infolist():
                target = (installed / entry.filename).resolve()
                if not target.is_relative_to(installed.resolve()):
                    raise RuntimeError("Archive entry escapes the engine directory")
            bundle.extractall(installed)
        marker.write_text(ARCHIVE_SHA + "\n", encoding="utf-8")

    print(f"Engine installed: {installed / 'ollama.exe'}", flush=True)
    if not (with_model or with_chat or with_instruct or with_main):
        print("Model download skipped. Add --with-model when ready to install the test model.", flush=True)
        return

    if with_model:
        install_model("qwen2.5", "0.5b", MANIFEST_SHA, "test-model.json")
    if with_chat:
        install_model("qwen3", "4b", CHAT_SHA, "chat-model.json")
    if with_instruct:
        install_model("qwen3", "4b-instruct-2507-q4_K_M", INSTRUCT_SHA, "instruct-model.json")
    if with_main:
        install_model("qwen3.5", "4b-q4_K_M", MAIN_SHA, "qwen35-model.json")


def install_model(family, tag, expected, config):
    registry = f"https://registry.ollama.ai/v2/library/{family}"
    manifest = ENGINE / "downloads" / f"{family}-{tag}.manifest.json"
    download(f"{registry}/manifests/{tag}", manifest, expected)
    data = json.loads(manifest.read_bytes())
    store = ENGINE / "models"
    model_path = None
    for layer in [data["config"], *data["layers"]]:
        sha = layer["digest"].removeprefix("sha256:")
        if len(sha) != 64 or any(c not in "0123456789abcdef" for c in sha):
            raise RuntimeError("Invalid digest in pinned manifest")
        blob = store / "blobs" / f"sha256-{sha}"
        download(f"{registry}/blobs/sha256:{sha}", blob, sha, layer["size"])
        if blob.stat().st_size != layer["size"]:
            raise RuntimeError(f"Wrong blob size: {blob}")
        if layer["mediaType"] == "application/vnd.ollama.image.model":
            model_path = blob
    target = store / "manifests" / "registry.ollama.ai" / "library" / family / tag
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_name(tag + ".tmp")
    temporary.write_bytes(manifest.read_bytes())
    temporary.replace(target)
    (ENGINE / config).write_text(json.dumps({
        "name": f"{family}:{tag}", "path": str(model_path), "manifest_sha256": expected,
    }, indent=2) + "\n", encoding="utf-8")
    print(f"{family}:{tag} installed at {model_path}", flush=True)
    print("Installation complete. No service was started; no global settings were changed.", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--with-model", action="store_true", help="Also download the 398 MB Qwen test model")
    parser.add_argument("--with-chat", action="store_true", help="Cache Qwen3 4B Thinking (2.5 GB)")
    parser.add_argument("--with-instruct", action="store_true", help="Cache Qwen3 4B Instruct (2.5 GB)")
    parser.add_argument("--with-main", action="store_true", help="Cache Qwen3.5 4B for chat, reasoning and images (3.3 GB)")
    args = parser.parse_args()
    try:
        main(with_model=args.with_model, with_chat=args.with_chat, with_instruct=args.with_instruct,
             with_main=args.with_main)
    except (OSError, RuntimeError, subprocess.CalledProcessError, zipfile.BadZipFile) as error:
        print(f"Engine setup failed: {error}", file=sys.stderr)
        sys.exit(1)
