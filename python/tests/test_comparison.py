import os
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'python'))
from compare_documents import compare_documents
from desktop_media import unpack
from documents import chunks


def compare(*texts, prompt="Compare", semantic=False):
    files = [dict(name=str(i)+".pdf", parts=[[i+1, body]]) for i,body in enumerate(texts)]
    root = ROOT / (".tools/recall" if semantic else "missing-model")
    return compare_documents(dict(files=files, prompt=prompt), unpack,
                             lambda *args: None, lambda *args: None, root)


class Compare(unittest.TestCase):
    def test_cross_language_fields(self):
        result = compare("Bütçe: 10 EUR\nTeslim tarihi: 15 Mayıs\nGaranti: 3 yıl",
                         "Budget: 12 EUR\nDelivery date: 15 Mayıs\nTraining: Yes")
        rows = {r["title"][1]: r for r in result["comparison"]["rows"]}
        self.assertEqual(rows["Budget"]["kind"],"different")
        self.assertEqual(rows["Delivery date"]["kind"],"same")
        self.assertEqual(rows["Warranty"]["kind"],"single")
        self.assertIsNone(rows["Training"]["cells"][0])
        self.assertEqual(rows["Budget"]["cells"][1]["page"],2)
        self.assertIn("10 EUR", result["sources"][0]["text"])

    def test_four_files_and_focus(self):
        result = compare(*[f"Price: {i} TL. Warranty: 6 months. Extra {i}" for i in range(4)],
                         prompt="Garanti koşullarını karşılaştır.")
        self.assertEqual(len(result["sources"]),4)
        first = result["comparison"]["rows"][0]
        self.assertEqual(first["title"][1],"Warranty")
        self.assertEqual([c["value"] for c in first["cells"]],["6 months"]*4)

    def test_ambiguous_and_unmatched(self):
        result = compare("Budget: 10. Budget: 20.", "Budget: 10.", "No other data")
        row = result["comparison"]["rows"][0]
        self.assertEqual(row["kind"],"related")
        self.assertTrue(row["cells"][0]["multiple"])
        self.assertIsNone(row["cells"][2])

    def test_same_value_written_differently(self):
        def kind(a, b):
            return compare("Fiyat: "+a, "Fiyat: "+b)["comparison"]["rows"][0]["kind"]
        for a,b in [("100 TL","100  TL"),("100 TL","100\u00a0tl"),("100 TL","100TL"),("2 yıl.","2 yıl,"),
                    ("YILLIK İZİN","yıllık izin"),("5–10 gün","5-10 gün"),("%20","% 20.")]:
            self.assertEqual(kind(a,b),"same",(a,b))
        for a,b in [("100 TL","1000 TL"),("100 TL","100 EUR"),("1 5","15"),("1.5","15"),("10²","102"),("-5","5"),("var","yok")]:
            self.assertEqual(kind(a,b),"different",(a,b))

    def test_summary_joins_equal_values(self):
        result = compare("Budget: 10 EUR", "Budget: 10  eur",
                         prompt="Compare these documents. Briefly explain similarities and differences with sources.")
        self.assertIn("10 EUR [1][2]",result["summary"])

    def test_position_in_the_file_changes_nothing(self):
        body = "\n".join(f"{name}: {i} numaralı kayıt için geçerli olan ve taraflarca onaylanan uzun değer {i*7} TL"
                         for i,name in enumerate(["Alfa","Beta","Gama","Delta","Kapı","Pencere","Masa","Sandalye","Lamba","Halı"]))
        for shift in [1,37,90,205,333]:
            files = []
            for text in [body, "x"*shift+"\n"+body]:
                parts = [list(p) for p in chunks(Path("a.txt"),text.encode())]
                self.assertGreater(len(parts),2)
                files.append(dict(name="a.txt",parts=parts))
            rows = compare_documents(dict(files=files,prompt="Karşılaştır"),unpack,lambda *a:None,lambda *a:None,
                                     ROOT/"missing-model")["comparison"]["rows"]
            shared = [r for r in rows if r["title"]]
            self.assertEqual([r["kind"] for r in shared],["same"]*10,shift)
            for row in shared:
                for cell,file in zip(row["cells"],files):
                    self.assertNotIn("multiple",cell)
                    self.assertIn(cell["text"],cell["context"])
                    self.assertIn(cell["text"][:40],file["parts"][cell["part"]-1][1])

    def test_limits(self):
        for n in [0,1,5]:
            with self.assertRaises(ValueError):
                compare(*(["Sample"]*n))

    def test_standard_summary(self):
        result = compare("Budget: 10 EUR\nTraining: Included", "Budget: 20 EUR",
                         prompt="Compare these documents. Briefly explain similarities and differences with sources.")
        self.assertIn("Included [1]",result["summary"])
        self.assertIn("20 EUR [2]",result["summary"])
        self.assertNotIn("Included [2]",result["summary"])

    @unittest.skipUnless(os.getenv('MERGEN_TEST_SEMANTIC'),"requires installed MiniLM")
    def test_paraphrase(self):
        data = compare("Employees can work from home.", "Çalışanlar evden çalışabilir.", semantic=True)
        self.assertTrue(data["comparison"]["semantic"])
        self.assertEqual(data["comparison"]["rows"][0]["kind"],"related")
