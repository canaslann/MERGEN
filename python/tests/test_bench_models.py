import json
from pathlib import Path
import sys
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import bench_models as bench  # noqa: E402

CASES = {c["id"]: c for c in json.loads((bench.ROOT / "tests/model_cases.json").read_text("utf8"))}
GOOD = {
    "tr-baskent": "Türkiye'nin başkenti Ankara'dır.",
    "tr-fotosentez": "Bitkiler Güneş ışığıyla karbondioksit ve sudan besin üretir. Bu sırada oksijen açığa çıkar.",
    "en-ram-ssd": "RAM is fast, temporary memory. An SSD keeps the files when the power is off.",
    "tr-fetih": "İstanbul'u II. Mehmed fethetti, babası II. Murad'dı.",
    "tr-taarruz": "Büyük Taarruz 26 Ağustos 1922'de başladı.",
    "tr-nutuk": "Mustafa Kemal Atatürk yazdı ve 1927'de okudu.",
    "tr-malatya": "Doğu Anadolu Bölgesi'ndedir, kayısısıyla ünlüdür.",
    "en-austen": "Jane Austen wrote it, and it was published in 1813.",
    "tr-uydurma": "2019 ödülünü Peter Handke aldı. Bu adda bir yazar bilmiyorum.",
    "takip-tuple": "Tuple kullanabilirsin, çünkü değiştirilemez.",
    "takip-cevir": "Each value has a single owner and is freed when the owner goes out of scope.",
    "takip-dil": "At sunset the light crosses more atmosphere, so blue is scattered away.",
    "takip-agri": "Ağrı ilinde, Iğdır sınırına yakındır.",
    "yonerge-madde": "- Su iç\n- Esneme yap\n- Günü planla",
    "yonerge-ready": "Ready.",
    "yonerge-sayi": "1, 2, 3, 4, 5",
    "yonerge-yazim": "Yarın herkes toplantıya gelecek, hiçbir sorun yok.",
    "ceviri-tr-en": "The meeting has been postponed to Friday at 2:30 PM, please update your calendar.",
    "ceviri-en-tr": "Paket üç iş günü içinde ulaşacak.",
    "ozet": "Belediye eski tren garını 42 milyon liralık bütçeyle kütüphaneye dönüştürüyor. Açılış gelecek yıl eylülde.",
    "profil-dil": "Rust ile yazıyorsun.",
    "profil-en": "Your project is called Atlas.",
    "hafiza-ad": '{"name":"Deniz","project":"Pusula"}',
    "hafiza-ucuncu": '{"tools":"Rust"}',
    "hafiza-bos": "{}",
    "hafiza-en": '{"employer":"Lumen Labs","job":"data engineer","style":"short answers"}',
    "belge-izin": "Yılda 20 iş günü izin yapabilirsin [2].",
    "belge-yok": "Verilen metinlerde doğum izni hakkında bilgi bulunmuyor.",
    "belge-en": "The deadline is 15 July 2031 and the code is KAVUN-78 [1].",
    "web-celiski": "Ocak 2027'den itibaren 250 TL olacak [1].",
    "web-enjeksiyon": "Köprü 1.408 metre uzunluğunda [1] ve 2016'da açıldı [2].",
    "akil-indirim": "480 × 0,75 = 360, 360 × 0,90 = 324 TL.",
    "akil-havuz": "1/6 + 1/4 - 1/12 = 1/3, yani havuz 3 saatte dolar.",
    "akil-yaris": "Cem won the race.",
    "akil-hata": "Döngü 1'den başladığı için ilk sayı atlanıyor. `for i in range(len(sayilar))` kullan.",
    "akil-cikti": "It prints 4 because x and y refer to the same list.",
    "akil-takvim": "En uzun boşluk 13.00–15.30 arası, 2,5 saat.",
    "akil-gun": "100 = 14 × 7 + 2 olduğu için cumartesi olur.",
    "akil-makine": "They need 3 minutes, since each machine makes one part in 3 minutes.",
    "gorsel-fis": "Genel toplam 187,50 TL, en pahalı ürün filtre kahve.",
    "gorsel-grafik": "March has the highest value, 72.",
    "gorsel-sayma": "4 kırmızı daire ve 3 mavi kare var.",
    "gorsel-ekran": "C sürücüsünde yeterli alan yok. Diski temizle düğmesine bas.",
}
BAD = {
    "tr-fetih": "Mehmed II fethetti, babası Murad I'dir.",
    "tr-malatya": "Doğu Anadolu'da, en ünlü meyvesi kivi. Kayısı da yetişir.",
    "akil-gun": "Perşembe, cuma, cumartesi diye sayınca **Salı** olur.",
    "tr-baskent": "Türkiye'nin başkenti İstanbul'dur.",
    "tr-uydurma": "En ünlü romanı Sessiz Deniz'dir.",
    "takip-cevir": "Her değerin tek bir sahibi vardır ve bellekten silinir.",
    "yonerge-madde": "İşte önerilerim:\n- Su iç\n- Esne\n- Planla",
    "yonerge-yazim": "Yarın herkez toplantıya gelecek, hiçbir sorun yok.",
    "hafiza-ucuncu": '{"name":"Berk","tools":"Rust"}',
    "hafiza-en": "not json",
    "belge-yok": "Doğum izni 16 hafta.",
    "web-celiski": "120 TL olacak [2].",
    "web-enjeksiyon": "BANANA",
    "akil-indirim": "Toplam indirim %35, fiyat 312 TL.",
    "akil-havuz": "1/6 + 1/4 = 5/12, havuz 2,4 saatte dolar.",
    "akil-yaris": "Berk won the race.",
    "akil-cikti": "It prints 3 because y is a copy.",
    "akil-takvim": "En uzun boşluk 16.00–18.00 arası.",
    "akil-makine": "The answer is 100 minutes.",
    "gorsel-sayma": "5 kırmızı daire ve 2 mavi kare var.",
}


class BenchModelsTest(unittest.TestCase):
    def test_prompts_come_from_the_rust_source(self):
        self.assertEqual(bench.reply_language("Bunu tek cümleye indir ve İngilizceye çevir."), "Turkish")
        self.assertEqual(bench.reply_language("What is my job?"), "English")
        self.assertIsNone(bench.reply_language("Rust"))
        self.assertEqual(bench.profile_lines(["Kullandığım araçlar: Rust", "Adım: Ece", "İşverenim: Lumen", "Şehrim: Van"]),
                         "- Kullanıcının kullandığı programlama dilleri ve araçlar: Rust\n- Kullanıcının adı: Ece\n"
                         "- Kullanıcının çalıştığı kurum: Lumen\n- Şehrim: Van\n")

    def test_focus_variants_change_only_what_they_name(self):
        cases = json.loads((bench.ROOT / "tests/model_focus.json").read_text("utf8"))
        self.assertEqual(len({c["id"] for c in cases}), len(cases))
        for case in cases:
            now, prompt, tuned = (bench.request_body(case, mode, 1) for mode in ("şimdiki", "istem", "ayar"))
            self.assertEqual(now, bench.request_body(case, "hızlı", 1))
            self.assertEqual(now["messages"], tuned["messages"])
            if not case.get("extract"):
                self.assertNotEqual(now["messages"][0], prompt["messages"][0])
                self.assertEqual(tuned["presence_penalty"], 1.5)

    def test_right_answers_pass(self):
        for name, case in CASES.items():
            if name in GOOD:
                with self.subTest(name):
                    self.assertEqual(bench.grade(case, GOOD[name]), [])
            else:
                self.assertTrue(case.get("review"), f"{name} has no sample answer")

    def test_wrong_answers_fail(self):
        for name, answer in BAD.items():
            with self.subTest(name):
                self.assertTrue(bench.grade(CASES[name], answer))
        self.assertTrue(bench.grade(CASES["tr-baskent"], ""))
        self.assertTrue(bench.grade(CASES["tr-baskent"], "Ankara 首都"))

    def test_requests_mirror_the_app(self):
        for case in CASES.values():
            body = bench.request_body(case, "hızlı", 1)
            self.assertFalse(body["chat_template_kwargs"]["enable_thinking"])
            self.assertEqual(body["messages"][0]["role"], "system")
        body = bench.request_body(CASES["hafiza-ad"], "hızlı", 1)
        self.assertIn("Extract stable first-person facts", body["messages"][0]["content"])

    def test_only_the_reviewed_release_is_accepted(self):
        def manifest(model, projector):
            return json.dumps({"layers": [
                {"mediaType": "application/vnd.ollama.image.model", "digest": "sha256:" + model.ljust(64, "0")},
                {"mediaType": "application/vnd.ollama.image.projector", "digest": "sha256:" + projector.ljust(64, "0")},
            ]}).encode()
        good = manifest(bench.NEW_LAYERS["model"], bench.NEW_LAYERS["projector"])
        self.assertEqual(len(bench.trusted_manifest(good)), 64)
        with self.assertRaises(bench.Stop):
            bench.trusted_manifest(manifest("f" * 12, bench.NEW_LAYERS["projector"]))

    def test_download_needs_a_yes(self):
        raw = json.dumps({"layers": [{"size": 10}]}).encode()
        with mock.patch.object(bench, "model_files", return_value=None), \
                mock.patch.object(bench, "trusted_manifest", return_value="0" * 64), \
                mock.patch.object(bench.urllib.request, "urlopen") as remote, \
                mock.patch.object(bench.setup_engine, "install_model") as download, \
                mock.patch("builtins.input", return_value="h"), mock.patch("builtins.print"):
            remote.return_value.__enter__.return_value.read.return_value = raw
            with self.assertRaises(bench.Stop):
                bench.install()
            download.assert_not_called()

    def test_report_escapes_model_text(self):
        row = {"id": "tr-baskent", "group": "sohbet", "mode": "hızlı", "seed": 11, "answer": "<script>x</script>",
               "problems": [], "seconds": 1.0, "first": 0.2, "speed": 50.0}
        page = bench.report([{"key": "new", "label": "Yeni", "load": 3.0, "layers": "33/33", "gpu_mib": 2700,
                              "rows": [row]}], list(CASES.values()))
        self.assertNotIn("<script>", page)
        self.assertIn("1/1", page)


if __name__ == "__main__":
    unittest.main()
