# MERGEN

MERGEN is a personal AI assistant in early development. The current Rust CLI
supports local commands and a Model Manager for registering local model files,
inspecting their availability and saving an active selection. The core also
provides a process-local load/unload lifecycle with an injectable engine interface,
tested with a fake engine and an optional, isolated local Ollama adapter.
The CLI supports single-message chat and streaming conversations with local Ollama models.

## Project layout

- `crates/mergen-core` parses and handles commands independently of the interface.
- `crates/mergen-core/src/model_manager.rs` owns model records and persistence.
- `crates/mergen-core/src/model_runtime.rs` owns the engine interface and runtime lifecycle.
- `crates/mergen-core/tests/model_runtime.rs` exercises the lifecycle with a fake engine.
- `crates/mergen-core/src/ollama_engine.rs` owns an isolated Ollama service and verifies model residency.
- `crates/mergen-core/src/history.rs` stores local conversations in SQLite.
- `crates/mergen-cli` reads terminal arguments and prints the core's response.
- `python/tests` checks the workspace and tests the compiled CLI as a user would.

## Run locally

### Windows setup on this computer

The project-local Rust MSVC toolchain, C++ build tools and Windows SDK live in
`.tools/` (ignored by Git). Python 3.11+ must be available as `python`.
Verify the tools, build debug and release binaries, and run all checks with:

```powershell
powershell -ExecutionPolicy Bypass -File .\setup.ps1
.\mergen.cmd durum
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
`target/release/mergen.exe`; `mergen.cmd` forwards arguments to it.

### Other environments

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
.\mergen.cmd model add my-model "C:\Models\my-model.gguf"
.\mergen.cmd model list
.\mergen.cmd model use my-model
.\mergen.cmd model status
.\mergen.cmd durum
```

Replace the example path with your own file. Registration stores its absolute
path; it does not copy or download weights. IDs are case-sensitive and accept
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
.\mergen.cmd model list
```

The registry uses a versioned UTF-8 format with escaped, tab-separated fields.
Writes use a temporary file followed by replacement; an OS file lock prevents
competing writers from losing changes. A busy registry returns an error and can
be retried. The `models.lock` file may remain on disk when unlocked; do not delete
it to release a lock. Corrupt or unsupported registries are reported and left
untouched. Empty read operations do not create storage. Help and version remain
available even when the registry is invalid.

### Runtime lifecycle (core API)

`ModelEngine` defines `load(&ModelRecord)` and `unload(&mut LoadedModel)`.
Its associated `LoadedModel` handle owns the resources and must release them
when dropped. An engine must clean up partial allocations if loading fails;
a failed unload must leave its handle safe to retry or drop.

`ModelRuntime::new(engine)` starts in `NotLoaded`. Use the same runtime instance
for a session:

```rust,ignore
use mergen_core::model_runtime::ModelRuntime;

let mut runtime = ModelRuntime::new(engine); // Inject a ModelEngine implementation.
runtime.load_with_observer(&manager, None, |state| println!("{state:?}"))?;
println!("{:?}", runtime.state());
runtime.unload()?;
```

`load(&manager, None)` loads the saved active selection; `Some("my-model")`
loads an explicit record without changing that selection. Loading rechecks file
availability before calling the engine. Calls are synchronous and require
exclusive access to the runtime. `load_with_observer` reports each state change,
including `Loading` before the engine call; observers must not panic. Background
execution and cancellation are not implemented in this stage.

| State | Meaning |
| --- | --- |
| `NotLoaded` (yüklenmedi) | No model handle is held |
| `Loading` (yükleniyor) | The engine is being asked to load a model |
| `Ready` (hazır) | The engine returned a model handle successfully |
| `Error` (hata) | Validation, loading or unloading failed; includes operation, model ID when known, and message |

A successful load follows `NotLoaded → Loading → Ready`; an engine load failure
ends in `Error` and can be retried. Validation errors go directly to `Error`
without calling the engine. Repeated loading of the same ready record is a no-op.
To switch models, successfully unload the current one first. Rejected load
requests while a handle is held preserve the current runtime state and return
an error to the caller.

Successful unload returns to `NotLoaded`; repeated unload is a no-op. Unloading
also clears a load error. Failed unload sets `Error` and retains the handle for
retry, blocking further loads until it is released. `loaded_model()` identifies
any retained handle even in this error state. Dropping the runtime drops its
handle before its engine, including after an unload failure.

Runtime state is never written to the registry. A new runtime starts unloaded
even when an active selection is saved. Selecting, clearing or removing registry
entries does not change an existing runtime; it retains the exact record it
loaded until unload. Unload works even if the registry or model file disappears.
Neither load nor unload changes the registry, selection or model files.

The interactive `oturum` command keeps one engine session until exit.
Ordinary registry commands report `Runtime: not loaded`. The `model test`
command owns a real engine session only for its load/unload check, then closes it.
The fake engine exists only in tests and its `Ready` state does not validate real
model weights. Normal interactive conversations persist locally. Private ones last only for the current session.

Run just the fake-engine lifecycle tests, with no downloads or real weights:

```powershell
cargo test -p mergen-core --test model_runtime --offline --locked
```

### Optional real-engine installation (Windows x64)

Explicitly install a project-local Ollama **v0.35.0** with Python 3.11+ and
Windows `curl.exe`. The default installs only the engine:

```powershell
python scripts/setup_engine.py
```

The engine archive is approximately **1.46 GB**. To additionally install the
**398 MB Qwen2.5 0.5B Q4_K_M** test model when ready, run:

```powershell
python scripts/setup_engine.py --with-model
```

The engine and test model total approximately **1.86 GB**, plus small metadata files.
For local chat, cache Qwen3 4B Q4_K_M (about 2.5 GB extra)
with the following command. It verifies existing files and resumes partial
downloads. This does not register or select a model.

```powershell
python scripts/setup_engine.py --with-model --with-chat
```

Keep the ignored `.tools` directory on this computer. It contains the local
toolchain, Cargo cache, Ollama and weights. A Git clone alone omits these.
After changing Rust dependencies, run `cargo fetch --locked` with the local
tools activated while connected. Check cache completeness with
`cargo fetch --offline --locked`.

Extraction requires additional disk space. A previously downloaded archive may
be placed at `.tools/ollama/downloads/ollama-windows-amd64.zip`; it is accepted
only if its SHA-256 matches the pinned release. This is a standalone copy, never
a shared installation. Incomplete model downloads can resume on a later run.
Downloads are resumable, use the official GitHub/Ollama registry endpoints,
and are verified against pinned SHA-256 digests before installation. The installer
does not start a service or change global PATH/settings. It keeps all files under
`.tools/ollama`, including its own model store, and does not use other projects.
Do not run concurrent installers against the same directory.

After installing the test model and building with `setup.ps1`, run the repeatable
real-engine load/unload check:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\Test-Engine.ps1
```

Add `-ChatModel` to run the same check with Qwen3 4B as `qwen-chat`.
The default registers `qwen-test` in the separate project-local `data/engine-test`
registry, loads it, verifies it appears in Ollama's `/api/ps`, unloads it, and
verifies it disappears. Expect `NotLoaded → Loading → Ready → NotLoaded`.
It uses a 2048-token context and the configured local hardware for a lifecycle
test. It generates no text and does not alter the ordinary active selection.

For a record in your regular registry, use `mergen model test <id>` (omit the ID
to use the saved active selection). The record's path must refer to the exact
weight blob in this installation's local Ollama manifest. Arbitrary GGUF import
and automatic downloads during runtime are not implemented.

`MERGEN_ENGINE_HOME` overrides the installation directory. `mergen.cmd` defaults
it to this project's `.tools/ollama`; direct binary invocations default to
`.tools/ollama` relative to the working directory. Empty overrides are rejected.
The engine binds an OS-assigned loopback port, uses its own profile and model
directory, and rejects a second session via a file lock. It never attaches to
an existing Ollama service. The client uses only local load/unload/status APIs.

On Windows, the engine and its descendants belong to a kill-on-close Job Object.
Normal unload checks backend state before success; a failed unload retains the
handle for retry. Dropping an unreleased handle attempts unload and terminates
the owned process tree if cleanup fails. Dropping the engine session closes its
service. A transport failure that forces termination requires a new engine
instance. Startup timeout is 30 seconds; a load request allows up to 180 seconds.
See `.tools/ollama/service.log` if startup or loading fails.

The real-engine integration tests are opt-in and never install anything themselves.
With only the engine installed, verify service startup/shutdown without loading
a model:

```powershell
. .\scripts\Activate.ps1
cargo test -p mergen-core --test real_ollama installed_engine_starts_and_stops_without_loading_a_model --offline --locked -- --ignored --nocapture
```

After installing the model, run both service and model lifecycle checks:

```powershell
. .\scripts\Activate.ps1
cargo test -p mergen-core --test real_ollama --offline --locked -- --ignored --nocapture
```

Upstream references: [Ollama release](https://github.com/ollama/ollama/releases/tag/v0.35.0),
[test model](https://ollama.com/library/qwen2.5:0.5b),
[load/unload API](https://docs.ollama.com/api/generate),
[running-model list](https://docs.ollama.com/api/ps).

## Local chat

### Interactive conversation

After registering `qwen-fast` with the GPU test below, double-click
`sohbet.cmd` or run `.\sohbet.cmd` from the project root. This uses the same
project-local registry and Vulkan settings as the GPU test. For an Instruct
model in your own registry, run `.\mergen.cmd oturum [model-id]` (alias
`session`). Omit the ID for the active selection. To start privately,
double-click `gizli-sohbet.cmd`, run `.\sohbet.cmd --gizli`, or use
`mergen oturum --gizli [model-id]`.

Normal sessions resume the last selected conversation. Each completed turn is
saved to a local, **unencrypted** SQLite file. The launcher uses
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

### Automatic search in past conversations

For a fresh installation, install `numpy`, `onnxruntime` and `tokenizers` in
the Python environment available to `python -I`. Run
`python scripts/setup_recall.py` once to download and verify the pinned
[multilingual MiniLM encoder](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2)
and tokenizer (about 128 MB in `.tools/recall`). No downloads occur during chat.
The optional worker runs on the CPU while the chat model uses the GPU.
Set `MERGEN_RECALL=off` to skip the worker. Missing components leave ordinary
chat and automatic profile capture available.

Normal chats index saved turns in the same unencrypted SQLite file. Newest
turns are indexed first. Results may be incomplete while indexing. Even a
fresh normal chat can retrieve one relevant older user passage. A source
marker such as `↳ Sohbet #3` identifies the chat used. Summaries use selected
passages from both speakers and may omit details. Matches are estimates and
can miss relevant messages or select the wrong one. Private and explicitly
unsaved turns skip retrieval and indexing. Deleting a chat removes its index.
Run `python -X utf8 python/bench_recall.py` for a GPU check with temporary
sample conversations, including cross-language search and privacy checks.

The CPU worker automatically builds extractive summaries in the background.
It selects up to three diverse passages per block of 24 turn IDs in each chat,
favoring decisions and goals. SQLite stores references to the original turns.
Summary requests combine these references with recent turns. Updating a fact
invalidates affected references. Deleting a chat also removes its summaries.

### Personal memory

Automatic capture is on by default in normal interactive chats. After a
successful reply, simple statements such as “Projemin adı Kuzey” or
“My project is now called Atlas” can update the profile directly.
Other eligible messages are queued by turn ID. After 400 ms of idle time at
the input prompt, the same local model checks them for a name, preferred
form of address, project, occupation, employer, response language or style,
tools, interests and long-term goals. The extractor reads only the original
user message. Only short values grounded in the message are accepted. Extraction
can miss or misinterpret details, especially in mixed or hypothetical messages.

Submitting input interrupts a running extraction request. The model stays
loaded. An in-flight GPU operation can still add latency. The CPU indexer
yields between batches and starts catching up during model load. Explicit
recall may index one batch on demand. Idle capture resumes oldest first.
Newer direct edits and removals take priority over pending analysis.
Normal shutdown allows up to three seconds for pending extraction, then
unfinished work resumes in a later normal session. The queue uses the
local history database. Deleting a conversation removes its queued work.
Private sessions skip this queue. Disabling capture clears pending work.

MERGEN announces changed fields at a prompt boundary. Inspect them with `/hafıza` or remove
individual entries with `/unut`. Type `/otomatik` to stop future automatic
writes to the profile across restarts. History search remains independent.
Previously saved information still applies. To pin
or correct a value, choose `/hatırla` and enter the same label followed by
its value. Automatic capture does not overwrite manually saved entries.

Repeated confirmations reinforce one entry. Capitalization, spacing and
common Turkish/English names for the reply language are normalized.
New affirmative values replace single-valued fields. Tools and interests
can accumulate, with explicit switches such as “Rust yerine Go kullanıyorum”
replacing the named item. Explicit retractions like “I no longer use Rust”
or “Geçen ay Acme'den ayrıldım” can retire a matching automatic value.
Inactive entries are kept for inspection and removal but excluded from the
active profile. A later affirmative statement can reactivate a field.
If an existing project is active, “I'm working on a new project called Orion”
can prompt a clarification. Answer “Both” or “Replace it”, or “İkisi de” or
“Yerini alıyor”, in the next message. This choice expires when the chat changes.
Indirect statements and other fields may still need an explicit correction.

Entries are stored separately from transcripts in the same unencrypted local
SQLite file. Skipping a profile entry does not remove the original message
from normal chat history. Avoid entering passwords and secrets. Private
mode disables both capture and profile access. Explicit phrases such as
`bunu kaydetme` or `don't save this` skip the current pair in both history
and memory. The model answers these messages without prior chat context or
saved profile entries. This phrase check does not
delete earlier entries. Use private mode for an entire unsaved conversation.

The profile stores up to 16 KiB, with at most 512 bytes per entry.
Each normal request includes up to 512 bytes of profile information.
Larger profiles are prioritized using relevance, user preferences, recent
confirmations and frequency. Confirmation bonuses are capped. Deleting
the source conversation removes its contribution to the bonus.
Long prompts leave less room for profile entries and history excerpts.
Private sessions and one-shot requests do not use this profile.

Deleting a chat preserves the profile. Forgetting a fact does not rewrite
old messages that mention it. On replacement or removal, MERGEN excludes
source turns and matching mentions from live context, retrieval and summaries.
The filter operates on whole turns. It may miss paraphrases or hide unrelated
text in the same turn. Use private mode for isolation.
After GPU setup, run `python -X utf8 python/check_personal_memory.py`
to test migration, recall, edits, deletion and privacy in a temporary directory.
Run `python -X utf8 python/check_auto_memory.py` for automatic capture and opt-out tests.
Run `python -X utf8 python/check_memory_updates.py` to check bilingual
corrections, duplicate confirmations and recall across restarts.
Run `python -X utf8 python/check_background.py` for idle capture and lifecycle
checks. With NVIDIA's `nvidia-smi` on PATH, `python -X utf8 python/bench_background.py`
measures first output, time until the next prompt and device utilization
during six two-message exchanges. Pass `--delay-ms 520` to test a follow-up
during extraction. GPU sampling excludes startup and the final queue drain.

### GPU test on this Windows PC

Run `python -u scripts/setup_engine.py --with-instruct` once to install the
pinned Qwen3 4B Instruct 2507 Q4_K_M model (2.5 GB). Build the release CLI.
Double-click `gpu-test.cmd` or run `.\gpu-test.cmd --no-pause` in PowerShell.
The test registers `qwen-fast` in the separate `data/engine-test` registry,
loads the model and checks GPU residency via Ollama's running model list.
Type one message at the prompt. The response streams to the terminal.
Setup time includes starting Ollama and loading the model. The time to first
text and total reply time start when you submit your message. Average throughput
includes prompt processing. The test unloads the model before it exits.

On this RTX 3050 both Windows launchers use Vulkan by default because CUDA
warm-up was slow. They hide CUDA devices only for the launched process tree.
Set `$env:MERGEN_GPU_BACKEND = 'auto'` before launching to let Ollama select
its backend. No driver settings are changed.

For a direct request after registration, set `MERGEN_HOME` as below and pass
`qwen-fast` instead of `qwen-chat`. The pinned 4B models request 37 GPU layers
with a batch size of 128. Other models use Ollama's automatic placement.

### Original Thinking model

After building the CLI and installing Qwen3, register it once with
`powershell -ExecutionPolicy Bypass -File .\scripts\Test-Engine.ps1 -ChatModel`.
From the project root, use that separate registry for a single request:

```powershell
$previousHome = $env:MERGEN_HOME
try {
    $env:MERGEN_HOME = "$PWD\data\engine-test"
    .\mergen.cmd sohbet "Türkiye'nin başkenti neresi?" qwen-chat
} finally {
    $env:MERGEN_HOME = $previousHome
}
```

`chat` is an alias for `sohbet`. Omit the final ID to use the active model
in the current registry. Each invocation loads the model, requests
one reply (2048-token context, up to 768 generated tokens for Thinking or
512 for Instruct), then unloads it
and closes the service. The shell may retain prompts in command history.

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
