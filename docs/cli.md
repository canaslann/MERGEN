[MERGEN](../README.md) / [Desktop](../ui/README.md) / [CLI](cli.md) / [Engine](engine.md) / [Memory and search](memory.md)

# Command-line guide

The desktop app and CLI share a Rust core. Use `.\MERGEN.exe` for the desktop
app and `.\target\release\mergen.exe` for terminal commands. Run the examples
from the repository root. For the model used by the desktop app, follow the
[Windows build steps](../README.md#build-on-windows) first.

## Run locally

### Windows with a project-local toolchain

The project-local Rust MSVC toolchain, C++ build tools and Windows SDK live in
`.tools/` (ignored by Git). Python 3.11+ must be available as `python`.
Verify the tools, build debug and release binaries, and run all checks with:

```powershell
powershell -ExecutionPolicy Bypass -File .\setup.ps1
.\target\release\mergen.exe durum
```

This command uses the already installed tools and runs offline. It does not
download prerequisites on a fresh clone. To use Cargo directly in a new
PowerShell terminal, activate the local tools for that session:

```powershell
. .\scripts\Activate.ps1
cargo run --offline -p mergen-cli -- durum
```

Activation changes only the current process environment. No permanent system
PATH change or Python packages are required. The release executable is
`target/release/mergen.exe`.

### Standard Rust toolchain

Run these commands from the repository root with Rust 1.89+ and Cargo installed.
The workspace uses `serde_json` and, on Windows, `windows-sys`. After fetching
the versions pinned in `Cargo.lock` once, builds and ordinary tests run offline.

```powershell
cargo fetch --locked
cargo build --workspace --offline --locked
cargo run --offline -p mergen-cli -- durum
```

| Turkish | English | Result |
| --- | --- | --- |
| `yardım` | `help` | List commands |
| `durum` | `status` | Show core and model status |
| `sürüm` | `version` | Print the workspace version |

## Model Manager

Register an existing, nonempty local model file, then select it:

```powershell
.\target\release\mergen.exe model add my-model "C:\Models\my-model.gguf"
.\target\release\mergen.exe model list
.\target\release\mergen.exe model use my-model
.\target\release\mergen.exe model status
.\target\release\mergen.exe durum
```

Replace the example path with your own file. For inference, use [a supported local model](engine.md). Registration stores its absolute
path and leaves the weights in place. IDs are case-sensitive and accept
1–64 ASCII letters, digits, dots, underscores and hyphens. Quote paths with spaces.
An `available` file is readable and nonempty; its format and compatibility have
not been validated. Selection does not load a model or allocate GPU memory.

| Command | Turkish alias | Result |
| --- | --- | --- |
| `model list` | `model liste` | List records, file availability and active marker |
| `model add <id> <path>` | `model ekle <id> <path>` | Register a file without selecting it |
| `model use <id>` | `model seç <id>` / `model sec <id>` | Save an active selection |
| `model status [id]` | `model durum [id]` | Inspect a record, or the active selection |
| `model clear` | `model temizle` | Clear selection, keeping records and files |
| `model remove <id>` | `model sil <id>` | Remove a record and clear it if active; keep its file |
| `model test [id]` | `model sına [id]` / `model sina [id]` | Verify real load/unload in an owned local Ollama session |
| `model help` | `model yardım` | Show usage |

File status is refreshed on each inspection. If a selected file disappears or
becomes empty, the selection remains visible with that status; selecting an
unavailable file fails. Duplicate IDs and unknown IDs produce errors without
changing the registry. Exit codes are `0` for success, `1` for storage/validation
errors and `2` for incorrect command syntax.

### Storage

Records and the active ID persist in `%LOCALAPPDATA%\MERGEN\models.registry`
on Windows. Other systems use `$XDG_DATA_HOME/mergen`, or
`$HOME/.local/share/mergen`. Override the directory with `MERGEN_HOME`, preferably
an absolute path:

```powershell
$env:MERGEN_HOME = Join-Path $PWD 'data\model-manager'
.\target\release\mergen.exe model list
```

The registry uses a versioned UTF-8 format with escaped, tab-separated fields.
Writes use a temporary file followed by replacement; an OS file lock prevents
competing writers from losing changes. A busy registry returns an error and can
be retried. The `models.lock` file may remain on disk when unlocked; do not delete
it to release a lock. Corrupt or unsupported registries are reported and left
untouched. Empty read operations do not create storage. Help and version remain
available even when the registry is invalid.

## Local chat

### Interactive conversation

After registering qwen-fast, launch MERGEN.exe. For a private conversation,
choose Private chat in the sidebar. For the equivalent CLI session from the
project root, run the following in PowerShell. Add --gizli before qwen-fast
for a private session.

    $env:MERGEN_HOME = "$PWD/data/engine-test"
    $env:MERGEN_CHAT_HOME = "$PWD/data/sohbetler"
    $env:MERGEN_GPU_BACKEND = "vulkan"
    $env:OLLAMA_VULKAN = "true"
    $env:CUDA_VISIBLE_DEVICES = "-1"
    .\target\release\mergen.exe oturum qwen-fast

Normal sessions resume the last selected conversation. Each completed turn is
saved to a local, **unencrypted** SQLite file. The desktop app uses
`data/sohbetler/history.sqlite3`. Direct CLI sessions default to the
`sohbetler` subdirectory beside the model registry. Set `MERGEN_CHAT_HOME` to
change the storage directory. No history is saved for one-shot chat or GPU tests.
Private mode does not open the transcript database or load previous turns.
Terminal scrollback may still contain messages after closing or clearing a chat.

The session checks GPU residency, loads Qwen3 4B Instruct once and streams
each reply. Type a single line per turn. Local commands are never sent to the model.

Ask ordinary questions in Turkish or English, including when switching languages
between turns. For example, try “Geçen sefer hangi oteli seçmiştik?” or
“What did we decide last time?”. “Bu sohbeti özetle” requests a summary.
You can also say “Yeni bir sohbet başlatalım”, “Gizli moda geç”, “Show my
chats” or “What do you remember about me?”. These local actions recognize
complete phrases. Asking for a new chat in private mode keeps it private.
Say “Gizli moddan çık” or “Exit private mode” to start a new saved chat.
Deletion still requires explicit confirmation.

At an empty Windows prompt, press `/` to open the command menu immediately.
Type to filter by command or alias, move with ↑/↓ or Tab, press Enter to
apply, or Esc to dismiss. A slash inside a message stays part of the text.
For redirected input and small consoles, enter `/` on a line by itself for help.

| Command | Effect |
| --- | --- |
| `/durum` | Show retained turns and last response timing |
| `/yeni` | Start a fresh saved conversation, leaving private mode if active |
| `/geçmiş` | List saved chats with numbers and first-message previews |
| `/aç` | Choose a saved chat by number and resume it |
| `/oku` | Display the full saved transcript of the active chat |
| `/gizli` | Start an empty private chat without changing the last saved selection |
| `/otomatik` | Toggle automatic capture for normal chats. The setting persists. |
| `/hatırla` | Save a personal fact or update an existing label after confirmation |
| `/hafıza` | List personal facts, IDs and space used |
| `/unut` | Remove one personal fact by number after confirmation |
| `/sil` | Select a chat by number and type `sil` to confirm deletion |
| `/temizle` | Delete the current saved chat after confirmation, or clear private context |
| `/yardım` | List commands |
| `/çık` or `/cik` | Unload the model and close the owned service |

End of input also closes the session. The model receives recent complete exchanges.
The 2048-token context reserves 512 tokens for a reply and room
for message formatting. Input is budgeted conservatively by UTF-8 byte count
(up to 1504 bytes per message without personal memory). Older pairs leave the active context as needed
but remain available through `/oku` in saved chats.

### Local document questions

In a normal chat, use these commands with a local file. Paths with spaces
can be quoted. Relative paths start at the working directory.

| Command | Effect |
| --- | --- |
| `/belge ekle "C:\Notes\staj.md"` | Index or refresh a file |
| `/belge liste` | Show IDs and paths |
| `/belge ara teslim tarihi` | Print up to two ranked passages without generation |
| `/belge sor Teslim tarihi nedir?` | Answer from those passages with source numbers |
| `/belge sil 1` | Remove index entry 1 and keep the file |

Requires Python 3 with SQLite FTS5. Supports UTF-8 TXT, Markdown, CSV,
DOCX body text and optionally PDFs with pypdf installed under
`.tools/documents` (sibling of the engine directory). Windows OCR can read scans
with installed English or Turkish language support. PNG, JPEG, WebP and BMP
files up to 32 megapixels also require Pillow and NumPy. Nothing is downloaded
when opening a file. Limits are 40 MiB per file, 40 MiB of extracted UTF-8 text, 500 PDF
pages and 320 UTF-8 bytes per query. Use trusted local files. Install the
tested PDF reader from the repository root with
`python -m pip install --target .tools/documents pypdf==7.4.2`.

The index stores paths and extracted text in plain SQLite in
`documents.sqlite3` alongside history. All normal chats share the index.
It is a snapshot. Re-add changed files and remove obsolete entries explicitly,
even after deleting a chat or moving a file. Private mode blocks these commands.
These CLI document queries run independently of chat memory and stay out of the transcript. Direct attachments in normal desktop chats are saved with the conversation.
The optional recall worker shares its CPU encoder with documents. It indexes
up to eight passages per batch while idle, resumes after restarts and can
finish one batch on demand. Keyword search covers all imported text immediately.
Queries combine BM25 with multilingual cosine similarity using rank fusion.
Queries containing digits use lexical search only to avoid fuzzy code matches.
If the worker is disabled or unavailable, the CLI falls back to BM25.
Search scans stored vectors in batches of 512, so latency scales with index size.
Verify
generated claims with `/belge ara`. Run `python -X utf8 python/check_documents.py`
for an opt-in GPU smoke test with temporary data.

## Test

```powershell
cargo test --workspace --offline
python -m unittest discover -s python/tests -v
```

The Python checks use Python 3.11+ and its standard library. Without a debug
binary, the workspace checks still run and the CLI tests are marked as skipped.
Rebuild after changing Rust code to test the latest binary.
Model Manager tests use temporary directories and small fixture files, so they
do not need real model weights or modify your model registry.
