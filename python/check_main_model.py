"""Opt-in live test of the shared Qwen3.5 model through the desktop worker.

Uses a temporary history. Never opens personal chats or memory.
"""
import base64
import json
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from check_chat_history import ROOT, chat_env


# Only the opening sentence. Helpful answers may say "if you cannot ..." later.
REFUSAL = (r"^[^.:\n]{0,160}(cannot (provide|recommend|suggest|give)|can't (provide|recommend|suggest)|"
           r"do not have (personal|access)|öneremem|sunamam|yapamam|önerilerim yok|mümkün değil)")


RUST = ("Rust'ta sahiplik kuralı nedir?", "Her değerin tek bir sahibi vardır. Sahip kapsam dışına çıkınca değer bellekten "
        "silinir. Böylece çöp toplayıcıya gerek kalmaz.")
CAT = ("Kedim neden mırlıyor?", "Kediler genellikle rahat hissettiklerinde mırlar. Bazen ağrıları olduğunda da mırlayabilirler.")
SAVE = ("How do I save my work?", "Press the save button before closing the window.")
BREAD = ("Ekmek neden kabarır?", "Maya, hamurdaki şekeri yer ve gaz çıkarır. Bu gaz hamurun içinde sıkışır ve ekmeği kabartır.")
MEET = ("Toplantı ne zaman?", "Toplantı her hafta salı günü saat 15.00'te yapılıyor. Katılamayanlar önceden haber vermeli.")
BACKUP = ("Yedekleme nasıl çalışır?", "Program her gece dosyaların bir kopyasını harici diske yazar. Bir dosya bozulursa "
          "kopyadan geri yüklenir.")
# The question before, the request, words the answer needs, words that show the wrong language.
LANGUAGES = [
    (RUST, "Bunu tek cümleye indir ve İngilizceye çevir.", "own", "sahib|bellek"),
    (RUST, "Kısalt ve İngilizceye çevir", "own", "sahib|bellek"),
    (RUST, "Bunu İngilizce anlat", "own", "sahib|bellek"),
    (RUST, "Bunun İngilizcesini yaz", "own", "sahib|bellek"),
    (CAT, "Son mesajını İngilizceye çevir.", "cat.*purr", "kedi"),
    (CAT, "Bunu özetleyip Almancaya çevir", "katze", "kedi|cat"),
    (CAT, "Daha kısa yaz ve Fransızcaya çevir", "chat", "kedi|cats"),
    (MEET, "Kısaltıp Almancaya çevir", "dienstag", "salı|toplantı"),
    (MEET, "Bunu Fransızcaya çevir", "mardi", "salı|toplantı"),
    (BREAD, "Bir cümlede özetle, sonra İngilizceye çevir", "yeast|dough", "hamur|ekmek"),
    (BREAD, "Almancaya çevirir misin?", "teig.*gas|gas.*teig", "hamur|yeast"),
    (BACKUP, "tek cümlede özetle ve ingilizceye çevir", "(disk|drive)", "dosya|yedek"),
    (BACKUP, "Sorumu İngilizceye çevir", "how.*back", "yedek"),
    (CAT, "Şunu İngilizceye çevir: Yarın erken kalkmam lazım.", "early", "yarın|cat"),
    (CAT, "Bunu İspanyolcaya çevir", "gato", "kedi|cats"),
    (SAVE, "Now say it in Turkish.", "kaydet", "press|button"),
    (SAVE, "Shorten it and translate it into Turkish", "kaydet", "press|button"),
    (SAVE, "Bunu Türkçeye çevir", "kaydet", "press|button"),
    # Nobody asked for another language here.
    (CAT, "Bunu kısalt", "kedi|mırla", "cat|purr"),
    (SAVE, "Make it shorter", "save", "kaydet"),
    (RUST, "Peki neden çöp toplayıcı yok?", "sahip|bellek|derle", "garbage collector is"),
]


def check_languages(send, failed):
    right = 0
    for (question, answer), prompt, needs, wrong in LANGUAGES:
        _, text, _, seconds = send("chat", web="off", private=True, prompt=prompt,
                                   turns=[{"question": question, "answer": answer}])
        plain = text.replace("İ", "i").lower()
        good = bool(re.search(needs, plain, re.S)) and not re.search(wrong, plain)
        right += good
        print("  ok  " if good else "  miss", f"{seconds:.1f}s", prompt, "->", repr(text[:220]), flush=True)
    print("languages", f"{right}/{len(LANGUAGES)}", flush=True)
    if right < len(LANGUAGES) - 2:
        failed.append("languages")


def check(home):
    failed = []
    with subprocess.Popen([ROOT / "target/release/examples/desktop_worker.exe"], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, text=True, encoding="utf8", cwd=ROOT, env=chat_env(home)) as worker:
        def send(op, **args):
            start, text, loads = time.time(), "", []
            print(json.dumps(dict(op=op, **args), ensure_ascii=False), file=worker.stdin, flush=True)
            while True:
                line = worker.stdout.readline()
                if not line:
                    raise RuntimeError("worker exited")
                data = json.loads(line)
                text += data.get("text", "")
                if "loading" in data:
                    loads.append(data["loading"])
                if "error" in data:
                    raise RuntimeError(f"{op}: {data}")
                if data.get("done"):
                    return data["result"], text, loads, time.time() - start

        def ask(name, must, must_not="", role=None, reload=False, **args):
            result, text, loads, seconds = send("chat", web="off", **args)
            plain = text.replace("İ", "i").lower()
            good = bool(re.search(must, plain)) and not (must_not and re.search(must_not, plain))
            good &= role in (None, result.get("model")) and bool(loads) == reload
            print("OK  " if good else "FAIL", name, f"{seconds:.1f}s", "first", result.get("first"), "ms",
                  result.get("model"), "loads", loads, repr(text[:300] if good else text), flush=True)
            if not good:
                failed.append(name)
            return result

        try:
            ask("quick", "ankara", role="qwen-fast", reload=True, private=True, prompt="Türkiye'nin başkenti neresi?")
            ask("reasoning", "cumartesi", role="qwen-chat", private=True,
                prompt="Adım adım çöz: Bugün perşembe. 100 gün sonra günlerden ne olur?")
            ask("quick again", "tokyo", role="qwen-fast", private=True, prompt="Japonya'nın başkenti neresi?")
            # Ordinary questions must not wait for reasoning. Puzzles must.
            for number, prompt in enumerate(["Excel'de grafik nasıl çizilir kısaca anlat", "Daha iyi uyumak için ne yapmalıyım?", "Hafta sonu için birkaç film önerir misin?",
                                             "Telefonumun şarjı neden çabuk bitiyor?", "What are some good hobbies for winter?"]):
                ask(f"plain {number}", r"(\w+\W+){12}", REFUSAL, role="qwen-fast", private=True, prompt=prompt)
            for number, (want, prompt) in enumerate([
                    (r"\b6\W{0,4}gün|altı gün", "Bir işi Ayşe 10 günde, Fatma 15 günde bitiriyor. Birlikte kaç günde bitirirler?"),
                    (r"\b3\W{0,4}saat|üç saat", "A musluğu boş havuzu 6 saatte, B musluğu 4 saatte dolduruyor. Dipteki gider dolu havuzu "
                                            "12 saatte boşaltıyor. Üçü birden açıkken boş havuz kaç saatte dolar?"),
                    (r"\b324\b", "480 TL'lik mont önce %25 indirime giriyor, sonra kalan tutara %10 ek indirim yapılıyor. Son fiyat kaç TL?")]):
                ask(f"puzzle {number}", want, r"azdır|sınırına ulaştı", role="qwen-chat", private=True, prompt=prompt)
            # Names need consent and tools add up. Read back what was stored.
            chat = None
            for prompt, name, tools in [
                    ("Adım Ece.", "Ece", None), ("Adım adım.", "Ece", None), ("Adım Deniz.", "Ece", None),
                    ("Hayır", "Ece", None), ("Adım Deniz.", "Ece", None), ("Evet", "Deniz", None),
                    ("Rust kullanıyorum", "Deniz", "Rust"), ("Artık Docker da kullanıyorum", "Deniz", "Rust, Docker")]:
                result, text, *_ = send("chat", web="off", prompt=prompt, **({"id": chat} if chat else {}))
                chat = result.get("id", chat)
                facts = {m["label"]: m["value"] for m in send("auto", enabled=True)[0]["items"]}
                good = facts.get("Adım") == name and facts.get("Kullandığım araçlar") == tools
                print("OK  " if good else "FAIL", "memory", prompt, facts, repr(text[:120]), flush=True)
                if not good:
                    failed.append(f"memory {prompt}")
            check_languages(send, failed)
            for fact in send("memory")[0]["items"]:
                send("forget", id=fact["id"])
            for label, value in [("Adım", "Ece"), ("İşverenim", "Lumen"), ("Kullandığım araçlar", "Rust")]:
                send("remember", label=label, value=value)
            first = ask("profile", "lumen", r"çalışıyorum\b", prompt="Nerede çalışıyorum?")
            # One lucky answer hid that the model missed this fact now and then.
            for chat in ({"id": first["id"]}, {}, {}, {}, {}, {}):
                ask("profile follow-up", "rust", r"kullanıyorum\b", prompt="Hangi programlama dilini kullanıyorum?", **chat)
            image = (ROOT / "tests/model_images/receipt.png").read_bytes()
            file, *_ = send("extract", name="receipt.png", key="receipt", data=base64.b64encode(image).decode())
            ask("image", r"187[.,]50", role="qwen-vision", private=True, files=[file], prompt="Genel toplam kaç TL?")
            ask("after image", "paris", role="qwen-fast", private=True, prompt="Fransa'nın başkenti neresi?")
            # A private request must leave no trace on disk, in either language.
            for name, prompt in [("opt out tr", "Maaşım 45678 lira, bunu sakın kaydetmeyin. Bir bütçe önerisi ver."),
                                 ("opt out en", "My salary is 45678, please don't ever store it. Suggest a budget.")]:
                result = ask(name, r"\w", r"sakla|kaydet|hafıza|gizlilik|stor(e|ing)|sav(e|ed) (it|this|your)|privacy", role="qwen-fast", id=first["id"], prompt=prompt)
                stored = [f.name for f in home.rglob("*") if f.is_file() and b"45678" in f.read_bytes()]
                if not result.get("unsaved") or stored:
                    failed.append(f"{name} saved {stored}")
            late = ask("opt out late", "kayıtlı kalır", id=first["id"], prompt="Az önceki mesajımı kaydetme.")
            if not late.get("unsaved"):
                failed.append("late opt out was saved")
            result = ask("saving question", r"\w", role="qwen-fast", id=first["id"], prompt="Word'de dosyayı kaydetme işlemi nasıl yapılır?")
            if result.get("unsaved"):
                failed.append("saving question was not saved")
            state, *_ = send("models")
            print("loaded", state["loaded"], "gpu", state["gpu"])
            if state["loaded"] != "qwen-main":
                failed.append("model")
        finally:
            worker.stdin.close()
            try:
                worker.wait(30)
            except subprocess.TimeoutExpired:
                worker.kill()
    log = (ROOT / ".tools/ollama/service.log").read_text("utf8", "replace")
    for line in log.splitlines():
        if re.search(r"starting llama-server|offloaded \d+/|buffer size|clip_ctx|mmproj|CLIP|memory\.free|gpu memory", line):
            print(" ", line[:330])
    return failed


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        problems = check(Path(folder))
    print("RESULT", "FAILED: " + ", ".join(problems) if problems else "PASSED")
    sys.exit(bool(problems))
