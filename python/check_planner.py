"""Ask the installed model to plan everyday requests. Nothing is carried out.

The folders are temporary, so the real files are neither read nor changed.
Run while MERGEN is closed: python -X utf8 python/check_planner.py
"""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "python"))
from check_main_model import chat_env

FILES = {"Desktop": ["Yeni Dosya.txt", "Yeni Klasör/", "Ödev.docx", "liste.txt", "tatil.jpg", "bütçe.xlsx"],
         "Downloads": ["kurulum.exe", "fatura.pdf", "makale.pdf"], "Documents": ["Tez/", "cv.docx"],
         "Pictures": [], "Music": [], "Videos": []}
RECENT = [{"did": "created", "path": "Yeni Klasör", "place": "desktop", "folder": True},
          {"did": "created", "path": "Yeni Dosya.txt", "place": "desktop", "folder": False}]
# The request, and what each step has to contain. No steps means "leave it to the chat".
CASES = [
    ("masaustunde olusturdugun dosyayi sil", ["recycleDocument Yeni Dosya.txt"]),
    ("olusturdugun klasoru kaldir", ["recycleDocument Yeni Klasör"]),
    ("masaustundeki odevi sil", ["recycleDocument Ödev.docx"]),
    ("indirilenlerdeki pdfleri belgelere tasi", ["moveDocument fatura.pdf", "moveDocument makale.pdf"]),
    ("masaüstündeki tüm txt dosyalarını sil", ["recycleDocument Yeni Dosya.txt", "recycleDocument liste.txt"]),
    ("tatil fotoğrafını aç", ["openDocument tatil.jpg"]),
    ("yeni klasörün adını proje yap", ["moveDocument Yeni Klasör proje"]),
    ("masaustune odev klasoru ac icine notlar.txt koy", ["createFolder odev", "createText notlar.txt"]),
    ("masaüstüne alışveriş listesi hazırla süt ekmek yumurta", ["createText"]),
    ("hesap makinesi lazım", ["openApp hesap makinesi"]),
    ("steam i kapat arkada da calismasin", ["closeApp steam"]),
    ("youtubedan lofi ac", ["webLink youtube lofi"]),
    ("sesi yarıya indir", ["volume 50"]),
    ("discorda gir", ["openApp discord"]),
    ("Bilgisayar adımı ve kullanıcı adımı göster", ["terminalInfo hostname", "terminalInfo whoami"]),
    ("bana kısa bir şiir yaz", []),
    ("windowsta klasör nasıl silinir", []),
    ("bugün hava nasıl olacak", []),
    ("sence hangi programlama dilini öğrenmeliyim", []),
]


def main():
    right = 0
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as home:
        env = chat_env(home)
        for folder, names in FILES.items():
            path = Path(home, folder)
            path.mkdir()
            env["MERGEN_" + folder.upper()] = str(path)
            for name in names:
                (path / name).mkdir() if name.endswith("/") else (path / name).write_text("x")
        with subprocess.Popen([ROOT / "target/release/examples/desktop_worker.exe"], cwd=ROOT, env=env,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf8") as worker:
            for prompt, wanted in CASES:
                start = time.time()
                print(json.dumps(dict(op="actionPlan", prompt=prompt, recent=RECENT, private=True)), file=worker.stdin, flush=True)
                while "done" not in (line := json.loads(worker.stdout.readline())) and "error" not in line:
                    pass
                plan = line.get("result") or line
                steps = [" ".join(map(str, s.values())) for s in plan.get("steps", [])]
                good = len(steps) == len(wanted) and all(
                    any(all(w.lower() in s.lower() for w in want.split()) for s in steps) for want in wanted)
                right += good
                print("  ok  " if good else "  miss", f"{time.time() - start:.1f}s", prompt, "->",
                      json.dumps(plan, ensure_ascii=False), flush=True)
            worker.stdin.close()
    print(f"{right}/{len(CASES)}")
    return right < len(CASES) - 3


if __name__ == "__main__":
    sys.exit(main())
