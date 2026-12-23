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



TRT = datetime.timezone(datetime.timedelta(hours=3))
AFAD = "https://deprem.afad.gov.tr/last-earthquakes.html"
PROVINCES = """Adana Adıyaman Afyonkarahisar Ağrı Aksaray Amasya Ankara Antalya Ardahan Artvin Aydın Balıkesir Bartın Batman Bayburt Bilecik Bingöl Bitlis Bolu Burdur Bursa Çanakkale Çankırı Çorum Denizli Diyarbakır Düzce Edirne Elazığ Erzincan Erzurum Eskişehir Gaziantep Giresun Gümüşhane Hakkari Hatay Iğdır Isparta İstanbul İzmir Kahramanmaraş Karabük Karaman Kars Kastamonu Kayseri Kırıkkale Kırklareli Kırşehir Kilis Kocaeli Konya Kütahya Malatya Manisa Mardin Mersin Muğla Muş Nevşehir Niğde Ordu Osmaniye Rize Sakarya Samsun Siirt Sinop Sivas Şanlıurfa Şırnak Tekirdağ Tokat Trabzon Tunceli Uşak Van Yalova Yozgat Zonguldak""".split()


def web_fold(value):
    import unicodedata
    return "".join(c for c in unicodedata.normalize("NFD", value.lower().replace("ı", "i")) if not unicodedata.combining(c))


def web_now():
    return datetime.datetime.now(TRT)


def web_day(query):
    q = web_fold(query)
    now = web_now().date()
    if re.search(r"\b(dun|yesterday)\b", q):
        return now - datetime.timedelta(days=1)
    if re.search(r"\b(bugun\w*|bu gun|today|bu sabah|bu aksam|az once|simdi|su an|just now|right now|son dakika)\b", q):
        return now


def web_news_date(date, query):
    try:
        day = datetime.date.fromisoformat(date)
    except (ValueError, TypeError):
        return False
    target = web_day(query)
    return day == target if target else 0 <= (web_now().date()-day).days <= 7


def web_quake(query, lang):
    q = web_fold(query)
    tr = lang == "tr"
    if not re.search(r"\b(deprem\w*|sarsinti\w*|earthquakes?|afad)\b", q):
        return
    if re.search(r"\b(19\d\d|20\d\d|nedir|nasil|neden|what is|why|tarihi|gecmis|gecen|hafta|last week|risk\w*|hazirlik|onlem\w*|korun\w*|tahmin\w*)\b", q):
        return
    if not (web_day(q) or re.search(r"\b(oldu\w*|olmus\w*|son|latest|recent|var|kac|just|now|afad|last)\b", q)):
        return
    target = web_day(q) or web_now().date()
    places = [p for p in PROVINCES if re.search(r"\b"+web_fold(p)+r"(?:da|de|ta|te|daki|deki|dan|den|in|un)?\b",q)]
    prefix = target.strftime("%d.%m.%Y")
    if len(places)==1:
        prefix += " · "+places[0]
    result = dict(query=query,day=web_now().date().isoformat(),fresh=True,lang=lang,items=[],official="AFAD")
    if len(places)!=1 and not (not places and re.search(r"\b(turkiye\w*|turkey|countrywide)\b",q)):
        result["direct"] = ("Hangi il için deprem kayıtlarını kontrol edeyim?" if tr else "Which province in Türkiye should I check?")
        return result
    try:
        raw = web_read(AFAD)
        events = []
        for row in re.findall(r"<tr\b[^>]*>(.*?)</tr\s*>",raw,re.I|re.S):
            cells = [web_clean(s) for s in re.findall(r"<td\b[^>]*>(.*?)</td\s*>",row,re.I|re.S)]
            if len(cells)<7:
                continue
            stamp,_,_,depth,kind,mag,location = cells[:7]
            if not re.fullmatch(r"\d{4}-\d\d-\d\d \d\d:\d\d:\d\d",stamp):
                continue
            if not re.fullmatch(r"M[A-Za-z]{1,3}",kind) or not all(re.fullmatch(r"\d{1,3}(?:[.,]\d+)?",v) for v in (depth,mag)):
                continue
            if not location or len(location)>130:
                continue
            when = datetime.datetime.fromisoformat(stamp).replace(tzinfo=TRT)
            if when>web_now():
                continue
            events.append((when,location,kind,mag,depth))
        if not events:
            raise ValueError("No usable rows")
    except Exception:
        result["direct"] = prefix + (" için güncel AFAD kaydına erişemedim. Deprem olup olmadığını doğrulayamıyorum." if tr else " — AFAD is unavailable. I cannot verify whether an earthquake occurred.")
        return result
    events.sort(reverse=True)
    matches = [e for e in events if e[0].date()==target and (not places or re.search(r"\b"+web_fold(places[0])+r"\b",web_fold(e[1])))]
    coverage = events[-1][0].strftime("%d.%m %H:%M")+" – "+events[0][0].strftime("%d.%m %H:%M")+" TS"
    if not matches:
        answer = ("Bu tarih ve yer için AFAD’ın son 100 kaydında eşleşme bulamadım. Liste tüm günü kapsamayabilir." if tr else "No match in AFAD’s last 100 events. This list may not cover the full day.")
    else:
        answer = ("AFAD’ın son 100 kaydında eşleşen deprem sayısı " if tr else "Matching earthquakes in AFAD’s last 100 events — ")+str(len(matches))+"."
        largest = max(matches,key=lambda e:float(e[3].replace(",",".")))
        if len(matches)>3:
            answer += (" En büyük eşleşme ve son kayıtlar" if tr else " Largest match and recent events")
        display = ([largest]+[e for e in matches if e!=largest][:2]) if len(matches)>3 else matches
        for when,location,kind,mag,depth in display:
            answer += "\n\n"+when.strftime("%H:%M:%S")+" TS · "+location+" · "+kind+" "+mag+" · "+depth+(" km derinlik" if tr else " km deep")
    result["direct"] = prefix+"\n\n"+answer+" [1]"
    if re.search(r"\b(hasar\w*|yik\w*|olu\w*|yarali\w*|bir sey|bisey|birsey|damage|casualties)\b",q):
        result["direct"] += "\n\n"+("Bu kayıtlar can kaybı veya hasar durumunu göstermiyor." if tr else "These records do not establish casualties or damage.")
    result["items"] = [dict(host="deprem.afad.gov.tr",title="AFAD · Son 100 deprem",url=AFAD,page=True,date=events[0][0].date().isoformat(),text=coverage+"\n"+answer)]
    return result

def web_clean(value):
    plain = html.unescape(re.sub(r"<[^>]{0,500}>", " ", value or ""))
    return " ".join(plain.replace("<|", "< |").split())


def web_read(endpoint, wait=6, **params):
    url = endpoint + ("?" + urlparse.urlencode(params) if params else "")
    request = urlrequest.Request(url, headers={"User-Agent":"MERGEN/1.0 (desktop research assistant)"})
    with urlrequest.urlopen(request, timeout=wait) as response:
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
        if not web_terms(q):
            if bing_news:
                return
            data = web_read("https://news.google.com/rss", hl=lang,gl=country,ceid=country+":"+lang)
        elif bing_news:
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
                published = parsedate_to_datetime(item.findtext("pubDate") or "").astimezone(TRT)
            except (ValueError, TypeError, OverflowError):
                continue
            date = published.date().isoformat()
            if not web_news_date(date,q):
                continue
        yield item.findtext("title"), link, item.findtext("description"), date


def web_tokens(s):
    return set(re.findall(r"[^\W_]{2,}",web_fold(s)))


def web_terms(query):
    # Generic words such as "bugünkü haberler" ask for any headline.
    return {t for t in web_tokens(query) if not t.startswith(("haber","bugun","gundem","headline"))}-web_tokens("what when how the where is who of in for to are about and explain today latest current news nedir ne nasıl bir için ve ile hakkında hangi kaç güncel bugün son haberleri haberler mi kadar var kim does do çalışır nelerdir this yesterday dün son dakika neler ver bana give me tell show us var oldu olan olmuş en yeni recent breaking please lütfen")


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


# Rates, weather and versions come straight from one dependable source. Ordinary
# search results for these mix old pages, converters and different units.
ASKING = set("""kac ne kadar nedir nasil hangi hangisi olan oldu olacak olur mi mu acaba peki lutfen bana soyle goster soyler misin
    bugun bugunku simdi su an anda anki guncel en son yeni tam olarak ve ya da de ta te daki deki taki teki dan den tan ten
    in un nin nun ye yi yu nda nde icin ile bir what whats is are the of in at for to how much many right now today todays current currently
    latest newest please tell me show it like will be does do cost worth and there i a s""".split())
CURRENCY = {"USD": ("dolar", "dolari", "dolarin", "usd", "dollar", "dollars"), "EUR": ("euro", "euronun", "euros", "avro", "eur"),
            "GBP": ("sterlin", "sterlini", "gbp", "pound", "pounds")}
SKY = ((0, "açık", "clear"), (2, "parçalı bulutlu", "partly cloudy"), (3, "kapalı", "overcast"), (48, "sisli", "foggy"),
       (57, "çiseleyen yağmurlu", "drizzle"), (67, "yağmurlu", "rain"), (77, "kar yağışlı", "snow"), (82, "sağanak yağmurlu", "rain showers"),
       (86, "kar sağanaklı", "snow showers"), (99, "gök gürültülü fırtınalı", "thunderstorm"))
PRODUCTS = {"node": "nodejs", "node-js": "nodejs", "golang": "go", "postgres": "postgresql", "vuejs": "vue", "vue-js": "vue", "reactjs": "react",
            "react-js": "react", "dotnet-core": "dotnet", "net-core": "dotnet"}


def web_rest(query, *known):
    """The words a source has to explain: everything but the known ones."""
    skip = ASKING.union(*known)
    return [w for w in re.findall(r"[^\W_]+", web_fold(query)) if w not in skip]


def web_date(day):
    return ".".join(reversed(day[:10].split("-")))


def web_official(query, lang, answer, title, url, date, name):
    return dict(query=query, day=web_now().date().isoformat(), fresh=True, lang=lang, direct=answer + (" [1]" if title else ""), official=name,
                items=[dict(host=urlparse.urlsplit(url).hostname, title=title, url=url, page=True, date=date, text=answer)] if title else [])


def web_first(main, backup, patience=4, limit=15):
    """The main source if it answers soon, else the backup, else a late main."""
    done = {}
    ready = threading.Condition()

    def run(name, work):
        try:
            value = work()
        except Exception:
            value = None
        with ready:
            done[name] = value
            ready.notify_all()

    for name, work in (("main", main), ("backup", backup)):
        threading.Thread(target=run, args=(name, work), daemon=True).start()
    with ready:
        ready.wait_for(lambda: "main" in done, patience)
        if not done.get("main"):
            ready.wait_for(lambda: done.get("main") or done.get("backup") or len(done) == 2, limit - patience)
        return done.get("main") or done.get("backup")


def web_tcmb():
    # This server has taken up to ten seconds for a nine kilobyte file.
    root = ET.fromstring(web_read("https://www.tcmb.gov.tr/kurlar/today.xml", wait=14))
    table = {row.get("CurrencyCode"): tuple(float(row.findtext(k)) / float(row.findtext("Unit")) for k in ("ForexBuying", "ForexSelling"))
             for row in root.iter("Currency") if row.get("CurrencyCode") in CURRENCY}
    return datetime.datetime.strptime(root.get("Tarih"), "%d.%m.%Y").date(), table


def web_ecb():
    data = json.loads(web_read("https://api.frankfurter.dev/v1/latest", base="TRY", symbols=",".join(CURRENCY)))
    return datetime.date.fromisoformat(data["date"]), {code: (1 / value,) * 2 for code, value in data["rates"].items()}


def web_rate(query, lang):
    words = re.findall(r"[^\W_]+", web_fold(query))
    codes = [code for code, names in CURRENCY.items() if any(w in names for w in words)]
    names = {n for group in CURRENCY.values() for n in group}
    amount = re.search(r"\d[\d.,]*", query)
    rest = web_rest(query, names, "tl lira liradir turk try lirasi turkish kur kuru kurlari doviz rate exchange price fiyati eder ediyor yapar".split())
    if not codes or any(not w.isdigit() for w in rest) or len(re.findall(r"\d[\d.,]*", query)) > 1:
        return
    if len(words) < 2:
        return
    tr = lang == "tr"
    def money(value, places=2):
        text = f"{value:,.{places}f}"
        return text.translate(str.maketrans(",.", ".,")) if tr else text
    try:
        day, table = web_first(web_tcmb, web_ecb)
        single = table[codes[0]][0] == table[codes[0]][1]
        called = dict(USD="dolar", EUR="avro", GBP="sterlin") if tr else dict(USD="US dollar", EUR="euro", GBP="British pound")
        lines = []
        for code in codes:
            buy, sell = table[code]
            if single:
                lines.append(f"1 {called[code]} yaklaşık {money(buy)} TL." if tr else f"1 {called[code]} is about {money(buy)} TRY.")
                continue
            lines.append(f"1 {called[code]}: alış {money(buy)} TL, satış {money(sell)} TL." if tr else
                         f"1 {called[code]}: buying {money(buy)} TRY, selling {money(sell)} TRY.")
        if amount and len(codes) == 1:
            digits = amount[0].strip(".,")
            # 1.500 and 1,500 are thousands, 12,5 and 12.5 are not.
            digits = re.sub(r"[.,](?=\d{3}(?:\D|$))", "", digits).replace(",", ".")
            value, (buy, sell) = float(digits), table[codes[0]]
            shown = money(value, 0 if value == int(value) else 2)
            if re.search(re.escape(amount[0]) + r"\s*(?:tl|try|₺|(?:turk )?lira)", query, re.I):
                lines.insert(0, f"{shown} TL yaklaşık {money(value/sell)} {called[codes[0]]}." if tr else f"{shown} TRY is about {money(value/sell)} {codes[0]}.")
            else:
                lines.insert(0, f"{shown} {called[codes[0]]} yaklaşık {money(value*sell)} TL." if tr else f"{shown} {codes[0]} is about {money(value*sell)} TRY.")
    except Exception:
        return web_official(query, lang, "Döviz kuru kaynaklarına şu an ulaşamadım, bu yüzden kur söylemiyorum." if tr else
                            "I could not reach the exchange rate sources, so I will not guess.", "", "", "", "Rate")
    stamp = day.strftime("%d.%m.%Y")
    if single:
        lines.append(f"Avrupa Merkez Bankası'nın {stamp} tarihli kuru. Bankalarda ve serbest piyasada biraz farklı olabilir." if tr else
                     f"European Central Bank rate of {stamp}. Banks and the open market can differ slightly.")
        return web_official(query, lang, "\n\n".join(lines), "Frankfurter · Avrupa Merkez Bankası kurları" if tr else "Frankfurter · ECB rates", "https://frankfurter.dev/", day.isoformat(), "Rate")
    lines.append(f"Merkez Bankası'nın {stamp} tarihli kuru. Bankalarda ve serbest piyasada biraz farklı olabilir." if tr else
                 f"Turkish central bank rate of {stamp}. Banks and the open market can differ slightly.")
    return web_official(query, lang, "\n\n".join(lines), "TCMB · Döviz kurları", "https://www.tcmb.gov.tr/kurlar/today.xml", day.isoformat(), "Rate")


def web_weather(query, lang):
    q = web_fold(query)
    if not re.search(r"\b(hava|havalar|havasi|weather|forecast|yagmur|kar)\b", q) or re.search(r"\b(haber\w*|news|neden|why|kirlilig\w*|kalites\w*|quality)\b", q):
        return
    tr = lang == "tr"
    known = """hava havalar havasi havalar durumu durum weather forecast sicaklik sicakligi temperature derece degrees yagmur yagacak yagiyor yagar kar rain snow
        raining snowing yarin yarinki tomorrow tomorrows hafta haftalik haftasonu sonu bu week weekend this next gelecek onumuzdeki gunluk""".split()
    rest = web_rest(query, known)
    if re.search(r"\b(kar|yagmur)\b", q) and not re.search(r"\b(hava\w*|yagacak|yagiyor|yagar|weather)\b", q):
        return
    if not rest:
        return web_official(query, lang, "Hangi şehrin hava durumuna bakayım?" if tr else "Which city should I check?", "", "", "", "Weather")
    if len(rest) > 3:
        return
    # "Malatya'da", "Malatyada" and "Malatya" are the same place.
    names = [" ".join(rest)]
    short = re.sub(r"(?:daki|deki|taki|teki|nin|nun|da|de|ta|te|in|un)$", "", names[0])
    for province in PROVINCES:
        if short == web_fold(province) or names[0] == web_fold(province):
            names = [province]
            break
    else:
        if short != names[0] and len(short) > 2:
            names.append(short)
    try:
        place = None
        for name in names:
            found = json.loads(web_read("https://geocoding-api.open-meteo.com/v1/search", name=name, count=5, language=lang, format="json")).get("results", [])
            found = [p for p in found if web_fold(p["name"]).startswith(web_fold(name))]
            if found:
                place = max(found, key=lambda p: (tr and p.get("country_code") == "TR", p.get("population") or 0))
                break
        if not place:
            return
        data = json.loads(web_read("https://api.open-meteo.com/v1/forecast", latitude=place["latitude"], longitude=place["longitude"], timezone="auto",
            forecast_days=7, current="temperature_2m,apparent_temperature,weather_code,wind_speed_10m",
            daily="weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max"))
        sky = lambda code: next(row[1 if tr else 2] for row in SKY if code <= row[0])
        now, days = data["current"], data["daily"]
        lines = []
        def line(i, label):
            high, low = round(days["temperature_2m_max"][i]), round(days["temperature_2m_min"][i])
            wet = days["precipitation_probability_max"][i] or 0
            return (f"{label}: {sky(days['weather_code'][i])}, en yüksek {high}°C, en düşük {low}°C, yağış ihtimali %{wet}." if tr else
                    f"{label}: {sky(days['weather_code'][i])}, high {high}°C, low {low}°C, {wet}% chance of precipitation.")
        week = re.search(r"\b(hafta\w*|week\w*)\b", q)
        tomorrow = re.search(r"\b(yarin\w*|tomorrow\w*)\b", q)
        if not tomorrow and not week:
            lines.append((f"Şu an {round(now['temperature_2m'])}°C, {sky(now['weather_code'])}. Hissedilen {round(now['apparent_temperature'])}°C, rüzgâr {round(now['wind_speed_10m'])} km/sa." if tr else
                          f"Now {round(now['temperature_2m'])}°C, {sky(now['weather_code'])}. Feels like {round(now['apparent_temperature'])}°C, wind {round(now['wind_speed_10m'])} km/h."))
            lines.append(line(0, "Bugün" if tr else "Today"))
        if not week:
            lines.append(line(1, "Yarın" if tr else "Tomorrow"))
        else:
            weekend = re.search(r"\b(sonu|haftasonu|weekend)\b", q)
            for i, day in enumerate(days["time"]):
                weekday = datetime.date.fromisoformat(day).weekday()
                if not weekend or weekday > 4:
                    label = ("Pazartesi Salı Çarşamba Perşembe Cuma Cumartesi Pazar" if tr else "Monday Tuesday Wednesday Thursday Friday Saturday Sunday").split()[weekday]
                    lines.append(line(i, label))
    except Exception:
        return web_official(query, lang, "Hava durumu kaynağına şu an ulaşamadım." if tr else "I could not reach the weather source.", "", "", "", "Weather")
    where = place["name"] + ("" if place.get("country_code") == "TR" else ", " + place.get("country", ""))
    return web_official(query, lang, where + "\n\n" + "\n\n".join(lines), "Open-Meteo · " + where, "https://open-meteo.com/", days["time"][0], "Weather")


def web_version(query, lang):
    q = web_fold(query)
    if not re.search(r"\b(surum\w*|versiyon\w*|versions?|release)\b", q) or re.search(r"\d", q):
        return
    rest = web_rest(query, "surum surumu versiyon versiyonu version versions release released stable kararli cikti cikan numarasi programlama dili language".split())
    if not 1 <= len(rest) <= 3:
        return
    name = "-".join(rest)
    slug = PRODUCTS.get(name, name)
    if not re.fullmatch(r"[a-z0-9-]{2,40}", slug):
        return
    today = web_now().date().isoformat()
    try:
        rows = [r for r in json.loads(web_read(f"https://endoflife.date/api/{slug}.json")) if r.get("latest") and r.get("releaseDate", "9") <= today]
        if not rows:
            return
        newest = max(rows, key=lambda r: r["releaseDate"])
        lasting = [r for r in rows if r.get("lts") is True or isinstance(r.get("lts"), str) and r["lts"] <= today]
        lasting = max(lasting, key=lambda r: r["releaseDate"]) if lasting else None
    except Exception:
        return
    tr = lang == "tr"
    label = {"nodejs": "Node.js", "go": "Go", "php": "PHP", "ios": "iOS"}.get(slug, slug.replace("-", " ").title())
    when = newest.get("latestReleaseDate") or newest["releaseDate"]
    answer = (f"{label} için en güncel sürüm {newest['latest']} ({web_date(when)})." if tr else f"The latest {label} version is {newest['latest']} ({web_date(when)}).")
    if lasting and lasting is not newest:
        answer += f" Uzun destekli (LTS) sürüm {lasting['latest']}." if tr else f" The long-term support (LTS) version is {lasting['latest']}."
    return web_official(query, lang, answer, "endoflife.date · " + label, "https://endoflife.date/" + slug, when[:10], "Version")


def web_search(query, report=None):
    lang="tr" if re.search(r"[çğıöşüÇĞİÖŞÜ]",query) or re.search(r"\b(nedir|kimdir|kim|ne|nerede|nelerdir|hangi|kadar|haber|son|ve|için|ara|nerede|bilgi|ver)\b",query,re.I) else "en"
    if re.search(r"\b(bugun\w*|dun|son|guncel|arastir\w*|deprem\w*|olmus|oldu|sarsinti\w*)\b",web_fold(query)):
        lang="tr"
    for source in (web_quake, web_rate, web_weather, web_version):
        official=source(query,lang)
        if official is not None:
            return official
    q=re.sub(r"(?i)\b(webde ara|internette ara|search the web for|web search|tell me about|what is|what are|who is|nedir|kimdir)\b"," ",query)
    q=re.sub(r"\b(araştır(?:ır mısın)?|arastir(?:ir misin)?|kontrol et|bir şey olmuş mu|olmuş mu|webde|internette)\b"," ",q,flags=re.I)
    q=" ".join(q.strip(" ?.").split())
    if not q:
        return {"items":[]}
    news=bool(web_day(query) or re.search(r"\b(news|latest|current|recent|guncel|haber\w*|son dakika|olmus|oldu|live|canli|now)\b",web_fold(query)))
    # Weather, price and version pages rarely carry a publication date.
    if re.search(r"\b(hava|weather|forecast|fiyat\w*|prices?|surum\w*|versions?|mac\w*|skor\w*|score)\b", web_fold(query)) and not re.search(r"\b(haber\w*|news)\b", web_fold(query)):
        news=False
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
        # Do not put an old article back into the pool as a newer RSS snippet.
        stale = {page["title"] for page in pages if page and page.get("date") and not web_news_date(page["date"],query)}
        available = [r for r in available if r["title"] not in stale and web_news_date(r["date"],query)]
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
    return {"dated": news,"headlines": headlines or news, "lang": lang, "items": selected, "query": q, "day": web_now().date().isoformat(), "fresh": news or bool(re.search(r"price|fiyat|kur[u]?\b|\bweather\b|\bhava\b|live|canlı|now|şu an|saat|son |version|sürüm", q, re.I))}
