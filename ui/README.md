# MERGEN UI

[Windows setup](../README.md#build-on-windows) · [Windows kurulumu](../docs/README.tr.md#kurulum)

**Türkçe** — Proje klasöründeki `MERGEN.exe` dosyasına çift tıkla. Sağ üstteki
**TR / EN** düğmeleri arayüz dilini değiştirir. Sol alttaki **Ayarlar** menüsünden
mikrofonunu ve görünen adını seçebilirsin. MERGEN her mesajın dilini ayrı
değerlendirir. Enter ile gönder, Shift+Enter ile yeni satır ekle.
Uygulamadan çıkmak için pencereyi kapat. Model dosyalarına erişebilmesi için
`MERGEN.exe` dosyasını proje klasöründe tut.

**English** — Double-click `MERGEN.exe` in the project root. Switch menus
instantly with **TR / EN** at the top right. Open **Settings** at the bottom
left to choose your display name and microphone. MERGEN follows each
message's language automatically. Enter sends, Shift+Enter inserts a line
break and Ctrl+K searches saved chats. Close the window to exit.

## Windows desktop

Keep `MERGEN.exe` alongside `.tools/ollama` and `data/engine-test`. It uses
the registered qwen-fast model, .NET Framework and the Windows WebView2 runtime.
No Node.js or separate web server is needed at launch. The executable
unpacks its UI, SDK libraries and Rust worker under `%LOCALAPPDATA%\MERGEN\app`.
The desktop profile in %LOCALAPPDATA%/MERGEN/profile holds your preferences,
project folders and previous prototype chats. Previous chats remain available
in a read-only archive with an option to delete individual chats.

## Çalışma alanı

- **Projeler** ile kaydedilmiş sohbetleri gruplandırabilirsin. Proje silinince
  sohbetler korunur. Projeler hafıza veya belge erişimini sınırlandırmaz.
- **Kişisel hafıza** ekranında otomatik öğrenmeyi kapatabilir, kayıtları inceleyip
  düzenleyebilirsin. Bu ayar sohbet geçmişinin kaydedilmesini etkilemez.
- Dosyaları sohbete sürükle, yapıştır veya ataçla seç. Her biri en fazla
  40 MiB olan dört TXT, MD, CSV, DOCX veya metin tabanlı PDF ekleyebilirsin.
  Takip soruları için ekler kutuda kalır. Çarpı düğmesi sonraki sorulardan
  çıkarır. Yerel metin kopyasını kaldırmak için kayıtlı sohbeti sil.
  Kaynaklar bölümünde modelin kullandığı kısa parçalar görünür. Uzun dosyalar
  için seçilen parçalar eksik olabilir. Belgeler panelindeki ortak dizin ayrıdır.
- **Kaynaklar** bölümünde arama yöntemini görebilirsin. Çok bölümlü eklerde
  kelime araması (BM25) ve kuruluysa çok dilli MiniLM birlikte çalışır.
  Kod ve tarih eşleşmeleri önceliklidir. 128 bölümü aşan her dosyada kelime
  araması tüm metni tarar. Anlam karşılaştırması en iyi 64 kelime eşleşmesini
  ve dosyaya eşit aralıklarla dağılmış 64 bölümü kapsar. Bu seçim bazı
  bilgileri kaçırabilir. Anlamsal arama kapalıysa kelime araması devam eder.
  Tek bölümlü ekler doğrudan kullanılır. Özetler için başlangıç ve son
  bölümlere öncelik verilir.
  Arama sonucundaki ilk sekiz aday, soru ile cümlelerin benzerliğine,
  anahtar sözcüklere ve tam kod eşleşmelerine göre yeniden sıralanır.
  Soruyu tekrarlayan başlıklar daha düşük puan alır. Her dosyadan en
  fazla 40 MiB UTF-8 metin çıkarılabilir. PDF sınırı 500 sayfadır.
- **Ayarlar → Mikrofonu dene** aygıt adlarını ve ses düzeyini gösterir.
  Sohbet kutusundaki mikrofonla en fazla 60 saniye dikte yapabilirsin.
  Ses yerel olarak işlenir. Durdurduğunda metni düzenleyip kendin gönderirsin.
- **Model yöneticisi** kayıtlı modelleri ve bellek durumunu gösterir.
  Model seçimi komut satırı varsayılanını değiştirir. Canlı sohbet qwen-fast kullanır.
  Model yüklenirken NVIDIA ekran kartında 2.900 MiB'den az boş bellek varsa
  MERGEN işlemciyi kullanır. Boş bellek arttığında modeli bellekten çıkarıp
  yeniden yükleyerek ekran kartına dönebilirsin.
- **Ayarlar → Hızlı erişim** açıksa pencereyi küçültmek uygulamayı tepsiye
  gönderir. Ctrl+Alt+M ile küçük pencereyi açabilirsin. Üst çubuktaki pencere
  simgesi normal boyuta döner. Kapatma düğmesi uygulamadan çıkar.
- Normal sohbetler, hafıza ve belgeler data/sohbetler içinde şifresiz tutulur.
  Gizli sohbetlerde hafıza, geçmiş araması ve ortak belge dizini kapalıdır.
  Doğrudan eklediğin dosyalar gizli oturumda kalır.

## Workspace

Normal conversations share the CLI's unencrypted SQLite database in
data/sohbetler (or MERGEN_CHAT_HOME). The Memory panel manages manual and
automatic facts. Disabling capture does not turn off history or retrieval.
Use Private chat for an isolated session without persistent turns, shared document
access or personal memory. Projects organize saved conversations in the
desktop profile and share the same memory and document index. Removing a
project keeps its chats. Drag files into chat, paste them or use the paperclip.
Normal chats keep extracted text and citations with the chat until deletion.
**Sources** shows how each excerpt was selected. Multi-section files use
in-memory BM25 and, when installed, multilingual MiniLM. Exact codes and
dates have priority. For files over 128 sections, BM25 covers all sections
and semantic ranking considers the top 64 keyword hits and 64 evenly spaced
samples. This can miss relevant text. Without MiniLM or with MERGEN_RECALL=off,
keyword search still works. Single sections bypass ranking and summaries
favor the beginning and end. The search index is discarded after each query.
The second pass rescores up to eight candidates per attachment using sentence
similarity when available, query coverage and exact identifiers. It downweights
headings that repeat the question. The Documents panel uses the same scorer
on up to eight candidates across the shared index. The extracted UTF-8 text
limit is 40 MiB per file. PDFs can contain up to 500 pages.
Run `python -X utf8 python/bench_rerank.py` with MiniLM installed to compare
first and second pass rankings on eight illustrative questions.
Use the separate Documents panel for shared indexing and unsaved questions.
Dictation runs locally for up to 60 seconds and inserts editable text.
Model selection affects the CLI default. Desktop conversations load qwen-fast.
When the NVIDIA memory check reports less than 2,900 MiB free at model load,
chat uses the CPU. Unload and reload the model to check again.
Quick access in Settings enables minimize-to-tray and Ctrl+Alt+M while running.
Read-aloud appears when WebView2 offers a matching local voice.

## Development

For a fresh clone, follow the [Windows setup guide](../README.md#build-on-windows)
first. To rebuild with the existing engine and cached Rust dependencies,
run these PowerShell commands from the project root. The packager uses Python with Pillow,
the x64 .NET Framework compiler and a pinned Microsoft WebView2 SDK, downloaded
on first use. The frontend build uses Node.js and npm. Close any active
engine session before running live tests.

    # Only for workspaces with the project-local MSVC toolchain
    if (Test-Path .tools\rust-msvc) { . .\scripts\Activate.ps1 }
    cargo build --release --offline --locked -p mergen-cli --example desktop_worker
    npm.cmd --prefix ui ci
    npm.cmd --prefix ui run build
    python ui/windows/build.py
    python -X utf8 python/check_desktop.py
    Set-Location ui
    node test-desktop.mjs

The Python integration test and desktop UI test use temporary history.
Set `$env:MERGEN_TEST_SEMANTIC = '1'` before running the Python tests to
include multilingual MiniLM checks with the installed model.
Pass `--live` to `node test-desktop.mjs` for questions in both languages.
The optional `--voice` check uses synthetic WAV fixtures in `target/desktop`.
It expects `tr-test.wav` with a Turkish greeting containing “Merhaba” and
`voice-test.wav` with an English sentence containing “local project”.
It supplies audio directly to the recorder and does not access a physical mic.
MERGEN.exe --smoke-test exercises the packaged window and model with
an isolated profile and writes target/desktop-test.txt. The web preview
remains a development harness with browser-local history and no privileged
desktop controls. Build its worker with cargo build --release --offline
--locked -p mergen-core --example ui_worker from the repository root,
then run npm.cmd --prefix ui start. Run npm.cmd --prefix ui test for the
browser checks. These tests require Chrome.
