<div align="center">
  <img src="ui/mark.svg" width="72" alt="">
  <h1>MERGEN</h1>
  <p><strong>A local Windows assistant for Turkish and English.</strong><br>
  Ask about your files, dictate a message, or pick up a conversation where you left off.</p>
  <p><strong>English</strong> &nbsp;·&nbsp; <a href="docs/README.tr.md">Türkçe</a></p>
  <p><a href="#try-a-conversation">Walkthrough</a> &nbsp;·&nbsp; <a href="#build-on-windows">Build on Windows</a> &nbsp;·&nbsp; <a href="#what-stays-on-your-pc">Privacy</a> &nbsp;·&nbsp; <a href="#developer-guide">Developer guide</a></p>
</div>

![MERGEN in English with chat, microphone, attachments and workspace controls](docs/images/home-en.png)

MERGEN runs **Qwen3 4B Instruct** through a local Ollama installation. Once the models are installed, turn Web off to work offline. The **TR / EN** switch changes the menus. MERGEN follows the language of each message, so you can switch languages mid-conversation.

**Web · Auto** is the desktop default. MERGEN uses local rules to detect factual or time-sensitive questions. Follow-ups, personal questions, code and text editing stay with the local model. Search can send the current question to DuckDuckGo, Bing, Wikipedia or Google News. Chat history, memory and files are excluded. If you reply “search for that”, your previous question is searched. When search finds nothing, the local model answers and the reply is marked unverified. Questions that need current facts are not guessed. Private chats and messages with attachments skip search. Choose **Web · Always** for eligible short questions or **Web · Off** before entering sensitive information. Expand sources below the answer to check the excerpts and links. MERGEN connects directly to up to five public HTTPS pages in parallel and extracts relevant passages. The local model compares up to three sources. Click a citation to inspect the evidence. Pages requiring scripts, logins or subscriptions may only have a search snippet, labeled separately. The last eligible non-live search with page text can be reused for three minutes. Regenerating bypasses this cache.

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
| Dictate a message | Choose **Settings → Microphone**, test the input, then use the microphone in chat. Stop within 60 seconds, edit the draft and send it. |
| Work with several files | Attach up to four files, each up to 40 MiB. Attach TXT, MD, CSV, DOCX, PDF, PNG, JPEG, WebP or BMP. Saved chats reuse their own search index. Deleting the chat removes the index. |
| Read scans and charts | MERGEN uses installed English and Turkish Windows OCR for scans and screenshots. It estimates the order of simple colored vertical bars in image files. Verify labels and numbers against the original. With Qwen3-VL installed, image attachments automatically use Vision. Check fine details and exact numbers against the original. |
| Find an earlier decision | Press **Ctrl + K** to search conversations, or group related chats in **Projects**. |
| Manage remembered details | Open **Personal memory** to review, edit or remove facts and toggle automatic capture. |
| Open a compact window | Enable **Quick access** in Settings, then press **Ctrl + Alt + M** while MERGEN is running. |
| Check performance | Open **Model manager** for hardware usage and response timing. When NVIDIA reports less than 2,900 MiB free at model load, desktop chat switches to the CPU. |

## Chat controls

- **Automatic routing** prepares qwen-fast in the background at launch. For ambiguous text tasks the local model assesses complexity. Reasoning uses qwen-chat when available and images use qwen-vision. One model stays resident at a time.
- **Hermes Agent** helps plan ambiguous Windows requests. Install once with `python scripts/setup_hermes.py` in the project root. Try “Can you show my username and computer name?” Review the plan before running it. Existing tool permissions still apply.
- Below a saved reply, select **Edit in new branch**, **Regenerate** or **Branch from here**. The original chat stays intact. Finish or clear any draft first.
- Add preferences, relationships and goals in **Personal memory**. Add short project notes in **Projects**. Notes apply to regular text chats in the project. Private chats skip personal and project context.
- Search **Sources** to highlight matches in the cited passages. Dictation uses Whisper Small when installed and falls back to Base when Small is absent.

## Screen, voice and tasks

Use **Screen** to select a visible Windows window. **Show me** highlights a suggested control. **Ask about image** analyzes the current window locally. Hide sensitive information before sharing the window. Visible pixels are not redacted. Try `Type "Ankara" into Search and click Go` with matching control labels. Review each action before execution. Shift-click the preview to choose a point. A changed target can require reselection.

**Voice chat** uses a local microphone, Whisper and Windows speech synthesis. Pause after speaking, interrupt replies by speaking again or use the stop button. **Voice guidance** in the screen panel directs the selected window. The chat's web and history settings apply to spoken chat.

Use **Tasks** to save a request or reuse supported successful Windows steps. Name a task Study and say `Run task Study`. Saved requests and steps are stored in plain text in the local WebView2 profile. Avoid saving secrets. Reminders run while the app is open. Only saved app launches support explicit opt-in auto-start. A delay of two minutes or more changes auto-start to a reminder.

## Tool permissions

Use **Settings → Tools and permissions** to allow, ask or block web, documents, microphone, clipboard, apps, terminal, Hermes and screen access. One-time prompts expire after two minutes. Removing a document from the index always requires confirmation.

Choose a folder to restrict new imports, attachments and reindexing to that folder and its descendants. Use **Attach** when a folder is set. Existing copies and model files remain available. The desktop policy does not apply to the CLI. App launches default to direct access. Closing a window, writing files and running a terminal query still require confirmation. Explicit blocks and the global pause take precedence.

## Ask in everyday language

In desktop chat without attachments, try “Create a folder called Projects on my desktop and open Notepad” or “Close Visual Studio Code”. The desktop app recognizes Turkish and English patterns for up to six steps. A failed or denied step stops the rest. Earlier changes remain in place. Only the current user message can initiate a request.

Launch requests use Windows AppsFolder, registered paths, local shortcuts and common installation directories. No executable picker is shown. Missing or ambiguous matches stop the launch. MERGEN checks whether the requested window closed and reports if the process is still running. It leaves save prompts alone. If a verified Epic Games Launcher is running without a main window, MERGEN offers a separate force-quit prompt with No selected by default. Force quitting can interrupt downloads or updates. Terminal requests are limited to hostname and whoami.

“Create an empty file on my desktop” produces New File.txt with a numbered suffix when necessary. “Delete it” immediately afterward shows the exact file for approval before sending it to the Windows Recycle Bin.

An explicit desktop location uses the Windows desktop directory and respects any configured folder boundary. Other paths are relative to the selected folder. File contents, directory listings and terminal results are excluded from chat history.

Press **Ctrl+Shift+X** or click the shield to stop active work and recording. The pause survives restarts and permission resets. Select **Enable tools** to resume. Resetting permissions clears the folder limit. Activity history shows the last 20 of up to 100 local records without prompts, file paths or clipboard contents. Private chats skip this log.

## Windows file manager

Choose a folder in **Settings → Tools and permissions**, then open **File manager**. Browse supported documents, filter by name, create folders and preview or create UTF-8 TXT, MD and CSV files up to 256 KiB. Copy documents up to 40 MiB or move and rename them within the selected folder. Enter targets relative to the selected root, for example `Archive/Notes.txt`. Create the parent folder first and keep the original extension.

Every write requires confirmation. Creation, copying and moving never overwrite existing files. Preview and edit UTF-8 text with a check for intervening changes. Supported documents on local fixed drives can be sent to the Windows Recycle Bin. Links and paths outside the selected folder are rejected. Confirmed changes persist on disk even in a private chat.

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
cargo build --release --locked -p mergen-cli --example desktop_worker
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

# Dictation / Dikte
python -m pip install numpy requests tqdm platformdirs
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
