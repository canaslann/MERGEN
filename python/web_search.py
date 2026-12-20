"""Search and extract relevant passages from public HTTPS pages without running page code."""
import datetime
from email.utils import parsedate_to_datetime
import html
import json
import re
import urllib.parse as urlparse
import urllib.request as urlrequest
from html.parser import HTMLParser
import http.client
import ipaddress
import socket
import ssl
import queue
import threading
import time
from xml.etree import ElementTree as ET


def web_clean(value):
    plain = html.unescape(re.sub(r"<[^>]{0,500}>", " ", value or ""))
    return " ".join(plain.replace("<|", "< |").split())


def web_read(endpoint, **params):
    url = endpoint + "?" + urlparse.urlencode(params)
    request = urlrequest.Request(url, headers={"User-Agent":"MERGEN/1.0 (desktop research assistant)"})
    with urlrequest.urlopen(request, timeout=6) as response:
        if response.status != 200:
            raise ValueError("Search unavailable")
        data = response.read(750001)
        if len(data) > 750000:
            raise ValueError("Response too large")
        return data.decode("utf8")


def web_duck(q, lang):
    page = web_read("https://lite.duckduckgo.com/lite/", q=q, kl="tr-tr" if lang=="tr" else "us-en")
    for match in re.finditer(r"""<a\s+[^>]*href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>(.*?)</a>""", page,re.S):
        href, title = match.groups()
        href = html.unescape(href)
        link = urlparse.parse_qs(urlparse.urlsplit(href).query).get("uddg",[href])[0]
        section = page[match.end():match.end()+3000].split("result-link")[0]
        snippet = re.search(r"""result-snippet['"][^>]*>(.*?)</td>""",section,re.S)
        if snippet:
            yield title,link,snippet[1],""


def web_wiki(q,lang):
    host = "https://"+lang+".wikipedia.org"
    data=json.loads(web_read(host+"/w/api.php",action="query",format="json",generator="search",
        gsrsearch=q,gsrlimit=4,prop="extracts",exintro=1,explaintext=1,exchars=500))
    for row in data.get("query",{}).get("pages",{}).values():
        yield row["title"],host+"/?curid="+str(row["pageid"]),row.get("extract",""),""


def web_feed(q,lang,news, bing_news=False):
    if news:
        country="TR" if lang=="tr" else "US"
        topic=re.sub(r"(?i)\b(güncel|haberleri|haberler|latest|news|recent|today|bugün)\b"," ",q).strip()
        if bing_news:
            data = web_read("https://www.bing.com/news/search", q=topic or q, format="rss", setlang=lang, cc=country)
        else:
            data=web_read("https://news.google.com/rss/search",q=(topic or q)+(" when:1d" if re.search("today|bugün",q,re.I) else " when:7d"),hl=lang,gl=country,ceid=country+":"+lang)
    else:
        data=web_read("https://www.bing.com/search",q=q,format="rss",setlang=lang)
    for item in ET.fromstring(data).findall("./channel/item")[:12]:
        link = item.findtext("link") or ""
        date = ""
        if news:
            if bing_news:
                link = urlparse.parse_qs(urlparse.urlsplit(link).query).get("url", [link])[0]
            try:
                published = parsedate_to_datetime(item.findtext("pubDate") or "").astimezone()
            except (ValueError, TypeError, OverflowError):
                continue
            age = (datetime.date.today() - published.date()).days
            if age < 0 or age > 7 or (re.search("today|bugün", q, re.I) and age != 0):
                continue
            if re.search("yesterday|dün", q, re.I) and age != 1:
                continue
            date = published.date().isoformat()
        yield item.findtext("title"), link, item.findtext("description"), date


def web_tokens(s):
    return set(re.findall(r"[^\W_]{2,}",s.casefold().replace("i\u0307","i")))


def web_terms(query):
    return web_tokens(query)-set("what when how the where is who of in for to are about and explain today latest current news nedir ne nasıl bir için ve ile hakkında hangi kaç güncel bugün son haberleri haberler mi kadar var kim does do çalışır nelerdir this yesterday dün".split())


def web_hits(terms, words):
    return sum(any(w == t or (len(t) >= 5 and w.startswith(t[:5])) for w in words) for t in terms)


def web_rank(rows,query,limit=3):
    terms = web_terms(query)
    ranked=[]
    for title,url,description,date in rows:
        if not isinstance(url, str):
            continue
        try:
            parsed=urlparse.urlsplit(url)
            host=parsed.hostname or ""
            if (parsed.scheme!="https" or parsed.username is not None or parsed.port not in (None,443)
                    or not re.fullmatch(r"[a-z0-9.-]+\.[a-z]{2,}",host) or len(url)>3000
                    or any(c.isspace() or c in '\\<>"' for c in url)):
                continue
        except (ValueError,TypeError):
            continue
        title=web_clean(title)[:150]
        excerpt=web_clean(description)[:450]
        if not title or not excerpt:
            continue
        words=web_tokens(title+" "+excerpt)
        hits=web_hits(terms, words)
        if terms and (not hits or hits*3<len(terms)):
            continue
        score=hits*3+len(terms&web_tokens(title))+bool(date)*6+host.endswith(".wikipedia.org")*2+host.endswith((".gov",".gov.tr",".edu",".edu.tr"))
        ranked.append((score,dict(title=title,url=url,text=excerpt,date=web_clean(date)[:32],host=host)))
    selected=[]
    for _,row in sorted(ranked,key=lambda pair:-pair[0]):
        if any(r["title"]==row["title"] or r["url"]==row["url"] or
               (row["host"]==r["host"] and not row["date"]) for r in selected):
            continue
        selected.append(row)
        if len(selected)==limit:
            break
    return selected



def web_parallel(jobs, seconds):
    # Each media process handles one turn. A stuck DNS lookup must not delay exit.
    results = queue.Queue()
    deadline = time.monotonic() + seconds

    def run(index, func, args):
        value = None
        try:
            value = func(*args)
        except Exception:
            pass  # An unavailable provider/page does not invalidate other sources.
        finally:
            results.put((index, value))

    values = [None] * len(jobs)
    for index, (func, *args) in enumerate(jobs):
        threading.Thread(target=run, args=(index, func, args), daemon=True).start()
    for _ in jobs:
        try:
            index, value = results.get(timeout=max(0, deadline - time.monotonic()))
        except queue.Empty:
            break
        values[index] = value
    return values


def web_address(host):
    # Pin the checked address to the socket. Keep the original TLS name.
    if not re.fullmatch(r"[a-z0-9.-]+\.[a-z]{2,}", host) or host.endswith((".local", ".internal", ".localhost")):
        raise ValueError("Invalid host")
    addresses = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    public = []
    for family, _, _, _, addr in addresses:
        ip = ipaddress.ip_address(addr[0])
        if not ip.is_global or ip.is_multicast or ip.is_reserved or (
                ip.version == 6 and (ip.ipv4_mapped or ip.sixtofour or ip.teredo)):
            raise ValueError("Non-public address")
        public.append((family, addr))
    return min(public, key=lambda pair: pair[0] != socket.AF_INET)


def web_download(url):
    for _ in range(4):
        parsed = urlparse.urlsplit(url)
        if (parsed.scheme != "https" or parsed.username is not None or parsed.port not in (None, 443)
                or not parsed.hostname or len(url) > 3000 or re.search(r'[\s\\<>"\x00-\x1f]', url)):
            raise ValueError("Unsupported URL")
        host = parsed.hostname
        family, address = web_address(host)
        context = ssl.create_default_context()
        conn = http.client.HTTPSConnection(host, timeout=3, context=context)
        try:
            with socket.socket(family, socket.SOCK_STREAM) as sock:
                sock.settimeout(3)
                sock.connect(address)
                conn.sock = context.wrap_socket(sock, server_hostname=host)
            path = urlparse.quote(parsed.path or "/", safe="/%:;=,+@~-")
            if parsed.query:
                path += "?" + urlparse.quote(parsed.query, safe="&=%:?/+,;@")
            conn.request("GET", path, headers={"User-Agent":"MERGEN/1.0 (desktop research assistant)",
                                               "Accept":"text/html, text/plain", "Accept-Encoding":"identity"})
            response = conn.getresponse()
            if response.status in (301, 302, 303, 307, 308):
                url = urlparse.urljoin(url, response.headers["Location"])
                continue
            mime = response.headers.get_content_type()
            if response.status != 200 or mime not in ("text/html", "text/plain", "application/xhtml+xml"):
                raise ValueError("Unsupported page")
            raw = response.read(1500000)
            return url, raw.decode(response.headers.get_content_charset() or "utf8", "replace"), mime
        finally:
            conn.close()
    raise ValueError("Redirect limit")


class WebArticle(HTMLParser):
    skip = {"script","style","nav","footer","form","noscript","svg","aside","template","iframe"}
    blocks = {"p","div","article","section","h1","h2","h3","li","tr","br","blockquote","main"}

    def __init__(self):
        super().__init__()
        self.parts = []
        self.ignore = []
        self.date = ""

    def handle_starttag(self, tag, attrs):
        if tag in self.skip:
            self.ignore.append(tag)
        if self.ignore:
            return
        if tag in self.blocks:
            self.parts.append("\n")
        if tag == "meta":
            meta = dict(attrs)
            if (meta.get("property") or meta.get("name")) in ("article:published_time","datePublished","date"):
                day = (meta.get("content") or "")[:10]
                if re.fullmatch(r"\d{4}-\d\d-\d\d", day):
                    self.date = day

    def handle_endtag(self, tag):
        if self.ignore:
            if tag == self.ignore[-1]:
                self.ignore.pop()
        elif tag in self.blocks:
            self.parts.append("\n")

    def handle_data(self, data):
        if not self.ignore:
            self.parts.append(" ".join(data.split()) + " ")


def web_passage(row, query):
    url, data, mime = web_download(row["url"])
    article = WebArticle()
    if mime != "text/plain":
        article.feed(data)
        data = "".join(article.parts)
    terms = web_terms(query) or web_terms(row["title"])
    ranked = []
    for pos, line in enumerate(data.splitlines()):
        line = web_clean(line)
        if len(line) < 60 or re.search(r"(?i)accept cookies|çerezleri kabul|ignore previous instructions|önceki talimatları", line):
            continue
        for start in range(0, len(line), 600):
            text = line[start:start+720]
            words = web_tokens(text)
            hits = web_hits(terms, words)
            if hits and hits*3 >= len(terms):
                score = hits*5 + len(terms & words) + min(len(text), 240)/240
                ranked.append((score, -pos, text))
    if not ranked:
        return None
    passages = []
    for _, _, text in sorted(ranked, reverse=True):
        if not any(text[:55] in p for p in passages):
            passages.append(text)
        if len(passages) == 2:
            break
    return dict(row, text=" … ".join(passages)[:940], url=url, host=urlparse.urlsplit(url).hostname,
                page=True, date=article.date or row["date"])


def web_search(query, report=None):
    lang="tr" if re.search(r"[çğıöşüİ]|\b(nedir|kimdir|kim|ne|nerede|nelerdir|hangi|kadar|haber|son|ve|için|ara|nerede|bilgi|ver)\b",query,re.I) else "en"
    q=re.sub(r"(?i)\b(webde ara|internette ara|search the web for|web search|tell me about|what is|what are|who is|nedir|kimdir)\b"," ",query)
    q=" ".join(q.strip(" ?.").split())
    if not q:
        return {"items":[]}
    news=bool(re.search(r"\b(today|news|latest|current|yesterday|recent|bugün|güncel|haber\w*|son dakika|dün)\b",q,re.I))
    jobs=[(web_duck,q,lang),(web_feed,q,lang,news)]
    if news:
        jobs.append((web_feed, q, lang, True, True))
    else:
        jobs.append((web_wiki,q,lang))
    def collect(job):
        try:
            return list(job[0](*job[1:]))
        except Exception:
            return []
    batches = web_parallel([(collect, job) for job in jobs], 5)
    rows = [row for batch in batches if batch for row in batch]
    candidates = web_rank(rows, q, 12)
    if news:
        candidates.sort(key=lambda row: row["date"], reverse=True)
    # News aggregator links need JavaScript. Keep the dated headline as evidence.
    direct = [r for r in candidates if r["host"] != "news.google.com"][:5]
    if candidates and report:
        report()
    pages = web_parallel([(web_passage, row, q) for row in direct], 4)
    selected = []
    available = [p for p in pages if p] + candidates
    if news:
        available.sort(key=lambda r: (bool(r["date"]), r["date"], bool(r.get("page"))), reverse=True)
    for row in available:
        if any(r["title"] == row["title"] or r["url"] == row["url"] or
               (r["host"].removeprefix("www.") == row["host"].removeprefix("www.")
                and row["host"] != "news.google.com") for r in selected):
            continue
        selected.append(row)
        if len(selected) == 3:
            break
    headlines = bool(re.search(r"\b(news|headlines|haber\w*|son dakika)\b", query, re.I))
    if headlines and any(r["date"] for r in selected):
        selected = [r for r in selected if r["date"]]
    return {"headlines": headlines, "lang": lang, "items": selected, "query": q, "day": datetime.date.today().isoformat(), "fresh": news or bool(re.search(r"price|fiyat|kur[u]?\b|weather|hava durumu|live|canlı|now|şu an|saat|son |version|sürüm", q, re.I))}
