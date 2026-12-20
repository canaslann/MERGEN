import base64
from io import BytesIO
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
import desktop_media as dm


class IndexTests(unittest.TestCase):
    def test_saved_index_and_corruption_fallback(self):
        doc = {"parts": [[1, "İzmir"], [2, "Bursa"]]}
        index = json.loads(json.dumps(dm.build_index(doc, ROOT / "absent")))
        with patch.object(dm, "populate_fts", side_effect=AssertionError):
            self.assertEqual(dm.lexical_ranks([], {"izmir"}, index), {0: 0})
        index["fts"] = "bad"
        self.assertEqual(dm.lexical_ranks(["izmir","bursa"], {"bursa"}, index), {1: 0})

    @unittest.skipUnless(os.getenv("MERGEN_TEST_SEMANTIC"), "Local model test")
    def test_vectors_reused(self):
        root = ROOT / ".tools/recall"
        parts = [[1, "şehir"], [2, "yıllık izin süresi"]]
        index = dm.build_index({"parts":parts}, root)
        self.assertIn("minilm", index)
        encoder = dm.Encoder(root)
        with patch.object(encoder, "encode", wraps=encoder.encode) as encode:
            self.assertTrue(dm.semantic_ranks(encoder, "yıllık izin süresi", parts, {}, index))
            encode.assert_called_once_with(["yıllık izin süresi"])


@unittest.skipUnless(sys.platform == "win32" and os.getenv("MERGEN_TEST_OCR"), "Windows OCR test")
class VisualTests(unittest.TestCase):
    def test_chart(self):
        from PIL import Image, ImageDraw,ImageFont
        from io import BytesIO
        im=Image.new('RGB',(1200,700),'white')
        draw=ImageDraw.Draw(im)
        font=ImageFont.truetype('arial.ttf',38)
        for x,name,value in [(200,'ALPHA',30),(600,'BETA',85),(1000,'GAMMA',55)]:
            y=600-value*6
            draw.rectangle((x-95,y,x+95,600),fill='#2387dc')
            draw.text((x,650),name,font=font,anchor='mm',fill='black')
            draw.text((x,y-38),str(value),font=font,anchor='mm',fill='black')
        buf=BytesIO()
        im.save(buf,'PNG')
        doc = dm.read_attachment(dict(name="plot.png",key="a",data=base64.b64encode(buf.getvalue())))
        self.assertTrue(doc["chart"])
        self.assertIn("BETA (85) > GAMMA (55) > ALPHA (30)", doc["parts"][0][1])

    def test_scans(self):
        from PIL import Image, ImageDraw, ImageFont
        im = Image.new("RGB", (1100,450), "white")
        ImageDraw.Draw(im).text((50,60),"Toplantı yeri İzmir. Proje KAVUN-78",
                                font=ImageFont.truetype("arial.ttf",50),fill="black")
        buf = BytesIO()
        blank = Image.new("RGB", im.size, "white")
        blank.save(buf,"PDF",save_all=True,append_images=[im])
        doc = dm.media(dict(op="extract", name="scan.pdf",key="b",
                            data=base64.b64encode(buf.getvalue())), ROOT / ".tools")
        self.assertEqual(doc["parts"][0][0], 2)
        self.assertIn("İzmir", doc["parts"][0][1])
        self.assertEqual(doc["ocr"], 1)
