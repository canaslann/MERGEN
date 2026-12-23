use mergen_core::{
    model_manager::{FileStatus, ModelManager, ModelRecord, ModelRegistry},
    model_runtime::ModelRuntime,
    ollama_engine::OllamaEngine,
};
use std::{
    env,
    ffi::OsString,
    io::{self, Write},
    path::PathBuf,
    time::Instant,
};

pub const HELP: &str = "MERGEN Model Manager
  model list                 List registered models
  model add <id> <path>      Register an existing local model file
  model use <id>             Select the active model
  model status [id]          Inspect a model or the active selection
  model remove <id>          Remove a record; keep the model file
  model clear               Clear the active selection
  model test [id]           Load and unload with MERGEN's local Ollama engine
  model gpu-test <id>       Test Qwen3 4B Instruct with one live prompt
  model help                Show these commands

Quote paths containing spaces. IDs are case-sensitive.
Selection is saved between runs. 'model test' only loads and unloads a model.
'model gpu-test' generates a reply. Neither command downloads weights.";

#[derive(Debug, PartialEq, Eq)]
pub enum Action {
    Help,
    List,
    Add { id: String, path: PathBuf },
    Use(String),
    Status(Option<String>),
    Remove(String),
    Clear,
    Test(Option<String>),
    Chat(Option<String>, String),
    Session(Option<String>, bool),
    GpuTest(String),
}

impl Action {
    pub fn parse(args: &[OsString]) -> Option<Self> {
        if args.is_empty() {
            return Some(Self::Help);
        }
        let command = args[0].to_str()?.to_lowercase();
        let values = &args[1..];
        match (command.as_str(), values) {
            ("help" | "yardım" | "yardim" | "--help" | "-h", []) => Some(Self::Help),
            ("list" | "liste", []) => Some(Self::List),
            ("add" | "ekle", [id, path]) => Some(Self::Add {
                id: id.to_str()?.into(),
                path: path.into(),
            }),
            ("use" | "seç" | "sec", [id]) => Some(Self::Use(id.to_str()?.into())),
            ("status" | "durum", []) => Some(Self::Status(None)),
            ("status" | "durum", [id]) => Some(Self::Status(Some(id.to_str()?.into()))),
            ("remove" | "sil", [id]) => Some(Self::Remove(id.to_str()?.into())),
            ("clear" | "temizle", []) => Some(Self::Clear),
            ("test" | "sina" | "sına", []) => Some(Self::Test(None)),
            ("gpu-test", [id]) => Some(Self::GpuTest(id.to_str()?.into())),
            ("test" | "sina" | "sına", [id]) => Some(Self::Test(Some(id.to_str()?.into()))),
            _ => None,
        }
    }

    pub fn execute(&self) -> io::Result<String> {
        if *self == Self::Help {
            return Ok(HELP.into());
        }
        let manager = manager()?;
        match self {
            Self::Help => unreachable!(),
            Self::List => {
                let registry = manager.snapshot()?;
                if registry.models().is_empty() {
                    return Ok("No registered models. Use: mergen model add <id> <path>".into());
                }
                let mut output = String::from("ACTIVE\tID\tFILE STATUS\tPATH");
                for model in registry.models().values() {
                    let marker = if registry.active() == Some(model) {
                        "*"
                    } else {
                        "-"
                    };
                    output.push_str(&format!(
                        "\n{marker}\t{}\t{}\t{}",
                        model.id(),
                        status_text(model),
                        model.path().display()
                    ));
                }
                Ok(output)
            }
            Self::Add { id, path } => {
                manager.register(id, path)?;
                Ok(format!(
                    "Registered model '{id}'. Select it with: mergen model use {id}"
                ))
            }
            Self::Use(id) => {
                manager.select(id)?;
                Ok(format!(
                    "Active model: {id}\nSelection saved. Load/unload test: mergen model test {id}"
                ))
            }
            Self::Status(id) => {
                let registry = manager.snapshot()?;
                let model = match id {
                    Some(id) => Some(registry.models().get(id).ok_or_else(|| {
                        io::Error::new(
                            io::ErrorKind::NotFound,
                            format!("Model '{id}' is not registered"),
                        )
                    })?),
                    None => registry.active(),
                };
                match model {
                    Some(model) => Ok(format!(
                        "Model: {}\nPath: {}\nFile: {}\nActive: {}\nRuntime: not loaded\nExecution: not connected",
                        model.id(),
                        model.path().display(),
                        status_text(model),
                        registry.active() == Some(model)
                    )),
                    None => Ok(format!(
                        "{}\nUse: mergen model use <id>",
                        summary(&registry)
                    )),
                }
            }
            Self::Remove(id) => {
                manager.remove(id)?;
                Ok(format!("Removed model record '{id}'. Model file kept. Its active selection, if any, was cleared."))
            }
            Self::Clear => {
                manager.clear_selection()?;
                Ok("Active model selection cleared. Registered models and files kept.".into())
            }
            Self::Test(_) | Self::Chat(..) | Self::GpuTest(_) | Self::Session(..) => {
                let id = match self {
                    Self::Test(id) | Self::Chat(id, _) | Self::Session(id, _) => id.as_deref(),
                    Self::GpuTest(id) => Some(id.as_str()),
                    _ => unreachable!(),
                };
                // Reject missing selections before launching an engine process.
                let registry = manager.snapshot()?;
                let model = match id {
                    Some(id) => registry.models().get(id),
                    None => registry.active(),
                }
                .ok_or_else(|| {
                    io::Error::new(
                        io::ErrorKind::NotFound,
                        if matches!(self, Self::Chat(..) | Self::Session(..)) {
                            "Aktif model seçin veya model kimliğini kontrol edin: mergen model list"
                        } else {
                            "Select a registered model or pass its ID: mergen model test <id>"
                        },
                    )
                })?;
                if !matches!(model.status(), FileStatus::Available { .. }) {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidInput,
                        "Model file is unavailable",
                    ));
                }
                let root = match env::var_os("MERGEN_ENGINE_HOME") {
                    Some(path) if path.is_empty() => {
                        return Err(io::Error::new(
                            io::ErrorKind::InvalidInput,
                            "MERGEN_ENGINE_HOME must not be empty",
                        ))
                    }
                    Some(path) => PathBuf::from(path),
                    None => env::current_dir()?.join(".tools/ollama"),
                };
                let started = Instant::now();
                if matches!(self, Self::GpuTest(_)) {
                    eprintln!("MERGEN · GPU testi\nModel yükleniyor…");
                } else if matches!(self, Self::Session(..)) {
                    eprintln!("MERGEN · Sohbet\nModel yükleniyor…");
                }
                let engine = OllamaEngine::start(root)?;
                if matches!(self, Self::GpuTest(_) | Self::Session(..)) {
                    let mut runtime = ModelRuntime::new(engine);
                    // Let the CPU catch up on persisted turns during GPU startup.
                    let chats = if let Self::Session(_, private) = self {
                        Some(crate::saved_chats::Chats::prepare(&manager, *private)?)
                    } else {
                        None
                    };
                    runtime.load(&manager, id)?;
                    let result = if let Some(chats) = chats {
                        run_session(&runtime, started, chats)
                    } else {
                        gpu_test(&runtime, started)
                    };
                    runtime.unload()?;
                    return result;
                }
                if let Self::Chat(_, prompt) = self {
                    let mut runtime = ModelRuntime::new(engine);
                    runtime.load(&manager, id)?;
                    let answer = if runtime.supports_live_chat() {
                        runtime
                            .stream_chat(prompt, print_chunk)
                            .map(|_| String::new())
                    } else {
                        runtime.chat(prompt)
                    };
                    runtime.unload()?;
                    return answer;
                }
                println!("MERGEN Ollama: {} (owned session)", engine.address());
                let mut runtime = ModelRuntime::new(engine);
                println!("Runtime: {:?}", runtime.state());
                runtime.load_with_observer(&manager, id, |state| {
                    println!("Runtime: {state:?}");
                })?;
                let result = runtime.unload();
                println!("Runtime: {:?}", runtime.state());
                result?;
                drop(runtime);
                Ok("Load/unload verified against Ollama's running-model list. MERGEN engine session closed.".into())
            }
        }
    }
}

fn print_chunk(text: &str) -> io::Result<()> {
    let mut out = io::stdout().lock();
    out.write_all(text.as_bytes())?;
    out.flush()
}

fn show_gpu(runtime: &ModelRuntime<OllamaEngine>, started: Instant) -> io::Result<()> {
    if !runtime.supports_live_chat() {
        return Err(io::Error::other(
            "Canlı sohbet için Qwen3 4B Instruct gerekli.",
        ));
    }
    let (gpu, total) = runtime.gpu_memory()?;
    if gpu == 0 || gpu < total {
        return Err(io::Error::other(format!("Model GPU'ya tam yüklenemedi ({gpu}/{total} bayt). GPU belleğini boşaltıp yeniden deneyin.")));
    }
    eprintln!(
        "Qwen3 4B Instruct · GPU belleği {:.0} MiB · Hazırlık {:.2} sn",
        gpu as f64 / 1048576.0,
        started.elapsed().as_secs_f64()
    );
    Ok(())
}

fn run_session(
    runtime: &ModelRuntime<OllamaEngine>,
    started: Instant,
    mut chats: crate::saved_chats::Chats,
) -> io::Result<String> {
    use crate::session_input::{self, Command};
    show_gpu(runtime, started)?;
    let mut session = runtime.conversation()?;
    chats.resume(&mut session)?;
    println!("Türkçe veya İngilizce yazabilirsin.\n");
    let mut line = String::new();
    let mut last = None;
    loop {
        print_chunk(if chats.is_private() {
            "Gizli   > "
        } else {
            "Sen     > "
        })?;
        line.clear();
        if !chats.read(&mut session, &mut line)? {
            break;
        }
        let prompt = line.trim();
        if prompt.split_whitespace().next() == Some("/belge") {
            if let Err(error) = crate::documents::run(
                chats.documents(),
                &session,
                prompt["/belge".len()..].trim(),
                print_chunk,
            ) {
                println!("Belge hatası: {error}");
            }
            continue;
        }
        if let Some(request) = mergen_core::memory_commands::parse(prompt) {
            if let Some(reply) = chats.answer_memory(&mut session, prompt, &request)? {
                println!("MERGEN  > {reply}\n");
                last = None;
                continue;
            }
        }
        match session_input::parse(prompt) {
            Some(Command::Exit) => break,
            Some(Command::Status) => {
                chats.status();
                println!("Hatırlanan konuşma turu: {}", session.turns());
                if let Some((first, elapsed, tokens)) = last {
                    println!(
                        "İlk metin {first:.2} sn · Son yanıt {elapsed:.2} sn · {tokens} token"
                    );
                }
                continue;
            }
            Some(Command::Help) => {
                session_input::help();
                continue;
            }
            Some(Command::New) if chats.is_private() && !prompt.starts_with('/') => {
                session.clear();
                last = None;
                println!("Yeni gizli sohbet başlatıldı.");
                continue;
            }
            // The request turned out to be about something else.
            Some(Command::Natural) => {}
            Some(command) => {
                if chats.handle(command, &mut session)? {
                    last = None;
                }
                continue;
            }
            None if prompt.is_empty() => continue,
            None if prompt.starts_with('/') => {
                println!("Komut bulunamadı. Komutlar için /yardım yaz.");
                continue;
            }
            None => {}
        }
        let before = session.turns();
        let sent = Instant::now();
        if let Some(reply) = mergen_core::acknowledgement(prompt, chats.is_private()) {
            println!("MERGEN  > {reply}");
            continue;
        }
        let retain = !mergen_core::off_the_record(prompt);
        let context = chats.context(prompt, before, retain)?;
        if let Some(reply) = context.local {
            println!("MERGEN  > {reply}");
            session.record_local_reply(prompt, &reply);
            chats.save(&mut session, context.action)?;
            last = None;
            continue;
        }
        print_chunk("MERGEN  > ")?;
        let mut first = None;
        let clean = (!retain).then(|| mergen_core::without_request(prompt));
        let result = session.send_with_context(
            clean.as_ref().and_then(|c| c.as_deref()).unwrap_or(prompt),
            &context.memories,
            retain,
            context.excerpt.as_deref(),
            |chunk| {
                if first.is_none() && !chunk.trim().is_empty() {
                    first = Some(sent.elapsed().as_secs_f64());
                }
                print_chunk(chunk)
            },
        );
        match result {
            Ok(tokens) => {
                if !retain {
                    println!("\n  Bu soru ve yanıt sohbet geçmişine veya kişisel hafızaya kaydedilmedi.\n");
                    continue;
                }
                last = Some((
                    first.unwrap_or_default(),
                    sent.elapsed().as_secs_f64(),
                    tokens,
                ));
                println!();
                if let Some(id) = context.source {
                    println!("  ↳ Sohbet #{id}");
                }
                let trimmed = session.turns() <= before;
                chats.save(&mut session, context.action)?;
                if session.turns() == 0 {
                    last = None;
                    continue;
                }
                if trimmed {
                    println!("Bağlam sınırı nedeniyle en eski mesajlar çıkarıldı.");
                }
            }
            Err(err) if err.kind() == io::ErrorKind::InvalidInput => println!("{err}"),
            Err(err) => return Err(err),
        }
        println!();
    }
    chats.finish(&session);
    Ok("Oturum kapandı. Model bellekten kaldırıldı.".into())
}

fn gpu_test(runtime: &ModelRuntime<OllamaEngine>, started: Instant) -> io::Result<String> {
    show_gpu(runtime, started)?;
    print_chunk("Mesajın > ")?;
    let mut prompt = String::new();
    io::stdin().read_line(&mut prompt)?;
    if prompt.trim().is_empty() {
        return Err(io::Error::other("Mesaj boş olamaz."));
    }
    print_chunk("MERGEN  > ")?;
    let sent = Instant::now();
    let mut first = None;
    let tokens = runtime.stream_chat(prompt.trim(), |text| {
        if first.is_none() && !text.trim().is_empty() {
            first = Some(sent.elapsed());
        }
        print_chunk(text)
    })?;
    let elapsed = sent.elapsed().as_secs_f64();
    Ok(format!(
        "\n\nİlk metin {:.2} sn · Yanıt {:.2} sn · {tokens} token · Ortalama {:.1} token/sn",
        first.unwrap_or_default().as_secs_f64(),
        elapsed,
        tokens as f64 / elapsed.max(0.001)
    ))
}

pub fn manager() -> io::Result<ModelManager> {
    let directory = if let Some(path) = env::var_os("MERGEN_HOME") {
        if path.is_empty() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "MERGEN_HOME must not be empty",
            ));
        }
        PathBuf::from(path)
    } else {
        default_directory()?
    };
    Ok(ModelManager::new(directory))
}

#[cfg(windows)]
fn default_directory() -> io::Result<PathBuf> {
    env::var_os("LOCALAPPDATA")
        .filter(|path| !path.is_empty())
        .map(|path| PathBuf::from(path).join("MERGEN"))
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::NotFound,
                "Set MERGEN_HOME or LOCALAPPDATA to store model records",
            )
        })
}

#[cfg(not(windows))]
fn default_directory() -> io::Result<PathBuf> {
    if let Some(path) = env::var_os("XDG_DATA_HOME").filter(|path| !path.is_empty()) {
        let path = PathBuf::from(path);
        if path.is_absolute() {
            return Ok(path.join("mergen"));
        }
    }
    env::var_os("HOME")
        .filter(|path| !path.is_empty())
        .map(|path| PathBuf::from(path).join(".local/share/mergen"))
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::NotFound,
                "Set MERGEN_HOME or HOME to store model records",
            )
        })
}

pub fn summary(registry: &ModelRegistry) -> String {
    let active = match registry.active() {
        Some(model) => format!("{} ({})", model.id(), status_text(model)),
        None => "none".into(),
    };
    format!(
        "Registered models: {}\nActive model: {active}\nRuntime: not loaded",
        registry.models().len()
    )
}

fn status_text(model: &ModelRecord) -> String {
    match model.status() {
        FileStatus::Available { bytes } => format!("available ({bytes} bytes)"),
        FileStatus::Missing => "missing".into(),
        FileStatus::Empty => "empty".into(),
        FileStatus::NotFile => "not a file".into(),
        FileStatus::Unreadable => "unreadable".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(args: &[&str]) -> Option<Action> {
        Action::parse(&args.iter().map(OsString::from).collect::<Vec<_>>())
    }

    #[test]
    fn parses_aliases_without_changing_ids_or_paths() {
        assert_eq!(
            parse(&["EKLE", "MyModel", "Türkçe model.gguf"]),
            Some(Action::Add {
                id: "MyModel".into(),
                path: "Türkçe model.gguf".into()
            })
        );
        assert_eq!(
            parse(&["seç", "MyModel"]),
            Some(Action::Use("MyModel".into()))
        );
        assert_eq!(parse(&["durum"]), Some(Action::Status(None)));
        assert_eq!(parse(&["test"]), Some(Action::Test(None)));
        assert_eq!(
            parse(&["sına", "Demo"]),
            Some(Action::Test(Some("Demo".into())))
        );
        assert_eq!(parse(&[]), Some(Action::Help));
    }

    #[test]
    fn rejects_missing_and_extra_arguments() {
        for args in [
            vec!["add"],
            vec!["add", "id"],
            vec!["add", "id", "path", "extra"],
            vec!["list", "extra"],
            vec!["use"],
            vec!["remove"],
            vec!["clear", "extra"],
            vec!["status", "id", "extra"],
            vec!["unknown"],
            vec!["test", "id", "extra"],
        ] {
            assert_eq!(parse(&args), None, "{args:?}");
        }
    }
}
