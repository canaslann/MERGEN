"""Direct answers for rates, weather and versions, without the network."""
import json
import sys
import time
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).parents[1]))
import web_search as web

RATES = '<Tarih_Date Tarih="22.12.2026">' + "".join(
    f'<Currency CurrencyCode="{c}"><Unit>{u}</Unit><ForexBuying>{b}</ForexBuying><ForexSelling>{s}</ForexSelling></Currency>'
    for c, u, b, s in (("USD", 1, 51.3744, 51.4670), ("EUR", 1, 54.9634, 55.0624), ("GBP", 1, 65.5, 65.85))) + "</Tarih_Date>"
PLACES = {"malatya": ("Malatya", "TR"), "london": ("London", "GB")}


def read(url, **params):
    if "tcmb" in url:
        return RATES
    if "frankfurter" in url:
        return json.dumps(dict(date="2026-12-23", rates=dict(USD=0.0194311, EUR=0.0181818, GBP=0.0152)))
    if "geocoding" in url:
        found = PLACES.get(web.web_fold(params["name"]))
        return json.dumps({"results": [dict(name=found[0], country_code=found[1], country="UK", population=1, latitude=1, longitude=1)]} if found else {})
    if "open-meteo" in url:
        return json.dumps(dict(current=dict(temperature_2m=4.2, apparent_temperature=1.4, weather_code=3, wind_speed_10m=9.1),
                               daily=dict(time=[f"2026-12-{23 + i}" for i in range(7)], weather_code=[71] * 7, temperature_2m_max=[3] * 7,
                                          temperature_2m_min=[-3] * 7, precipitation_probability_max=[40] * 7)))
    if "/python." in url:
        return json.dumps([dict(releaseDate="2025-10-07", latest="3.14.11", lts=False), dict(releaseDate="2026-10-09", latest="3.15.3", lts=False),
                           dict(releaseDate="2099-10-09", latest="3.99.0", lts=False)])
    raise urllib.error.HTTPError(url, 404, "", {}, None)


@mock.patch.object(web, "web_read", read)
class Sources(unittest.TestCase):
    def test_rates(self):
        self.assertIn("alış 51,37 TL, satış 51,47 TL", web.web_rate("Dolar kaç TL?", "tr")["direct"])
        self.assertIn("100 dolar yaklaşık 5.146,70 TL", web.web_rate("100 dolar kaç TL?", "tr")["direct"])
        self.assertIn("1.500 TL yaklaşık 27,24 avro", web.web_rate("1.500 TL kaç euro eder", "tr")["direct"])
        for other in ("iPhone 17 kaç dolar?", "Dolar neden yükseliyor?", "dolar"):
            self.assertIsNone(web.web_rate(other, "tr"), other)

    def test_backup_when_the_central_bank_is_slow(self):
        def slow(url, **params):
            if "tcmb" in url:
                time.sleep(.5)
            return read(url, **params)
        with mock.patch.object(web, "web_read", slow):
            day, table = web.web_first(web.web_tcmb, web.web_ecb, patience=.05)
            self.assertEqual(str(day), "2026-12-23")
            self.assertAlmostEqual(table["USD"][0], 51.46, 1)
            # With no backup, the late answer still counts.
            day, _ = web.web_first(web.web_tcmb, lambda: 1 / 0, patience=.05)
            self.assertEqual(str(day), "2026-12-22")
        with mock.patch.object(web, "web_tcmb", side_effect=OSError):
            reply = web.web_rate("100 dolar kaç TL?", "tr")["direct"]
        self.assertIn("100 dolar yaklaşık 5.146", reply)
        self.assertIn("Avrupa Merkez Bankası'nın 23.12.2026", reply)

    def test_nothing_is_guessed_offline(self):
        with mock.patch.object(web, "web_read", side_effect=OSError):
            replies = web.web_rate("Dolar kaç TL?", "tr"), web.web_weather("Ankara hava nasıl", "tr")
        for reply in replies:
            self.assertEqual(reply["items"], [])
            self.assertIn("ulaşamadım", reply["direct"])

    def test_weather(self):
        self.assertIn("Şu an 4°C, kapalı", web.web_weather("Malatya'da hava nasıl?", "tr")["direct"])
        self.assertNotIn("Şu an", web.web_weather("Malatyada yarın hava nasıl olacak", "tr")["direct"])
        self.assertTrue(web.web_weather("What's the weather in London?", "en")["direct"].startswith("London, UK"))
        self.assertIn("Hangi şehrin", web.web_weather("Hava nasıl?", "tr")["direct"])
        for other in ("Hava yastığı nasıl çalışır?", "Hava kirliliği nedir?", "Kar nedir?"):
            self.assertIsNone(web.web_weather(other, "tr"), other)

    def test_versions(self):
        self.assertIn("3.15.3", web.web_version("Python'un en son sürümü hangisi?", "tr")["direct"])
        self.assertIsNone(web.web_version("Whatsapp son sürüm", "tr"))


if __name__ == "__main__":
    unittest.main()
