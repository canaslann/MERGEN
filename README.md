<div align="center">
  <img src="ui/mark.svg" width="72" alt="">
  <h1>MERGEN</h1>
  <p><strong>A local Windows assistant for Turkish and English.</strong><br>
  Ask about your files, dictate a message, or pick up a conversation where you left off.</p>
  <p><strong>English</strong> &nbsp;·&nbsp; <a href="docs/README.tr.md">Türkçe</a></p>
  <p><a href="#try-a-conversation">Walkthrough</a> &nbsp;·&nbsp; <a href="#build-on-windows">Build on Windows</a> &nbsp;·&nbsp; <a href="#what-stays-on-your-pc">Privacy</a> &nbsp;·&nbsp; <a href="#developer-guide">Developer guide</a></p>
</div>

![MERGEN home screen in English with the chat box, voice button, Screen and Tasks](docs/images/home-en.png)

MERGEN runs a local model through its own Ollama installation: **Qwen3.5 4B** when it is registered as `qwen-main`, otherwise **Qwen3 4B Instruct**. Once the models are installed, turn Web off to work offline. Menu language and the four themes (Black, Graphite, Petrol, Day) are under **Settings**. MERGEN follows the language of each message, so you can switch languages mid-conversation.

**Web · Auto** is the desktop default. MERGEN uses local rules to detect factual or time-sensitive questions. Follow-ups, personal questions, code and text editing stay with the local model. Search can send the current question to DuckDuckGo, Bing, Wikipedia or Google News. Exchange rates come from the Turkish central bank, or from the European Central Bank through [Frankfurter](https://frankfurter.dev/) when it is slow, weather from [Open-Meteo](https://open-meteo.com/) (CC BY 4.0) and software versions from [endoflife.date](https://endoflife.date/). These receive only the city or product name. Chat history, memory and files are excluded. If you reply “search for that”, your previous question is searched. When search finds nothing, the local model answers and the reply is marked unverified. Questions that need current facts are not guessed. Private chats and messages with attachments skip search. Choose **Web · Always** for eligible short questions or **Web · Off** before entering sensitive information. Expand sources below the answer to check the excerpts and links. MERGEN connects directly to up to five public HTTPS pages in parallel and extracts relevant passages. The local model compares up to three sources. Click a citation to inspect the evidence. Pages requiring scripts, logins or subscriptions may only have a search snippet, labeled separately. The last eligible non-live search with page text can be reused for three minutes. Regenerating bypasses this cache.

## Try a conversation

Already set up? Open **`MERGEN.exe`** in the project folder. If you just cloned the repository, [build the app first](#build-on-windows).

1. Drop a project note into the chat or choose it with the paperclip.
2. Ask **“Proje kodu nedir?”** and expand **Sources** to check the passage behind the answer.
3. Ask **“When is the project due?”** in the same chat. The file stays attached for follow-up questions.

<details>
<summary><strong>See the answer and its source</strong></summary>

![A Turkish answer about project code DENIZ-379 with the matching excerpt expanded](docs/images/sources.png)

</details>

| To do this | In MERGEN |
| --- | --- |
| Compare offers or revisions | Attach two to four documents and choose **Compare**. Filter by matching values, differences or unmatched entries. Select a cell to check the source. |
| Analyze a whole document | Attach files and select **Full document analysis** or **Summarize**. MERGEN scans all extracted text and combines selected passages. Expand numbered sources to check details. Press **Esc** to cancel. |
| Dictate a message | Choose **Settings → Microphone**, test the input, then use the microphone in chat. Words appear while you speak. Stop within 10 minutes, edit the draft and send it. |
| Work with several files | Attach up to four files, each up to 40 MiB. Attach TXT, MD, CSV, DOCX, PDF, PNG, JPEG, WebP or BMP. Saved chats reuse their own search index. Deleting the chat removes the index. |
| Read scans and charts | MERGEN uses installed English and Turkish Windows OCR for scans and screenshots. It estimates the order of simple colored vertical bars in image files. Verify labels and numbers against the original. With Qwen3-VL installed, image attachments automatically use Vision. Check fine details and exact numbers against the original. |
| See what it can do | Ask **“What can you do?”** The answer lists the built-in features and follows your current permissions. Ask about one area with “What can you do with files?” |
| Play music | Say **“Play Bohemian Rhapsody on Spotify”**. MERGEN starts the top result in the Spotify app and checks that it plays. Playlists and albums open as results for you to pick. |
| Find an earlier decision | Press **Ctrl + K** to search conversations, tools and commands, or group related chats in **Projects**. |
| Manage remembered details | Open **Personal memory** to review, edit or remove facts and toggle automatic capture. |
| Open a compact window | Enable **Quick access** in Settings, then press **Ctrl + Alt + M** while MERGEN is running. |
| Check performance | Open **Model manager** for hardware usage and response timing. When NVIDIA reports less than 2,900 MiB free at model load, desktop chat switches to the CPU. |

## Chat controls

- **Automatic routing** prepares qwen-fast in the background at launch. For ambiguous text tasks the local model assesses complexity. Reasoning uses qwen-chat when available and images use qwen-vision. One model stays resident at a time. With `qwen-main` registered, Qwen3.5 handles all three roles without reloading. If it cannot load, MERGEN uses the separate models.
- **Everyday requests** that no built-in rule recognizes go to the local model. It sees the names in your Desktop, Documents, Downloads, Pictures, Music and Videos folders and what MERGEN did recently, and proposes steps. MERGEN checks each step and runs it when you named the target. If it had to guess, it asks first and runs on “yes”. File contents are not part of this.
- The **Screen panel** picks controls with the model that is already loaded. Write a goal and press **Run**: MERGEN looks at the window, takes one step and looks again, up to 8 steps. It stops before buttons such as delete, send or pay unless your request asks for them.
- Below a saved reply, select **Edit in new branch**, **Regenerate** or **Branch from here**. The original chat stays intact. Finish or clear any draft first.
- Add preferences, relationships and goals in **Personal memory**. Add short project notes in **Projects**. Notes apply to regular text chats in the project. Private chats skip personal and project context.
- Search **Sources** to highlight matches in the cited passages. Turkish speech is recognized by [ufakzeka-kulak](https://huggingface.co/veripazari/ufakzeka-kulak) (Apache-2.0), English by [Nemotron 3.5 ASR](https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b) (OpenMDW-1.1). Both run locally.

## Screen, voice and tasks

Use **Screen** to select a visible Windows window. **Show me** highlights a suggested control. **Ask about image** analyzes the current window locally. Hide sensitive information before sharing the window. Visible pixels are not redacted. Try `Type "Ankara" into Search and click Go` with matching control labels. Review each action before execution. Shift-click the preview to choose a point. A changed target can require reselection.

**Voice chat** listens and speaks Turkish and English on this computer. MERGEN starts talking with the first sentence of its answer. Speak at any time to interrupt it, a cough or its own echo does not. The voice is [Supertonic 3](https://github.com/supertone-inc/supertonic) (OpenRAIL-M), with three male styles under **Settings → Microphone**. Without the local voice, Windows speech is used. A Bluetooth headset drops to phone quality while its microphone is open, so MERGEN prefers another microphone unless you choose one. **Voice guidance** in the screen panel directs the selected window. The chat's web and history settings apply to spoken chat.

Use **Tasks** to save a request or reuse supported successful Windows steps. Name a task Study and say `Run task Study`. Saved requests and steps are stored in plain text in the local WebView2 profile. Avoid saving secrets. Write `Remind me to drink water in 10 minutes` or `Remind me every day at 9am to take my vitamins` in a chat to set a reminder. While the window is not in front, Windows notifications report due reminders, finished analyses and long replies, and actions waiting for approval. They never quote your question, and private chats send none. **Quiet hours** in Settings hold them until the hours end, except approval requests, which expire. Closing the window leaves MERGEN in the tray, where reminders keep arriving. Right-click the icon to exit, or turn this off in Settings. **Start with Windows** is optional. Only saved app launches support explicit opt-in auto-start. A delay of two minutes or more changes auto-start to a reminder.

## Tool permissions

MERGEN acts on your requests directly by default. **Settings → Permissions** switches between **Act directly** and **Ask first**, and sets each tool (web, files, microphone, clipboard, apps, terminal, step planning, screen) to on, ask every time or off. In direct mode deleted files go to the Recycle Bin, edited files are backed up in `data/sohbetler/yedekler`, existing files are never overwritten, and “undo” reverses the last action.

Choose a folder to restrict new imports, attachments and reindexing to that folder and its descendants. Use **Attach** when a folder is set. Existing copies and model files remain available. The desktop policy does not apply to the CLI. With **Ask first**, closing a window, writing files and running a terminal query require confirmation. Explicit blocks and the global pause take precedence.

## Ask in everyday language

In desktop chat without attachments, try “Create a folder called Projects on my desktop and open Notepad” or “Close Visual Studio Code”. Common Turkish and English requests are recognized by local rules, the rest by the local model. A failed or denied step stops the rest. Earlier changes remain in place. Only the current user message can initiate a request.

Launch requests use Windows AppsFolder, registered paths, local shortcuts and common installation directories. Small typos are matched when one app clearly fits, otherwise MERGEN lists close names. Closing an app also ends its background process once no window is left, which can interrupt a download. Save prompts are always left to you. MERGEN also opens web sites, folders and Windows settings, changes the volume, controls media, arranges windows, takes screenshots, locks the PC, types into an app, and changes screen brightness and dark mode. Shutdown and restart wait 20 seconds, during which “cancel” stops them, and never force an app with unsaved work to close. Terminal requests are limited to hostname and whoami.

“Create an empty file on my desktop” produces New File.txt with a numbered suffix when necessary. “Delete the file you created” sends it to the Windows Recycle Bin, and “undo” brings it back. “Open the Recycle Bin” shows what is inside. Any file type and folders with content can be deleted this way, up to 4 GB and 20,000 items. The MERGEN folder itself is never touched. Emptying the Recycle Bin always asks first.

An explicit desktop location uses the Windows desktop directory and respects any configured folder boundary. Documents, Downloads, Pictures, Music and Videos work the same way. If you chose a folder limit, it applies. File contents, directory listings and terminal results are excluded from chat history.

Press **Ctrl+Shift+X** or the stop button to end active work and recording. The shortcut works in every program and can be changed in Settings. The pause survives restarts and permission resets. Select **Turn tools on** to resume. Resetting permissions clears the folder limit. Activity history shows the last 20 of up to 100 local records without prompts, file paths or clipboard contents. Private chats skip this log.

## Windows file manager

Open **Files** and pick Desktop, Documents, Downloads, Pictures, Music or Videos. A folder limit set in **Permissions** replaces them. Browse supported documents, filter by name, create folders and preview or create UTF-8 TXT, MD and CSV files up to 256 KiB. Copy documents up to 40 MiB or move and rename them within the selected folder. Enter targets relative to the selected root, for example `Archive/Notes.txt`. Create the parent folder first and keep the original extension.

Writes run directly unless **Ask first** is on. Creation, copying and moving never overwrite existing files. Preview and edit UTF-8 text with a check for intervening changes. Supported documents on local fixed drives can be sent to the Windows Recycle Bin. Links and paths outside the selected folder are rejected. Confirmed changes persist on disk even in a private chat.

## What stays on your PC

> [!IMPORTANT]
> Normal chats, resized image attachments, extracted text, personal memory and the shared document index are stored **unencrypted**. The default desktop folder is `data/sohbetler/`. Use **Private chat** for a conversation that should stay out of saved history and memory.

- **Chat attachments** stay with a saved conversation. Removing a file from the input stops using it for the next question. Deleting the chat removes its stored images, file text and citations. Separate branches retain their own copies.
- **Documents** creates a separate, shared index. Remove indexed files there. Deleting a chat also leaves separately saved **Personal memory** entries in place.
- **Private chat** skips saved history, personal memory and the shared document index. Direct attachments stay in that session. Dictation audio is processed locally.
- **Preferences and projects** live in `%LOCALAPPDATA%\MERGEN\profile`. Projects organize chats and share the same memory.

## Build on Windows

The repository contains source code. The Windows executable, model weights and personal data are excluded from Git. The first build needs an internet connection for dependencies, the WebView2 SDK, Ollama and the model. The engine and chat model downloads total about **4 GB** before extraction.

Use **Windows x64** with Git, Rust 1.89+ (MSVC), Visual Studio C++ Build Tools and Windows SDK, Python 3.11+ with pip, Node.js with npm, `curl.exe`, .NET Framework 4.8 and the WebView2 Runtime. Run these commands in a Developer PowerShell with `python` on PATH.

### 1. Build the app and install the local model

```powershell
git clone https://github.com/canaslann/MERGEN.git
Set-Location MERGEN
python -m pip install Pillow
cargo build --release --locked -p mergen-cli
cargo build --release --locked -p mergen-cli --bin desktop_worker
npm.cmd --prefix ui ci
npm.cmd --prefix ui run build
python scripts/setup_engine.py --with-instruct
python ui/windows/build.py
```

### 2. Register the model once and launch

The desktop worker reads its registry from `data/engine-test`. The CLI command below registers the downloaded file under the ID `qwen-fast`.

```powershell
$env:MERGEN_HOME = Join-Path $PWD 'data\engine-test'
$model = Get-Content .tools\ollama\instruct-model.json -Raw -Encoding UTF8 | ConvertFrom-Json
.\target\release\mergen.exe model add qwen-fast "$($model.path)"
.\MERGEN.exe
```

On later launches, double-click `MERGEN.exe` in the repository root. Keep it alongside `.tools` and `data`. The executable under `target/release` is the CLI.

### 3. Enable optional features

Choose the blocks you need. Use the same Python installation that the app will find on PATH. The worker runs Python in isolated mode, so packages installed only in the user site are unavailable.

```powershell
# Qwen3.5: chat, thinking and images in one model / Sohbet, düşünme ve görsel tek modelde (3.3 GB)
$env:MERGEN_HOME = Join-Path $PWD 'data\engine-test'
python scripts/setup_engine.py --with-main
$main = Get-Content .tools\ollama\qwen35-model.json -Raw -Encoding UTF8 | ConvertFrom-Json
.\target\release\mergen.exe model add qwen-main "$($main.path)"

# Thinking + Vision / Düşünme ve Görsel
$env:MERGEN_HOME = Join-Path $PWD 'data\engine-test'
python scripts/setup_engine.py --with-chat
$chat = Get-Content .tools\ollama\chat-model.json -Raw -Encoding UTF8 | ConvertFrom-Json
.\target\release\mergen.exe model add qwen-chat "$($chat.path)"
python -m pip install numpy Pillow
python scripts/setup_vision.py
$vision = Get-Content .tools\ollama\vision-model.json -Raw -Encoding UTF8 | ConvertFrom-Json
.\target\release\mergen.exe model add qwen-vision "$($vision.path)"

# PDF
python -m pip install --target .tools/documents pypdf==7.4.2

# Voice and dictation, 670 MB download / Ses ve dikte, 670 MB indirme
python -m pip install numpy
python scripts/setup_voice.py

# Semantic search / Anlamsal arama
python -m pip install numpy onnxruntime tokenizers
python scripts/setup_recall.py
```

## Developer guide

| Guide | What it covers |
| --- | --- |
| [Desktop app](ui/README.md) | React and TypeScript UI, Windows packaging, shortcuts and desktop tests |
| [Command line](docs/cli.md) | Bilingual commands, model registry, interactive chat and document indexing |
| [Engine](docs/engine.md) | Rust runtime, model lifecycle, GPU checks and troubleshooting |
| [Memory and search](docs/memory.md) | Automatic capture, corrections, retrieval, summaries and privacy controls |

Run the core checks from the repository root. The debug build lets Python exercise the compiled CLI.

```powershell
cargo build --workspace --locked
cargo test --workspace --locked
python -X utf8 -m unittest discover -s python/tests
```

For a desktop integration test, close any running MERGEN session and run `python -X utf8 python/check_desktop.py`. It uses a temporary chat directory and the installed model.
