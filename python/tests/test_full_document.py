import base64
import json
import sys
import unittest
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from desktop_media import unpack
from full_document import analyze


class Analysis(unittest.TestCase):
    def test_coverage(self):
        for size in (1, 3, 7, 16, 17, 47, 503, 8192):
            parts = [[i+1, f"## Konu {i}. Belgede yalnızca genel bilgiler var."]
                     for i in range(size)]
            parts[size//2][1] = "Bütçe riski nedeniyle KIRLANGIÇ projesi ertelendi."
            progress = []
            rows = analyze({"prompt":"KIRLANGIÇ projesi", "files":[
                {"name":"plan.pdf","parts":parts}]}, unpack,
                lambda f, n, done, total: progress.append(done))[0]["sections"]
            self.assertEqual(progress, sorted(progress))
            self.assertEqual(progress[-1], size)
            self.assertLessEqual(len(rows), 16)
            self.assertEqual([i for row in rows for i in range(row["start"], row["end"]+1)],
                             list(range(1, size+1)))
            self.assertTrue(any("KIRLANGIÇ" in r["text"] for r in rows))
            for r in rows:
                self.assertIn(r["text"], parts[r["part"]-1][1])
                self.assertEqual(r["page"], r["part"])

    def test_turkish_capitals(self):
        parts = [[1, "Genel bilgiler ve uzun bir tanıtım metni burada, toplam 12 madde."],
                 [2, "YILLIK İZİN 14 GÜN"], [3, "Diğer konular hakkında genel bilgiler, toplam 34 madde."]]
        # One range, so only the matching words can favour the short line.
        docs = [{"name": "a", "parts": [[1, " ; ".join(t for _, t in parts)]]}]
        for prompt in ("yıllık izin", "YILLIK İZİN", "Yıllık İzin"):
            row, = analyze({"prompt": prompt, "files": docs}, unpack, lambda *a: None)[0]["sections"]
            self.assertIn("YILLIK İZİN", row["text"])

    def test_headers_and_compressed_input(self):
        parts = [[1,"# Introduction. The estimated cost is 700 USD."],
                 [24,"## Riskler. Teslim tarihi 7 Ekim."]]
        packed = base64.b64encode(zlib.compress(json.dumps(parts).encode()))
        docs = [{"name":"a.md","parts":parts},{"name":"b.pdf","packed":packed}]
        result = analyze({"files":docs,"prompt":"Riskler"}, unpack, lambda *a: None)
        self.assertEqual(result[0]["sections"], result[1]["sections"])
        self.assertEqual(result[1]["sections"][1]["heading"], "Riskler")
        self.assertEqual(result[1]["sections"][1]["page"], 24)

    def test_cancel_stops_scan(self):
        def cancel(*args):
            if args[2] >= 10:
                raise BrokenPipeError()
        with self.assertRaises(BrokenPipeError):
            analyze({"prompt":"Analyze", "files":[{"name":"test","parts":[[1,"text"]]*500}]},
                    unpack, cancel)
