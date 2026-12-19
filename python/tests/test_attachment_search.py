import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from desktop_media import passages


def file(name, *texts):
    return {"name": name, "parts": list(enumerate(texts, 1))}


class AttachmentSearch(unittest.TestCase):
    def test_heading_and_duplicate(self):
        question = "When is the review?"
        answer = "The review is on 6 May."
        doc = file("agenda.pdf", question, answer, answer)
        hits = passages({"prompt":question, "files":[doc]})
        self.assertEqual(hits[0]["text"], answer)
        self.assertTrue(hits[0]["reranked"])
        self.assertEqual(sum(h["text"] == answer for h in hits), 1)

    def test_large_snapshot(self):
        import base64
        from desktop_media import read_attachment
        data = b"archive " * 125000 + b"Reference ID-873."
        doc = read_attachment({"key":"k", "name":"report.txt",
                               "data":base64.b64encode(data)})
        self.assertIn("packed", doc)
        hits = passages({"prompt":"ID-873", "files":[doc]})
        self.assertIn("ID-873", hits[0]["text"])

    def test_identifiers_and_source_location(self):
        doc = file("notes.pdf", "KUZ-180 KUZ-180", "KUZ-18", "KUZ-189")
        hits = passages({"prompt": "KUZ-18", "files": [doc]})
        self.assertEqual((hits[0]["page"], hits[0]["text"]), (2, "KUZ-18"))

    def test_offline_fallback_and_comparison(self):
        docs = [file("a.md", "other", "delivery Monday"),
                file("b.md", "delivery Tuesday", "other")]
        with patch.dict(os.environ, MERGEN_RECALL="off"):
            hits = passages({"prompt": "delivery", "files": docs}, ROOT / ".tools/recall")
        self.assertEqual({h["text"] for h in hits}, {"delivery Monday", "delivery Tuesday"})
        self.assertTrue(all(h["mode"] == "keyword" for h in hits))

    def test_summary(self):
        doc = file("a.md", "start", "body", "more", "end")
        hits = passages({"prompt": "Özetle", "files": [doc]})
        self.assertEqual([h["text"] for h in hits[:2]], ["start", "end"])

    @unittest.skipUnless(os.getenv("MERGEN_TEST_SEMANTIC"), "requires installed MiniLM")
    def test_cross_language(self):
        doc = file("policy.pdf", "Ofis her sabah saat dokuzda açılır.",
                   "Yemek kartı ödemeleri ay sonunda yapılır.",
                   "Çalışanların yıllık izin süresi 20 iş günüdür.",
                   "Toplantılar cuma günü yapılır.")
        for prompt in ["Senede kaç gün tatil yapabilirim?", "How much vacation time do employees get?"]:
            hits = passages({"prompt": prompt, "files": [doc]}, ROOT / ".tools/recall")
            self.assertEqual((hits[0]["mode"], hits[0]["page"]), ("hybrid", 3))
