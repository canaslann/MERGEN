import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from documents import execute


class Documents(unittest.TestCase):
    def test_reranking(self):
        self.file.write_text("When is the meeting? " * 32 + "The meeting is on 12 May.", encoding="utf8")
        self.ask("ekle", self.file)
        self.assertIn("12 May", self.ask("ara", "When is the meeting?")["hits"][0]["text"])

    def test_limit(self):
        from documents import pages, LIMIT
        self.assertEqual(LIMIT, 40 * 1024 * 1024)
        with self.file.open("wb") as stream:
            stream.truncate(LIMIT + 1)
        with self.assertRaises(ValueError):
            next(pages(self.file))

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.file = self.home / "başvuru formu.txt"

    def ask(self, op, arg=""):
        return execute(self.home, op, str(arg))

    def test_replace_rollback_delete(self):
        self.assertNotIn("hits", self.ask("ara", "test"))
        self.assertFalse((self.home / "documents.sqlite3").exists())
        self.file.write_text("IĞDIR görüşmeleri salı", encoding="utf8")
        self.ask("ekle", self.file)
        self.assertIn("salı", self.ask("ara", "igdir")["hits"][0]["text"])
        self.file.write_text("", encoding="utf8")
        with self.assertRaises(ValueError):
            self.ask("ekle", self.file)
        self.assertTrue(self.ask("ara", "gorusme")["hits"])
        self.file.write_text("Ankara cuma", encoding="utf8")
        self.ask("ekle", self.file)
        self.assertNotIn("hits", self.ask("ara", "igdir"))
        self.assertIn("#1", self.ask("liste")["message"])
        self.ask("sil", "1")
        self.assertTrue(self.file.exists())
        self.assertNotIn("hits", self.ask("ara", "ankara"))

    def test_docx_and_chunk_boundary(self):
        path = self.file.with_suffix(".docx")
        with zipfile.ZipFile(path, "w") as z:
            z.writestr("word/document.xml", "<doc><p><t>" + "a" * 405 +
                       " DOKUZ12345" + "</t></p></doc>")
        self.ask("ekle", path)
        hit = self.ask("sor", 'DOKUZ12345 "*;')["hits"][0]
        self.assertIn("DOKUZ12345", hit["text"])
        self.assertIn("docx", hit["source"])
        self.assertNotIn("hits", self.ask("ara", "DOKUZ12346"))

    def test_docx_keeps_tabs_and_breaks(self):
        from documents import chunks, pages
        word = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
        mc = 'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"'
        body = ('<{0}p><{0}pPr><{0}tabs><{0}tab/></{0}tabs></{0}pPr>'
                '<{0}r><{0}t>Fiyat</{0}t><{0}tab/><{0}t>100 TL</{0}t><{0}br/><{0}t>KDV</{0}t>'
                '<{0}cr/><{0}t>dahil</{0}t></{0}r></{0}p><{0}p><{0}r><{0}t>Son</{0}t></{0}r></{0}p>')
        box = ("<w:p><w:r><w:t>Dış</w:t><mc:AlternateContent>"
               "<mc:Choice><w:p><w:r><w:t>Kutu</w:t></w:r></w:p></mc:Choice>"
               "<mc:Fallback><w:p><w:r><w:t>Kutu</w:t></w:r></w:p></mc:Fallback>"
               "</mc:AlternateContent></w:r></w:p>")
        for xml, expected in [
            (f"<w:document {word}>{body.format('w:')}</w:document>", "Fiyat\t100 TL\nKDV\ndahil\nSon"),
            (f"<document>{body.format('')}</document>", "Fiyat\t100 TL\nKDV\ndahil\nSon"),
            (f"<w:document {word} {mc}>{box}</w:document>", "Dış\nKutu"),
        ]:
            path = self.file.with_suffix(".docx")
            with zipfile.ZipFile(path, "w") as z:
                z.writestr("word/document.xml", xml)
            self.assertEqual(list(pages(path)), [expected])
        with zipfile.ZipFile(path, "w") as z:
            z.writestr("word/document.xml", f"<w:document {word}>{body.format('w:')}</w:document>")
        self.assertIn("Fiyat 100 TL\nKDV", list(chunks(path))[0][1])

    def test_text_encodings(self):
        from documents import chunks
        text = "Ürün;Fiyat\r\nIğdır şalgamı;İki yüz ₺".replace("₺", "TL")
        for encoding in ("utf8", "utf-8-sig", "utf-16", "utf-16-le", "utf-16-be", "cp1254"):
            with self.subTest(encoding):
                (_, body), = chunks(Path("liste.csv"), text.encode(encoding))
                self.assertIn("Iğdır şalgamı;İki yüz TL", body)
        utf16 = b"\xfe\xff" + text.encode("utf-16-be")
        self.assertIn("Iğdır", list(chunks(Path("liste.csv"), utf16))[0][1])

    def test_binary_text_is_rejected(self):
        from documents import chunks
        damaged = ("çğışöü " * 20).encode() + b"\xfe"
        for data in (bytes(range(256)), b"MZ\x90\0\x03\0\0\0", b"abc\0def", b"\x89PNG\r\n\x1a\n\x07",
                     b"\xe7\x81 metin", b"\x01\0\x02\0\x03\0\x04\0", damaged):
            with self.subTest(data[:12]), self.assertRaises(ValueError):
                list(chunks(Path("veri.txt"), data))

    def test_no_match_and_limit(self):
        self.file.write_text("bursa " * 1000, encoding="utf8")
        self.ask("ekle", self.file)
        self.assertEqual(len(self.ask("ara", "bursa")["hits"]), 2)
        for word in ["???", "ne zaman", "izmir"]:
            self.assertNotIn("hits", self.ask("sor", word))

    def test_resume_migrate_and_refresh(self):
        import sqlite3
        from contextlib import closing
        from documents import extend_documents

        class FakeVector:
            def astype(self, dtype):
                return self

            def tobytes(self):
                return b"vector"

        class Encoder:
            def encode(self, texts):
                return [FakeVector() for _ in texts]

        self.file.write_text("örnek belge satırı " * 600, encoding="utf8")
        self.ask("ekle", self.file)
        with closing(sqlite3.connect(self.home / "documents.sqlite3")) as db:
            db.executescript("DROP TABLE vectors_v1; PRAGMA user_version=0;")
            self.assertTrue(extend_documents(self.home, Encoder()))
            count = "SELECT count(embedding) FROM vectors_v1"
            self.assertEqual(db.execute(count).fetchone()[0], 8)
            for _ in range(10):
                if not extend_documents(self.home, Encoder()):
                    break
            self.assertEqual(db.execute(count).fetchone(),
                             db.execute("SELECT count(*) FROM parts").fetchone())
            self.file.write_text("yeni kayıt", encoding="utf8")
            self.ask("ekle", self.file)
            self.assertEqual(db.execute(count).fetchone()[0], 0)
            self.assertFalse(extend_documents(self.home, Encoder()))
            self.assertEqual(db.execute(count).fetchone()[0], 1)
            self.ask("sil", "1")
            self.assertEqual(db.execute("SELECT count(*) FROM vectors_v1").fetchone()[0], 0)
