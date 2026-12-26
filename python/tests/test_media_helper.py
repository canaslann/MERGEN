import json
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
import documents


def helper(idle):
    code = ("import sys;from pathlib import Path;sys.path.insert(0,sys.argv[1]);"
            f"import desktop_media;desktop_media.serve(Path('absent'),{idle})")
    return subprocess.Popen([sys.executable, "-X", "utf8", "-c", code, str(ROOT / "python")],
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf8")


class MediaHelper(unittest.TestCase):
    def test_answers_until_the_input_ends(self):
        with helper(60) as child:
            for word, page in (("İzmir", 1), ("Bursa", 2)):
                doc = {"name": "a.txt", "parts": [[1, "İzmir şubesi"], [2, "Bursa şubesi"]]}
                print(json.dumps({"op": "passages", "prompt": word, "files": [doc]}),
                      file=child.stdin, flush=True)
                self.assertEqual(json.loads(child.stdout.readline())[0]["page"], page)
            print('{"op":"passages"}', file=child.stdin, flush=True)
            self.assertEqual(json.loads(child.stdout.readline()), {"error": "invalidFile"})
            child.stdin.close()
            self.assertEqual(child.wait(20), 0)

    def test_ends_when_idle(self):
        with helper(.3) as child:
            self.assertEqual(child.wait(20), 0)  # Its input is still open.

    def test_encoder_is_loaded_once(self):
        documents.shared_encoder.cache_clear()
        self.addCleanup(documents.shared_encoder.cache_clear)
        with patch.object(documents, "Encoder") as load:
            self.assertIs(documents.shared_encoder(Path("a")), documents.shared_encoder(Path("a")))
        load.assert_called_once()


if __name__ == "__main__":
    unittest.main()
