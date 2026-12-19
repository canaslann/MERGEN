[MERGEN](../README.md) / [Desktop](../ui/README.md) / [CLI](cli.md) / [Engine](engine.md) / [Memory and search](memory.md)

# Model runtime and engine tests

For the desktop app, start with [Build on Windows](../README.md#build-on-windows).
The following sections describe the Rust runtime and optional engine checks.

## Runtime lifecycle (core API)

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

## Optional real-engine installation (Windows x64)

Install a project-local Ollama **v0.35.0** with Python 3.11+ and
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

`MERGEN_ENGINE_HOME` overrides the installation directory. Direct binary
invocations default to .tools/ollama relative to the working directory. Empty overrides are rejected.
The engine binds an OS-assigned loopback port, uses its own profile and model
directory, and rejects a second session via a file lock. It never attaches to
an existing Ollama service. The client sends requests to its own local service.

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

See [Ollama release](https://github.com/ollama/ollama/releases/tag/v0.35.0),
[test model](https://ollama.com/library/qwen2.5:0.5b),
[load/unload API](https://docs.ollama.com/api/generate),
[running-model list](https://docs.ollama.com/api/ps).

## GPU chat test on Windows

Run `python -u scripts/setup_engine.py --with-instruct` once to install the
pinned Qwen3 4B Instruct 2507 Q4_K_M model (2.5 GB). Build the release CLI.
In PowerShell, run the following from the repository root.

```powershell
$env:MERGEN_GPU_BACKEND = 'vulkan'
$env:OLLAMA_VULKAN = 'true'
$env:CUDA_VISIBLE_DEVICES = '-1'
.\scripts\Test-Engine.ps1 -GpuChat
```

The test registers `qwen-fast` in the separate `data/engine-test` registry,
loads the model and checks GPU residency via Ollama's running model list.
Type one message at the prompt. The response streams to the terminal.
Setup time includes starting Ollama and loading the model. The time to first
text and total reply time start when you submit your message. Average throughput
includes prompt processing. The test unloads the model before it exits.

The desktop worker uses Vulkan by default. When its NVIDIA memory check
reports less than 2,900 MiB free, it loads the chat model on the CPU.
The CLI GPU test requires GPU residency. These variables affect only
the current PowerShell session and its child processes.

For a direct request after registration, set `MERGEN_HOME` as below and pass
`qwen-fast` instead of `qwen-chat`. The pinned 4B models request 37 GPU layers
with a batch size of 128. Other models use Ollama's automatic placement.

## Original Thinking model

After building the CLI and installing Qwen3, register it once with
`powershell -ExecutionPolicy Bypass -File .\scripts\Test-Engine.ps1 -ChatModel`.
From the project root, use that separate registry for a single request:

```powershell
$previousHome = $env:MERGEN_HOME
try {
    $env:MERGEN_HOME = "$PWD\data\engine-test"
    .\target\release\mergen.exe sohbet "Türkiye'nin başkenti neresi?" qwen-chat
} finally {
    $env:MERGEN_HOME = $previousHome
}
```

`chat` is an alias for `sohbet`. Omit the final ID to use the active model
in the current registry. Each invocation loads the model, requests
one reply (2048-token context, up to 768 generated tokens for Thinking or
512 for Instruct), then unloads it
and closes the service. The shell may retain prompts in command history.
