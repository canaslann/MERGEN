"""Installer checks against a tiny local HTTP server; no external downloads."""

import contextlib
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import io
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    "setup_engine", Path(__file__).resolve().parents[2] / "scripts/setup_engine.py"
)
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)


class InstallerTests(unittest.TestCase):
    @contextlib.contextmanager
    def server(self, content, honor_range=True):
        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                start, end = map(int, self.headers["Range"].removeprefix("bytes=").split("-"))
                body = content[start:end + 1] if honor_range else content
                self.send_response(206 if honor_range else 200)
                self.send_header("Content-Range", f"bytes {start}-{end}/{len(content)}")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_args):
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/fixture"
        finally:
            server.shutdown()
            server.server_close()
            thread.join()

    def test_range_download_preserves_prefix_and_reassembles_exact_bytes(self):
        content = bytes(range(256)) * 23
        with tempfile.TemporaryDirectory() as directory, self.server(content) as url:
            partial = Path(directory) / "archive.part"
            partial.write_bytes(content[:417])
            with contextlib.redirect_stdout(io.StringIO()):
                installer.parallel_download(url, partial, len(content), chunk_size=1024)
            self.assertEqual(partial.read_bytes(), content)
            self.assertEqual(list(Path(directory).glob("*.chunk")), [])

    def test_ignored_range_does_not_append_a_full_response(self):
        content = b"fixture body"
        with tempfile.TemporaryDirectory() as directory, self.server(content, False) as url:
            partial = Path(directory) / "archive.part"
            partial.write_bytes(content[:3])
            with patch.object(installer.time, "sleep"), self.assertRaises(RuntimeError):
                installer.parallel_download(url, partial, len(content))
            self.assertEqual(partial.read_bytes(), content[:3])

    def test_corrupt_cached_archive_is_preserved_and_not_installed(self):
        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory) / "archive.zip"
            destination.write_bytes(b"corrupt")
            with patch.object(installer.subprocess, "run") as run, self.assertRaises(RuntimeError):
                installer.download("https://unused.invalid", destination,
                                   hashlib.sha256(b"expected").hexdigest())
            run.assert_not_called()
            self.assertEqual(destination.read_bytes(), b"corrupt")
