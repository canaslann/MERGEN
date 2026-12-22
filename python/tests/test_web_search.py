from pathlib import Path
import datetime
import socket
from email.utils import format_datetime
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import web_search as web


class SearchTests(unittest.TestCase):
    def setUp(self):
        fallback = patch.object(web, "web_download", side_effect=TimeoutError)
        fallback.start()
        self.addCleanup(fallback.stop)

    @patch.object(web, "web_read", side_effect=TimeoutError)
    def test_no_connection(self, read):
        self.assertEqual(web.web_search("Fotosentez nedir?")["items"], [])
        self.assertEqual(read.call_count, 3)

    def test_filters_and_deduplicates(self):
        rows = [("Mars", url, "Mars rover", "") for url in
                [None, "http://example.org", "https://user@example.org",
                 "https://example.org:9000", "https://localhost", "https://example.org"]]
        rows += [("Mars facts", "https://example.org/facts", "Mars rocks", ""),
                 ("Travel", "https://other.org", "Flights", "")]
        self.assertEqual([r["url"] for r in web.web_rank(rows, "Mars")], ["https://example.org"])

    @patch.object(web, "web_read")
    def test_one_provider_survives(self, read):
        def respond(endpoint, **params):
            if "duckduckgo" in endpoint:
                return """<a href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org" class='result-link'>Fotosentez</a>
                <td class='result-snippet'>Işık &amp; <b>enerji</b></td>"""
            raise TimeoutError
        read.side_effect = respond
        result = web.web_search("Fotosentez nedir?")
        self.assertEqual(result["query"], "Fotosentez")
        self.assertEqual(result["items"][0]["text"], "Işık & enerji")
        self.assertEqual(result["items"][0]["url"], "https://example.org")
        self.assertTrue(any(c.kwargs.get("kl") == "tr-tr" for c in read.call_args_list))

    @patch.object(web, "web_read")
    def test_news(self, read):
        now = web.web_now()
        read.return_value = f"""<rss><channel><item><title>Mars news</title>
        <description>Mars rover</description><link>https://example.org</link>
        <pubDate>{format_datetime(now)}</pubDate></item></channel></rss>"""
        result = web.web_search("Mars news today")
        self.assertEqual(result["items"][0]["date"], now.date().isoformat())
        read.assert_any_call("https://news.google.com/rss/search", q="Mars when:1d",
                             hl="en", gl="US", ceid="US:en")

        read.return_value = read.return_value.replace(format_datetime(now),
                                                     format_datetime(now - datetime.timedelta(days=2)))
        self.assertFalse(web.web_search("Mars news today")["items"])

    @patch.object(web.socket, "getaddrinfo")
    def test_block_local_targets(self, resolve):
        for ip in ("127.0.0.1", "192.168.0.1", "169.254.169.254", "::1", "fe80::1",
                   "fc00::1", "224.0.0.1", "::ffff:127.0.0.1"):
            resolve.return_value = [(socket.AF_INET, 1, 0, "", (ip, 443))]
            with self.assertRaises(ValueError):
                web.web_address("example.org")

    @patch.object(web, "web_download")
    def test_reads_relevant_body_only(self, download):
        download.return_value = ("https://example.org/biology", """
            <meta property="article:published_time" content="2026-02-01">
            <nav>Photosynthesis menu</nav><script>Photosynthesis alert()</script>
            <p>Photosynthesis converts light energy into chemical energy in green plants.</p>
            <footer>Photosynthesis footer</footer>""", "text/html")
        source = web.web_passage({"url":"https://example.org","title":"Photosynthesis","date":""},
                                 "photosynthesis")
        self.assertEqual(source["date"], "2026-02-01")
        self.assertEqual(source["text"], "Photosynthesis converts light energy into chemical energy in green plants.")
        self.assertTrue(source["page"])
        self.assertIsNone(web.web_passage(source, "volcano"))

    def test_timeout_keeps_completed_results(self):
        self.assertEqual(web.web_parallel([(str, 42), (web.time.sleep, 1)], 0.2), ["42", None])

    @patch.object(web,"web_read")
    def test_earthquakes(self,read):
        now=datetime.datetime(2026,12,21,18,tzinfo=web.TRT)
        def row(day,loc,mag):
            return "<tr>"+"".join("<td>"+v+"</td>" for v in [day+" 17:43:10","38","43","7.0","ML",mag,loc])+"</tr>"
        read.return_value=row("2026-12-21","Muradiye (Van)","1.3")+row("2026-12-21","Maden (Elazığ)","4.1")+row("2023-12-21","Muradiye (Van)","5.9")
        with patch.object(web,"web_now",return_value=now):
            for q in ["vanda deprem olmus bugun bir sey olmus mu arastir","Van’da bugün deprem oldu mu?", "Van deprem son dakika"]:
                result=web.web_search(q)
                self.assertIn("Muradiye",result["direct"])
                self.assertIn("1.3",result["direct"])
                self.assertNotIn("4.1",result["direct"])
                self.assertNotIn("5.9",result["direct"])
                self.assertTrue(result["fresh"])
            self.assertIn("kapsamayabilir", web.web_search("Dün Van deprem")["direct"])
            read.side_effect=TimeoutError
            self.assertIn("doğrulayamıyorum",web.web_search("Van deprem bugün")["direct"])
            read.assert_called_with(web.AFAD)

    @patch.object(web, "web_read")
    def test_generic_headlines(self, read):
        now = web.web_now()
        items = "".join(f"""<item><title>{t}</title><description>{t} ayrıntı</description>
            <link>https://news.google.com/{i}</link><pubDate>{format_datetime(now)}</pubDate></item>"""
            for i, t in enumerate(["Meclis toplandı", "Yeni tren hattı açıldı"]))
        read.return_value = f"<rss><channel>{items}</channel></rss>"
        for q in ["bugünkü haberler", "bugünün haberleri neler", "son dakika haberleri",
                  "Bugün gündemde ne var?", "bana son haberleri ver", "give me the news", "latest news"]:
            with self.subTest(q):
                result = web.web_search(q)
                self.assertEqual(len(result["items"]), 2)
                self.assertTrue(result["fresh"])
        self.assertTrue(any(c.args == ("https://news.google.com/rss",) for c in read.call_args_list))

    @patch.object(web, "web_read", side_effect=TimeoutError)
    def test_question_language(self, _):
        for q in ["What is photosynthesis?", "Who is Alan Turing", "history of Istanbul"]:
            self.assertEqual(web.web_search(q + " news")["lang"], "en", q)
        for q in ["Fotosentez nedir", "IŞIK hızı", "Ankara haberleri"]:
            self.assertEqual(web.web_search(q + " haber")["lang"], "tr", q)

    @patch.object(web, "web_read")
    def test_weather_needs_no_date(self, read):
        read.return_value = """<a href="https://example.org" class='result-link'>Ankara hava durumu</a>
        <td class='result-snippet'>Ankara için 5 günlük hava tahmini</td>"""
        result = web.web_search("Ankara bugün hava nasıl")
        self.assertEqual(len(result["items"]), 1)
        self.assertTrue(result["fresh"])

    def test_ascii_turkish_matches(self):
        rows = [("Beşiktaş kazandı", "https://example.org", "Beşiktaş maçı", ""),
                ("Isparta gülü", "https://example.com", "ISPARTA festivali", "")]
        self.assertEqual(web.web_rank(rows, "besiktas haberleri")[0]["url"], "https://example.org")
        self.assertEqual(web.web_rank(rows, "ısparta haberleri")[0]["url"], "https://example.com")

    @patch.object(web,"web_read")
    def test_no_stale_or_undated_news(self,read):
        read.return_value="""<a href="https://example.org" class='result-link'>Ankara 2023</a>
        <td class='result-snippet'>Ankara haberleri</td>"""
        for q in ["Ankara bugün","Ankara bugun", "Ankara yesterday","Ankara güncel"]:
            self.assertEqual(web.web_search(q)["items"],[])
