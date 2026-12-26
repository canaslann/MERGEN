# MERGEN UI

[Windows setup](../README.md#build-on-windows) · [Windows kurulumu](../docs/README.tr.md#kurulum)

**Türkçe** — Proje klasöründeki `MERGEN.exe` dosyasına çift tıkla. Sol alttaki
**Ayarlar** menüsünden arayüz dilini, temayı (Siyah, Grafit, Petrol, Gündüz),
mikrofonunu ve görünen adını seçebilirsin. **Ctrl+K** sohbetleri, araçları ve komutları açar. MERGEN her mesajın dilini ayrı
değerlendirir. Enter ile gönder, Shift+Enter ile yeni satır ekle.
Uygulamadan çıkmak için pencereyi kapat. Model dosyalarına erişebilmesi için
`MERGEN.exe` dosyasını proje klasöründe tut.

**English** — Double-click `MERGEN.exe` in the project root. Open **Settings** at
the bottom left to choose the menu language, theme (Black, Graphite, Petrol, Day),
display name and microphone. MERGEN follows each
message's language automatically. Enter sends, Shift+Enter inserts a line
break and Ctrl+K finds chats, tools and commands. Close the window to exit.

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
  40 MiB olan dört TXT, MD, CSV, DOCX, PDF, PNG, JPEG, WebP veya BMP ekleyebilirsin.
  Windows OCR taranmış sayfalardan ve görsellerden metin çıkarır.
  Basit renkli sütun grafiklerini görsel olarak eklediğinde sütunların tahmini boy sırasını görebilirsin.
  Kayıtlı sohbetlerde ekin arama dizini de saklanır. Gizli sohbetlerde dizin diske yazılmaz.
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
  Tek bölümlü ekler doğrudan kullanılır.
  Arama sonucundaki ilk sekiz aday, soru ile cümlelerin benzerliğine,
  anahtar sözcüklere ve tam kod eşleşmelerine göre yeniden sıralanır.
  Soruyu tekrarlayan başlıklar daha düşük puan alır. Her dosyadan en
  fazla 40 MiB UTF-8 metin çıkarılabilir. PDF sınırı 500 sayfadır.
- **Tam belge analizi** için dosya ekle, seçeneği açıp sorunu gönder veya
  **Özetle** ile bir taslak oluştur. İlerlemeyi sohbetten izleyebilirsin.
  Esc veya durdurma düğmesi işlemi iptal eder ve taslağı geri getirir.
  Çıkarılan metnin tamamı taranır. Başlıklar ve metin sırası kullanılarak
  dosya başına en fazla 16 bölümden örnekler seçilir ve en fazla dört
  kaynak grubu halinde birleştirilir. Özet ayrıntıları atlayabilir.
  Numaralı kaynaklardan birini seçip ilgili bölümü açarak metni kontrol et.
  Aynı kayıtlı sohbette aynı eklerle aynı soruyu tekrar gönderirsen
  kaydedilen analiz kullanılır. Gizli sohbetler bu kayıtlara erişmez.
- **Karşılaştır** seçeneği iki ila dört ekle görünür. Hazır soruyu gönderebilir
  veya karşılaştırılacak konuyu yazabilirsin. Bir hücreye tıklayarak metnin
  kaynağını kontrol et. Her dosyada en fazla 48 aday seçilir. Tabloda öncelikli
  20 satır ve gerekirse henüz gösterilmeyen dosyalardan birer satır yer alır.
  Farklı yazılan eşdeğer değerler farklı görünebilir. Eşleşme bulunamaması
  ilgili bilginin belgede olmadığı anlamına gelmez.
- **Ayarlar → Mikrofonu dene** aygıt adlarını ve ses düzeyini gösterir.
  Sohbet kutusundaki mikrofonla en fazla 10 dakika dikte yapabilirsin. Sözler konuşurken görünür.
  **Ctrl + Shift + Space** kaydı başlatır veya durdurur. **Esc** iptal eder.
  Duraklatılan süre sınıra dahil edilmez. MERGEN Türkçe ve İngilizce arasında
  otomatik seçim yapar. Ses yerel olarak işlenir ve metin imlecin olduğu
  yere eklenir. Göndermeden önce düzenleyebilir veya son dikteyi geri alabilirsin.
- **Model yöneticisi** kayıtlı modelleri ve bellek durumunu gösterir.
  Açılışta qwen-fast arka planda hazırlanır. MERGEN metinlerde qwen-fast veya qwen-chat, görsellerde qwen-vision kullanır.
  Yükleme sırasında 2.900 MiB boş ekran kartı belleği yoksa sohbet için işlemci kullanılır.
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
keyword search still works. Single sections bypass ranking.
Saved chats store a compressed BM25 index with the extracted text and reuse
MiniLM vectors for the fixed sample when available. Additional keyword hits
are encoded on demand. Deleting the chat removes these snapshots. Private
chats and unsaved turns build no persistent attachment index.

Windows OCR uses installed Turkish and English recognizers on pages with
no text or very little text and embedded images. Standalone images require
Pillow and NumPy and are limited to 32 megapixels. With Vision installed, saved chats keep a JPEG copy up to 768 pixels on its longest side for follow-up questions. Private attachments stay in the session. In simple colored vertical bar charts with a shared
baseline, the app estimates height order and associates nearby OCR labels.
Check these against the original. When installed, Qwen3-VL also processes image pixels. Scanned PDFs still use OCR.
The second pass rescores up to eight candidates per attachment using sentence
similarity when available, query coverage and exact identifiers. It downweights
headings that repeat the question. The Documents panel uses the same scorer
on up to eight candidates across the shared index. The extracted UTF-8 text
limit is 40 MiB per file. PDFs can contain up to 500 pages.
Run `python -X utf8 python/bench_rerank.py` with MiniLM installed to compare
first and second pass rankings on eight illustrative questions.

**Full document analysis** scans all extracted text. Toggle it before sending
a question or choose **Summarize** to draft a request. The scan uses headings
and document order to divide each file into up to 16 sections. It selects
representative sentences and combines them into up to four citation groups
across all files, using the local model for intermediate summaries as needed.
The model receives condensed evidence and may miss details. Select a numbered
source and expand a section to inspect its original passage. Progress is an
estimate by stage. Stop or Esc restores the draft. Repeating an identical
analysis on the same ordered attachments in a saved chat reuses the stored
answer. Private and unsaved requests bypass this cache.

**Compare** works with two to four chat attachments. Send the suggested
question or specify a focus. MERGEN scans each file, keeps up to 48 candidate
entries per file and aligns known bilingual labels, repeated text and related
passages. Semantic pairing uses the optional MiniLM model. The table shows
the top 20 rows plus a row for any file otherwise unrepresented. Select a
cell to see the extracted passage. A missing match does not establish absence.
Values are compared as written, without currency, unit or date conversion.
The default summary for labeled fields quotes table values directly. Custom
questions and free text use selected passages and the local chat model.
Use the separate Documents panel for shared indexing and unsaved questions.
Dictation runs locally for up to 10 minutes and shows the words while you speak.
Use **Ctrl + Shift + Space** to start or finish and **Esc** to cancel.
Pause and resume from the composer. Turkish and English are recognized
independently of the menus. Check the draft before sending. Undo restores
the previous draft.
The desktop prepares qwen-fast on startup and automatically selects qwen-fast or qwen-chat per task.
Image attachments use qwen-vision. Model switches can take several seconds.
Project notes are bounded to about 316 UTF-8 bytes combined and may be shortened
when the context is full. They only apply to regular text chats.
When the NVIDIA memory check reports less than 2,900 MiB free at model load,
chat uses the CPU.
Quick access in Settings enables minimize-to-tray and Ctrl+Alt+M while running.
Read-aloud uses the local voice and falls back to a Windows voice.
Speech runs in a second worker, so it continues while the model writes.

## Development

For a fresh clone, follow the [Windows setup guide](../README.md#build-on-windows)
first. To rebuild with the existing engine and cached Rust dependencies,
run these PowerShell commands from the project root. The packager uses Python with Pillow,
the x64 .NET Framework compiler and a pinned Microsoft WebView2 SDK, downloaded
on first use. The frontend build uses Node.js and npm. Close any active
engine session before running live tests.

    # Only for workspaces with the project-local MSVC toolchain
    if (Test-Path .tools\rust-msvc) { . .\scripts\Activate.ps1 }
    cargo build --release --offline --locked -p mergen-cli --bin desktop_worker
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
Run `node test-desktop.mjs --analysis` separately for full analysis, source
navigation, saved results and multi-section tests.
Use `node test-desktop.mjs --compare` for the bilingual comparison table,
filters, evidence view and saved results.
From the repository root, run `python -X utf8 python/check_full_document.py`
to verify intermediate summaries and progress on a synthetic 16-section file.
Close MERGEN and run `python -X utf8 python/check_speech.py` for recognition, turn taking,
interruption, dictation and a whole spoken exchange. It speaks the test questions itself
and never opens a microphone. `node test-voice.mjs` checks the voice interface alone.
MERGEN.exe --smoke-test exercises the packaged window and model with
an isolated profile and writes target/desktop-test.txt. The web preview
remains a development harness with browser-local history and no privileged
desktop controls. Build its worker with cargo build --release --offline
--locked -p mergen-core --example ui_worker from the repository root,
then run npm.cmd --prefix ui start. Run npm.cmd --prefix ui test for the
browser checks. These tests require Chrome.

### Image performance

On Windows the desktop worker uses the bundled offline llama-server for
Qwen3-VL. Its single slot can reuse the matching image prefix across follow-ups.
The default limits image processing to 576 tokens per image. For small text or
exact locations, enable **High detail** (**Yüksek ayrıntı**) to use the regular
Ollama path. Switching paths reloads the model. The regular path also serves
as a fallback when the fast runner is unavailable. The same 768-pixel
attachment copy is used for both modes.

Run `python -X utf8 python/check_image_speed.py` from the repository root to
time a cold image question, a follow-up and a changed image with a temporary
history. Timings include model loading but log file extraction separately.

### Desktop web search

The composer defaults to Auto. The desktop worker checks eligibility in
`desktop/web.rs` before passing the current question to `python/web_search.py`.
Rebuild the worker after editing the embedded helper. Run
`node test-desktop.mjs --web` after building the UI and worker for a live
public search and saved-source check. Python search tests use mocked responses.


### Windows actions

The current typed message is parsed in src/intent.ts. Windows actions are executed serially in src/chat.ts. The desktop worker checks each operation and rechecks the permitted root. DesktopApps.cs resolves application names on the host. SystemActions.cs holds the fixed computer actions, such as volume, settings pages and screenshots. By default requests run without a question. The confirm policy critical asks before changes. Deletions go to the Recycle Bin, edits keep a copy in yedekler under the chat folder, and nothing is overwritten. Recycle.cs is compiled beside the worker by windows/build.py and bundled with the release.

Run node --experimental-strip-types test-intent.mjs, node test-actions.mjs and node test-desktop.mjs from ui. test-actions.mjs needs only the built worker, no browser or model. The latter uses an isolated desktop directory and a simulated app host. From the repository root run python -X utf8 python/check_permissions.py after building the worker. Add --recycle after packaging to exercise the Windows Recycle Bin with a disposable file. CheckApps.cs, DesktopApps.cs and SystemActions.cs compile together as a separate Windows test executable with Microsoft.CSharp.dll. Use an empty output directory for the transparent window fixture.

### Desktop assistant checks

Build the Rust desktop worker and UI, then run `python ui/windows/build.py` from the root to compile and bundle the helper. The helper must be beside the worker. The app expects the project's local models. Run each model test separately.

- `python python/check_assistant.py` checks a disposable WinForms target, expired screen content, confirmation, rejection and pause.
- In `ui`, `node test-assistant.mjs` drives the desktop protocol with Chrome, a temporary profile, a simulated app launcher and a real Windows helper. Add `--model` to exercise control choice, visual inference and chat. The app launcher stays simulated.
- `node test-screen.mjs` gives the installed model a goal in a real File Explorer window on a temporary folder. `node test-tasks.mjs` checks reminders, notices, quiet hours, the tray and the stop shortcut without a model. `node test-reminders.mjs` checks the sentences in `tests/reminders.txt`. `MERGEN.exe --smoke-test --tray` starts the packaged app hidden and checks that reminders still arrive. `python python/check_screen.py` measures control and step choice.
- `node test-desktop.mjs` checks the rest of the desktop UI. Run `MERGEN.exe --smoke-test` from the root for the packaged WebView2 check. Add `--recovery` to crash the page and the browser process on purpose.

Window operations rely on Windows UI Automation and PrintWindow. Protected or minimized windows, elevated processes, and applications with custom rendering can provide incomplete controls or images. A successful invoke does not establish the semantic outcome of a click. The assistant refreshes the window and flags uncertain outcomes for review.
