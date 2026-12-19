<div align="center">
  <img src="ui/mark.svg" width="72" alt="">
  <h1>MERGEN</h1>
  <p><strong>A local Windows assistant for Turkish and English.</strong><br>
  Ask about your files, dictate a message, or pick up a conversation where you left off.</p>
  <p><strong>English</strong> &nbsp;·&nbsp; <a href="docs/README.tr.md">Türkçe</a></p>
  <p><a href="#try-a-conversation">Walkthrough</a> &nbsp;·&nbsp; <a href="#build-on-windows">Build on Windows</a> &nbsp;·&nbsp; <a href="#what-stays-on-your-pc">Privacy</a> &nbsp;·&nbsp; <a href="#developer-guide">Developer guide</a></p>
</div>

![MERGEN in English with chat, microphone, attachments and workspace controls](docs/images/home-en.png)

MERGEN runs **Qwen3 4B Instruct** through a local Ollama installation. Once the models are installed, chat, document questions and dictation work offline. The **TR / EN** switch changes the menus. MERGEN follows the language of each message, so you can switch languages mid-conversation.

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
| Dictate a message | Choose **Settings → Microphone**, test the input, then use the microphone in chat. Stop within 60 seconds, edit the draft and send it. |
| Work with several files | Attach up to four files, each up to 40 MiB. Supported formats are TXT, MD, CSV, DOCX and text-based PDF. Long documents use selected excerpts. Scans need OCR first. |
| Find an earlier decision | Press **Ctrl + K** to search conversations, or group related chats in **Projects**. |
| Manage remembered details | Open **Personal memory** to review, edit or remove facts and toggle automatic capture. |
| Open a compact window | Enable **Quick access** in Settings, then press **Ctrl + Alt + M** while MERGEN is running. |
| Check performance | Open **Model manager** for hardware usage and response timing. When NVIDIA reports less than 2,900 MiB free at model load, desktop chat switches to the CPU. |

## What stays on your PC

> [!IMPORTANT]
> Normal chats, extracted attachment text, personal memory and the shared document index are stored **unencrypted**. The default desktop folder is `data/sohbetler/`. Use **Private chat** for a conversation that should stay out of saved history and memory.

- **Chat attachments** stay with a saved conversation. Removing a file from the input stops using it for the next question. Deleting the chat removes its stored file text and citations.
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
