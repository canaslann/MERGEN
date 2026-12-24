//! JSON lines over inherited pipes. Only the installed desktop UI can invoke these operations.
use mergen_core::{
    history::History,
    model_manager::{FileStatus, ModelManager},
    model_runtime::ModelRuntime,
    ollama_engine::OllamaEngine,
};
use serde_json::{json, Value};
use std::{
    io::{self, Write},
    path::Path,
    sync::atomic::{AtomicBool, AtomicU64, Ordering},
    time::Instant,
};

// CLI notifications must not be mixed into the response stream.
macro_rules! println { ($($args:tt)*) => { eprintln!($($args)*) }; }
#[path = "desktop/assistant.rs"]
mod assistant;
#[allow(dead_code)]
#[path = "../src/documents.rs"]
mod documents;
#[path = "desktop/media.rs"]
mod media;
#[path = "../src/recall.rs"]
mod recall;
#[allow(dead_code)]
#[path = "../src/saved_chats.rs"]
mod saved_chats;
#[path = "desktop/screen.rs"]
mod screen;
#[allow(dead_code)]
#[path = "../src/session_input.rs"]
mod session_input;
#[path = "desktop/web.rs"]
mod web;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
type Runtime = ModelRuntime<OllamaEngine>;

/// The request being answered. Every line of its answer ends with this number,
/// so a late line can never be taken for the answer to the next request.
static ANSWERING: AtomicU64 = AtomicU64::new(0);
/// The newest request that arrived. A late cancel must not stop another one.
static NEWEST: AtomicU64 = AtomicU64::new(0);

/// The interface always writes the number first. Zero means there is none.
fn request_number(line: &str) -> u64 {
    line.strip_prefix("{\"rid\":")
        .and_then(|rest| rest.split([',', '}']).next())
        .and_then(|n| n.trim().parse().ok())
        .unwrap_or(0)
}

fn numbered(value: &Value, number: u64) -> String {
    let line = value.to_string();
    match line.strip_suffix('}') {
        Some(body) if number > 0 && value.is_object() => format!("{body},\"rid\":{number}}}"),
        _ => line,
    }
}

fn emit(value: Value) -> io::Result<()> {
    let line = numbered(&value, ANSWERING.load(Ordering::Relaxed));
    let mut out = io::stdout().lock();
    writeln!(out, "{line}")?;
    out.flush()
}

/// Set by the reader thread. The reply stops at its next piece of text while
/// the loaded model stays ready.
static CANCELED: AtomicBool = AtomicBool::new(false);
/// Also set when the text so far should stay in the chat.
static KEEP: AtomicBool = AtomicBool::new(false);

fn canceled() -> bool {
    CANCELED.load(Ordering::Relaxed)
}

fn read_requests() {
    let (sender, lines) = std::sync::mpsc::channel();
    session_input::use_lines(lines);
    std::thread::spawn(move || {
        for line in io::stdin().lines().map_while(std::result::Result::ok) {
            // Only these short messages are looked at here.
            let stop = (line.len() < 60)
                .then(|| serde_json::from_str::<Value>(&line).ok())
                .flatten()
                .filter(|v| v["op"] == "cancel" || v["op"] == "cut");
            if let Some(stop) = stop {
                if stop["rid"]
                    .as_u64()
                    .is_some_and(|n| n != NEWEST.load(Ordering::Relaxed))
                {
                    continue;
                }
                KEEP.store(stop["op"] == "cut", Ordering::Relaxed);
                CANCELED.store(true, Ordering::Relaxed);
                continue;
            }
            // The shell sends the next request only after the last one ended.
            NEWEST.store(request_number(&line), Ordering::Relaxed);
            CANCELED.store(false, Ordering::Relaxed);
            if sender.send(line).is_err() {
                break;
            }
        }
    });
}

fn chunk(text: &str) -> io::Result<()> {
    if canceled() {
        return Err(io::Error::new(io::ErrorKind::Interrupted, "canceled"));
    }
    if text.is_empty() {
        return Ok(());
    }
    emit(json!({"text":text}))
}

fn memories(db: &History) -> Result<Value> {
    let mut items = Vec::new();
    let mut bytes = 0;
    for (inactive, rows) in [(false, db.memories()?), (true, db.inactive()?)] {
        for m in rows {
            bytes += m.size();
            items.push(json!({"id":m.id,"label":m.label,"value":m.value,"auto":m.automatic,"inactive":inactive}));
        }
    }
    Ok(json!({"items":items,"bytes":bytes,"enabled":db.automatic_enabled()?}))
}

struct App {
    voice: Option<assistant::Speech>,
    web_cache: Option<(String, Instant, Value)>,
    manager: ModelManager,
    chats: Option<saved_chats::Chats>,
    runtime: Option<Runtime>,
    warmup: Option<std::thread::JoinHandle<Option<(Runtime, bool)>>>,
    vision: Option<mergen_core::ollama_engine::VisionRunner>,
    cpu_only: bool,
    /// Set when the shared model could not load. Use the separate ones instead.
    /// When the shared model last failed to load. It gets another chance later.
    main_failed: Option<Instant>,
}

/// One model for all three roles. Without it each role has its own model.
const MAIN: &str = "qwen-main";

fn main_available(manager: &ModelManager) -> bool {
    manager.snapshot().is_ok_and(|registry| {
        registry
            .models()
            .get(MAIN)
            .is_some_and(|m| matches!(m.status(), FileStatus::Available { .. }))
    })
}

// The 4B weights alone occupy about 2.4 GiB. Avoid paging them through
// shared memory when another application is already using the discrete GPU.
fn low_vram() -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let Some(root) = std::env::var_os("SystemRoot") else {
            return false;
        };
        let tool = Path::new(&root).join("System32/nvidia-smi.exe");
        if let Ok(output) = std::process::Command::new(tool)
            .args(["--query-gpu=memory.free", "--format=csv,noheader,nounits"])
            .creation_flags(0x08000000)
            .output()
        {
            return output.status.success()
                && String::from_utf8_lossy(&output.stdout)
                    .lines()
                    .filter_map(|s| s.trim().parse::<u32>().ok())
                    .max()
                    .is_some_and(|free| free < 2900);
        }
    }
    false
}

fn route(req: &Value) -> &'static str {
    let prompt = req["prompt"]
        .as_str()
        .unwrap_or("")
        .replace('İ', "i")
        .to_lowercase();
    let hard = [
        "step by step",
        "step-by-step",
        "reason through",
        "prove ",
        "debug ",
        "root cause",
        "logical error",
        "logic error",
        "trade-off",
        "tradeoff",
        "financial report",
        "algorithm",
        "adım adım",
        "kanıtla",
        "ispatla",
        "hata ayıkla",
        "mantık hata",
        "kök neden",
        "algoritma",
        "finansal rapor",
        "derinlemesine",
        "ayrıntılı analiz",
        "detaylı analiz",
        "in depth",
        "in-depth",
    ];
    if hard.iter().any(|word| prompt.contains(word))
        || (prompt.len() > 180
            && ["compare", "analyze", "analyse", "karşılaştır", "analiz"]
                .iter()
                .any(|w| prompt.contains(w)))
    {
        "qwen-chat"
    } else {
        "qwen-fast"
    }
}

impl App {
    fn collect_warmup(&mut self) {
        if let Some(job) = self.warmup.take() {
            if let Ok(Some((runtime, cpu))) = job.join() {
                self.runtime = Some(runtime);
                self.cpu_only = cpu;
            }
        }
    }

    fn single(&self) -> bool {
        self.main_failed
            .is_none_or(|when| when.elapsed().as_secs() > 600)
            && main_available(&self.manager)
    }

    fn routed(&mut self, req: &Value) -> Result<&'static str> {
        let prompt = req["prompt"].as_str().unwrap_or("");
        let available = self.single()
            || self
                .manager
                .snapshot()?
                .models()
                .get("qwen-chat")
                .is_some_and(|m| matches!(m.status(), FileStatus::Available { .. }));
        if !available {
            return Ok("qwen-fast");
        }
        if route(req) == "qwen-chat" {
            return Ok("qwen-chat");
        }
        // Half a minute of silence would end a conversation. Aloud, the model
        // thinks longer only when asked to go step by step.
        if req["voice"] == true {
            return Ok("qwen-fast");
        }
        if prompt.split_whitespace().count() >= 4 || prompt.contains(['=', '+', '*']) {
            self.collect_warmup();
            let active = self
                .runtime
                .as_ref()
                .and_then(|r| r.loaded_model())
                .map(|m| m.id());
            let router = if active == Some("qwen-chat") {
                "qwen-chat"
            } else {
                "qwen-fast"
            };
            if self.load(router)?.needs_reasoning(prompt).unwrap_or(false) {
                return Ok("qwen-chat");
            }
        }
        Ok("qwen-fast")
    }

    fn fast_image(
        &mut self,
        prompt: &str,
        images: &[&str],
        evidence: &str,
    ) -> Result<(String, u64)> {
        self.collect_warmup();
        if self.single() {
            let mut answer = String::new();
            let tokens = self.load("qwen-vision")?.conversation()?.answer_images(
                prompt,
                images,
                evidence,
                |part| {
                    answer.push_str(part);
                    Ok(())
                },
            )?;
            return Ok((answer, tokens));
        }
        if self.vision.is_none() {
            self.runtime = None;
            let registry = self.manager.snapshot()?;
            let record = registry.models().get("qwen-vision").ok_or("missing")?;
            if low_vram() {
                return Err("low VRAM".into());
            }
            emit(json!({"loading":"GPU"}))?;
            self.vision = Some(mergen_core::ollama_engine::VisionRunner::start(
                Path::new(".tools/ollama"),
                record.path(),
            )?);
        }
        Ok(self
            .vision
            .as_ref()
            .unwrap()
            .answer(prompt, images, evidence)?)
    }

    /// Prepare the model for a role. The shared model only switches between
    /// quick and reasoned replies, so changing roles does not reload anything.
    fn load(&mut self, role: &str) -> Result<&Runtime> {
        let shared = matches!(role, "qwen-fast" | "qwen-chat" | "qwen-vision");
        if shared && self.single() {
            if self.load_id(MAIN).is_ok() {
                let runtime = self.runtime.as_ref().unwrap();
                runtime.set_reasoning(role == "qwen-chat");
                return Ok(runtime);
            }
            self.main_failed = Some(Instant::now());
            self.runtime = None;
        }
        self.load_id(role)
    }

    fn load_id(&mut self, id: &str) -> Result<&Runtime> {
        self.collect_warmup();
        self.vision = None;
        if self
            .runtime
            .as_ref()
            .and_then(|r| r.loaded_model())
            .map(|m| m.id())
            != Some(id)
        {
            // Release the previous runner before checking free VRAM. Reuse
            // the owned local service if device placement hasn't changed.
            if let Some(engine) = self.runtime.as_mut() {
                if let Err(err) = engine.unload() {
                    self.runtime = None;
                    return Err(err.into());
                }
            }
            let cpu_only = id.starts_with("qwen-") && id != "qwen-test" && low_vram();
            emit(json!({"loading":if cpu_only {"CPU"}else{"GPU"}}))?;
            let mut engine = if self.cpu_only == cpu_only && self.runtime.is_some() {
                self.runtime.take().unwrap()
            } else {
                self.runtime = None;
                self.cpu_only = cpu_only;
                ModelRuntime::new(OllamaEngine::start_with_cpu_only(
                    ".tools/ollama",
                    cpu_only,
                )?)
            };
            engine.load(&self.manager, Some(id))?;
            self.runtime = Some(engine);
        }
        Ok(self.runtime.as_ref().unwrap())
    }

    fn models(&mut self, req: &Value, op: &str) -> Result<Value> {
        if op != "models" || self.warmup.as_ref().is_some_and(|j| j.is_finished()) {
            self.collect_warmup();
        }
        let id = req["id"].as_str().unwrap_or_default();
        match op {
            "register" => self
                .manager
                .register(id, Path::new(req["path"].as_str().ok_or("path")?))?,
            "select" => self.manager.select(id)?,
            "clear" => self.manager.clear_selection()?,
            "remove" => {
                self.manager.remove(id)?;
                if id == "qwen-vision" {
                    self.vision = None;
                }
                if self
                    .runtime
                    .as_ref()
                    .and_then(|r| r.loaded_model())
                    .is_some_and(|m| m.id() == id)
                {
                    self.runtime = None;
                }
            }
            "load" => {
                // An explicit choice in the model manager also retries it.
                self.main_failed = None;
                self.load_id(id)?;
            }
            "unload" => {
                self.vision = None;
                self.runtime = None;
            }
            _ => {}
        }
        let registry = self.manager.snapshot()?;
        let installed = mergen_core::ollama_engine::installed_models(Path::new(".tools/ollama"))
            .unwrap_or_default();
        let rows: Vec<_> = registry
            .models()
            .values()
            .map(|m| {
                let bytes = if let FileStatus::Available { bytes } = m.status() {
                    bytes
                } else {
                    0
                };
                json!({"id":m.id(),"bytes":bytes,"path":m.path(),"name":installed.get(m.path())})
            })
            .collect();
        let loaded = if self.vision.is_some() {
            Some("qwen-vision")
        } else {
            self.runtime
                .as_ref()
                .and_then(|r| r.loaded_model())
                .map(|m| m.id())
        };
        let gpu = self.runtime.as_ref().and_then(|r| r.gpu_memory().ok());
        Ok(
            json!({"preloading":self.warmup.is_some(),"rows":rows,"selected":registry.active().map(|m| m.id()),"loaded":loaded,"gpu":gpu}),
        )
    }

    fn normal(&mut self) -> Result<&mut saved_chats::Chats> {
        if self.chats.is_none() {
            self.chats = Some(saved_chats::Chats::prepare(&self.manager, false)?);
        }
        self.chats.as_mut().ok_or_else(|| "history".into())
    }

    fn docs(&mut self, op: &str, arg: &str) -> Result<Value> {
        let (home, worker) = self.normal()?.documents().ok_or("history")?;
        let list = |path: &Path| -> Result<Value> {
            let res = documents::local(path, "liste", "")?;
            let files: Vec<_> = res["message"]
                .as_str()
                .unwrap_or_default()
                .lines()
                .filter_map(|line| {
                    let (id, path) = line.strip_prefix('#')?.split_once(' ')?;
                    Some(json!({"id":id,"path":path}))
                })
                .collect();
            Ok(json!({"files":files}))
        };
        match op {
            "files" => return list(home),
            "addFile" | "dropFile" => {
                let action = if op == "addFile" { "ekle" } else { "sil" };
                let result = documents::local(home, action, arg)?;
                if let Some(w) = worker {
                    let _ = w.documents_changed();
                }
                let mut files = list(home)?;
                files["message"] = result["message"].clone();
                return Ok(files);
            }
            _ => {}
        }
        if arg.len() > 320 || arg.trim().is_empty() {
            return Err("length".into());
        }
        let found = worker
            .as_mut()
            .and_then(|w| w.query(json!({"documents":arg})).ok())
            .filter(|v| v.get("fallback").is_none());
        let mut res = match found {
            Some(v) => v,
            None => documents::local(home, "ara", arg)?,
        };
        if op == "askFile" {
            if let Some(hits) = res["hits"].as_array().filter(|h| !h.is_empty()) {
                let passages: Vec<_> = hits
                    .iter()
                    .filter_map(|h| h["text"].as_str().map(str::to_owned))
                    .collect();
                let mut answer = String::new();
                self.load("qwen-fast")?.conversation()?.answer_document(
                    arg,
                    &passages,
                    |part| {
                        answer.push_str(part);
                        Ok(())
                    },
                )?;
                res["answer"] = json!(answer);
            }
        }
        Ok(res)
    }

    /// "Bunu hatırla ...", "projemi unut", "hafızanda ne var?"
    fn memory_reply(&mut self, req: &Value, prompt: &str) -> Result<Option<Value>> {
        use mergen_core::memory_commands;
        if req["files"].as_array().is_some_and(|f| !f.is_empty()) {
            return Ok(None);
        }
        let Some(request) = memory_commands::parse(prompt) else {
            return Ok(None);
        };
        if req["private"] == true {
            self.chats = None;
            chunk(&memory_commands::private_reply(&request))?;
            return Ok(Some(
                json!({"model":"qwen-fast","tokens":0,"ms":0,"first":0,"context":0,"unsaved":true}),
            ));
        }
        let turn = self
            .normal()?
            .memory_turn(req["id"].as_i64(), prompt, &request)?;
        let Some((text, meta)) = turn else {
            return Ok(None);
        };
        chunk(&text)?;
        Ok(Some(meta))
    }

    fn chat(&mut self, req: &Value) -> Result<Value> {
        let prompt = req["prompt"].as_str().ok_or("prompt")?;
        if let Some(reply) = self.memory_reply(req, prompt)? {
            return Ok(reply);
        }
        // Route conversational commands before any retrieval, inference or storage.
        let command = session_input::parse(prompt);
        // A "memory" sentence that was about something else goes on as usual.
        if let Some(command) = command.filter(|c| *c != session_input::Command::Natural) {
            use session_input::Command::*;
            let action = match command {
                Private => "private",
                LeavePrivate => "leave",
                New => "new",
                List | Open => "search",
                Memories => "memory",
                _ => "help",
            };
            return Ok(json!({"action":action}));
        }
        let private = req["private"] == true;
        let retain = !mergen_core::off_the_record(prompt);
        if private {
            self.chats = None;
        }
        if req["files"].as_array().is_some_and(|f| !f.is_empty()) {
            return self.document_turn(req, private, retain);
        }
        if let Some(reply) = mergen_core::acknowledgement(prompt, private) {
            chunk(reply)?;
            return Ok(
                json!({"model":"qwen-fast","tokens":0,"ms":0,"first":0,"context":0,"unsaved":true}),
            );
        }
        if !private && retain {
            self.normal()?;
        }
        let mut web_missed = false;
        // The web knows nothing about earlier conversations.
        if !private && retain && recall::lookback(prompt).is_none() && web::enabled(req, prompt) {
            if let Some(result) = self.web_turn(req, prompt)? {
                return Ok(result);
            }
            web_missed = true;
        }
        let model = self.routed(req)?;
        self.load(model)?;
        let runtime = self.runtime.as_ref().unwrap();
        let mut session = runtime.conversation()?;
        session.speak_replies(req["voice"] == true);
        let mut context = None;
        let mut before = Value::Null;
        if retain && !private {
            let chats = self.chats.as_mut().unwrap();
            let db = chats.store.as_mut().ok_or("history")?;
            let id = req["id"].as_i64();
            if id.is_none() || db.active() != id {
                chats.choice = None;
            }
            if let Some(id) = id {
                session.restore(db.select(id)?.ok_or("missing")?);
            } else {
                db.new_chat()?;
            }
            before = memories(db)?;
            let mut ctx = chats.context(prompt, session.turns(), true)?;
            if let Some(project) = req["project"]
                .as_str()
                .filter(|p| !p.is_empty() && p.len() <= 320)
            {
                let note = format!("Current project: {}", project.replace("<|", "< |"));
                let space = 1504usize.saturating_sub(
                    prompt.len() + ctx.memories.iter().map(|m| m.size()).sum::<usize>() + 390,
                );
                let old = ctx.excerpt.take().unwrap_or_default();
                let mut merged = format!("{note}\n{old}");
                if merged.len() > space {
                    let mut limit = space;
                    while !merged.is_char_boundary(limit) {
                        limit -= 1;
                    }
                    merged.truncate(limit);
                }
                if !merged.is_empty() {
                    ctx.excerpt = Some(merged);
                }
            }
            context = Some(ctx);
        } else if private && retain {
            for turn in req["turns"].as_array().into_iter().flatten() {
                if let (Some(q), Some(a)) = (turn["question"].as_str(), turn["answer"].as_str()) {
                    session.record_local_reply(q, a);
                }
            }
        }
        let timer = Instant::now();
        let mut first = None;
        let tokens = if let Some(reply) = context.as_ref().and_then(|c| c.local.as_deref()) {
            chunk(reply)?;
            session.record_local_reply(prompt, reply);
            0
        } else {
            let clean = (!retain).then(|| mergen_core::without_request(prompt));
            let mut said = String::new();
            let sent = session.send_with_context(
                clean.as_ref().and_then(|c| c.as_deref()).unwrap_or(prompt),
                context.as_ref().map_or(&[], |c| &c.memories[..]),
                retain,
                context.as_ref().and_then(|c| c.excerpt.as_deref()),
                |part| {
                    if !part.is_empty() {
                        first.get_or_insert(timer.elapsed().as_millis());
                    }
                    chunk(part)?;
                    said.push_str(part);
                    Ok(())
                },
            );
            match sent {
                // The user spoke over the answer. Save what was heard, so the
                // next question can refer to it.
                Err(_) if canceled() && KEEP.load(Ordering::Relaxed) && !said.trim().is_empty() => {
                    if retain {
                        session.record_local_reply(prompt, said.trim());
                    }
                    0
                }
                other => other?,
            }
        };
        let mut result = json!({"model":model,"tokens":tokens,"ms":timer.elapsed().as_millis(),"first":first,
            "context":session.turns(),"unsaved":!retain});
        if web_missed {
            result["webMissed"] = json!(true);
        }
        if let Some(c) = context {
            let chats = self.chats.as_mut().unwrap();
            result["source"] = json!(c.source);
            chats.save_with_metrics(
                &mut session,
                c.action,
                Some(&serde_json::to_string(&result)?),
            )?;
            let (learned, waiting) = (chats.take_learned(), chats.unsaved());
            let db = chats.store.as_ref().ok_or("history")?;
            result["id"] = json!(db.active());
            result["changed"] = json!(before != memories(db)? || learned);
            if waiting != 0 {
                result["saveDelayed"] = json!(true);
            }
        }
        Ok(result)
    }

    fn speech(&mut self) -> Result<&mut assistant::Speech> {
        if self.voice.is_none() {
            self.voice = Some(assistant::Speech::start()?);
        }
        Ok(self.voice.as_mut().unwrap())
    }

    fn run(&mut self, req: &Value, op: &str) -> Result<Value> {
        if op == "actionTurn" {
            let prompt = req["prompt"].as_str().ok_or("history")?;
            let answer = req["answer"].as_str().ok_or("history")?;
            let mut meta = json!({"windows":true,"tokens":0,"ms":0,"first":0,"context":0});
            // An answer the interface wrote itself. Nothing was done on the PC.
            if req["plain"] == true {
                meta["windows"] = json!(false);
            }
            // What each step did, so a reopened chat can show and undo it.
            if req["actions"].as_array().is_some_and(|a| a.len() <= 50)
                && req["actions"].to_string().len() <= 24_000
            {
                meta["actions"] = req["actions"].clone();
            }
            if req["undone"] == true {
                meta["undone"] = json!(true);
            }
            if req["private"] == true
                || mergen_core::off_the_record(prompt)
                || req["sensitive"] == true
            {
                meta["unsaved"] = json!(true);
                return Ok(meta);
            }
            let chats = self.normal()?;
            chats.choice = None;
            let db = chats.store.as_mut().ok_or("history")?;
            if let Some(id) = req["id"].as_i64() {
                db.select(id)?.ok_or("history")?;
            } else {
                db.new_chat()?;
            }
            let turn = mergen_core::history::Turn {
                prompt: prompt.into(),
                answer: answer.into(),
                tokens: 0,
            };
            meta["id"] = json!(db.append_document(&turn, &meta.to_string(), &[])?);
            return Ok(meta);
        }
        match op {
            "extract"
                if !self
                    .manager
                    .snapshot()?
                    .models()
                    .contains_key("qwen-vision")
                    && !self.single() =>
            {
                let mut input = req.clone();
                input["ocrOnly"] = json!(true);
                return media::process(&input);
            }
            // The speech helper stays warm for the next sentence. The shell ends
            // this process after a few idle minutes.
            "voiceEnd" => return Ok(json!(true)),
            "hear" | "dictate" | "speak" => {
                let result = self.speech()?.request(op, req);
                if matches!(&result, Err(e) if e.to_string() == "voiceMissing") {
                    self.voice = None;
                    // Without the local voice, the Windows voice still works.
                    if op == "speak" {
                        return assistant::run(self, req, op);
                    }
                }
                return result;
            }
            "extract" => return media::process(req),
            "models" | "register" | "select" | "clear" | "remove" | "load" | "unload" => {
                return self.models(req, op)
            }
            "files" | "addFile" | "dropFile" | "searchFile" | "askFile" => {
                return self.docs(op, req["arg"].as_str().unwrap_or_default())
            }
            "screenPlan" => return screen::plan(self, req),
            "screenStep" => return screen::step(self, req),
            "screenList" | "screenRead" | "screenAct" | "screenVision" => {
                return assistant::run(self, req, op)
            }
            "chat" => return self.chat(req),
            "private" => {
                self.chats = None;
                return Ok(json!({}));
            }
            _ => {}
        }
        let db = self.normal()?.store.as_mut().ok_or("history")?;
        let id = req["id"].as_i64().unwrap_or(-1);
        match op {
            "delete" | "history" => {
                if op == "delete" {
                    db.delete(id)?;
                }
                let items: Vec<_> = db
                    .list()?
                    .into_iter()
                    .map(|c| json!({"id":c.id,"title":c.title,"updated":c.updated,"count":c.count}))
                    .collect();
                Ok(json!(items))
            }
            "branch" => {
                let count = req["count"].as_u64().ok_or("history")? as usize;
                Ok(json!({"id":db.branch(id,count)?}))
            }
            "reuseFile" => {
                let mut file: Value = serde_json::from_str(
                    &db.chat_file(id, req["key"].as_str().ok_or("invalidFile")?)?,
                )?;
                file.as_object_mut().ok_or("invalidFile")?.remove("index");
                Ok(file)
            }
            "open" => {
                let mut turns = Vec::new();
                db.transcript_with_sources(Some(id), |q, a, details| {
                    let meta = details.and_then(|s| serde_json::from_str::<Value>(&s).ok());
                    turns.push(json!({"question":q,"answer":a,"meta":meta}))
                })?;
                Ok(json!(turns))
            }
            "search" => {
                let fold = |s: &str| s.replace('İ', "i").to_lowercase();
                let query = fold(req["arg"].as_str().unwrap_or_default());
                let mut ids = Vec::new();
                for c in db.list()? {
                    let mut hit = false;
                    db.transcript_for(Some(c.id), |q, a| {
                        hit = hit || fold(q).contains(&query) || fold(a).contains(&query)
                    })?;
                    if hit {
                        ids.push(c.id);
                    }
                }
                Ok(json!(ids))
            }
            "memory" | "auto" | "forget" | "remember" => {
                if op == "auto" {
                    db.set_automatic(req["enabled"].as_bool().ok_or("enabled")?)?;
                }
                if op == "forget" {
                    db.forget(id)?;
                }
                if op == "remember" {
                    let label = req["label"].as_str().ok_or("label")?;
                    let mut all = db.memories()?;
                    all.extend(db.inactive()?);
                    if all.iter().any(|m| m.matches(label) && m.id != id) {
                        return Err("duplicate".into());
                    }
                    db.remember(label, req["value"].as_str().ok_or("value")?)?;
                }
                memories(db)
            }
            _ => Err("unknown".into()),
        }
    }

    fn read(&mut self, line: &mut String) -> io::Result<bool> {
        if let (Some(chats), Some(runtime)) = (&mut self.chats, &self.runtime) {
            if let Ok(mut session) = runtime.conversation() {
                return chats.read(&mut session, line);
            }
        }
        session_input::read_line(line)
    }
}

include!("desktop/gate.rs");

/// Watch the clock for reminders. No model, permissions or chat history.
fn watch_tasks(home: &Path) -> Result<()> {
    let (sender, requests) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        for line in io::stdin().lines().map_while(std::result::Result::ok) {
            if sender.send(line).is_err() {
                break;
            }
        }
    });
    mergen_core::tasks::serve(&home.join("tasks.sqlite3"), requests, emit)
}

fn main() -> Result<()> {
    let home = std::env::var_os("MERGEN_CHAT_HOME")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| "data/sohbetler".into());
    std::fs::create_dir_all(&home)?;
    if std::env::args().nth(1).as_deref() == Some("--tasks") {
        return watch_tasks(&home);
    }
    #[cfg(windows)]
    mergen_core::ollama_engine::contain_worker()?;
    let policy = Permissions::open(&home.join("permissions.sqlite"))?;
    let mut gate = Gate::default();
    let mut app = App {
        voice: None,
        web_cache: None,
        manager: ModelManager::new("data/engine-test"),
        chats: None,
        runtime: None,
        warmup: (std::env::var("MERGEN_PRELOAD").as_deref() == Ok("1")).then(|| {
            std::thread::spawn(|| {
                let cpu = low_vram();
                let engine = OllamaEngine::start_with_cpu_only(".tools/ollama", cpu).ok()?;
                let manager = ModelManager::new("data/engine-test");
                let mut runtime = ModelRuntime::new(engine);
                runtime
                    .load(
                        &manager,
                        Some(if main_available(&manager) {
                            MAIN
                        } else {
                            "qwen-fast"
                        }),
                    )
                    .ok()?;
                Some((runtime, cpu))
            })
        }),
        vision: None,
        cpu_only: false,
        main_failed: None,
    };
    read_requests();
    let mut line = String::new();
    while app.read(&mut line)? {
        ANSWERING.store(request_number(&line), Ordering::Relaxed);
        let request: Value = serde_json::from_str(&line)?;
        let operation = request["op"].as_str().unwrap_or_default().to_owned();
        let op = operation.as_str();
        match gate.dispatch(&mut app, request, &policy) {
            Ok(result) => emit(json!({"done":true,"result":result}))?,
            Err(err) => {
                let reason = err.to_string();
                let code = match reason.as_str() {
                    _ if canceled() => "canceled",
                    "focus" | "blocked" | "unsupported" | "timeout" => reason.as_str(),
                    "notFound" | "tooLarge" | "inUse" | "protected" | "changed" | "folder"
                    | "permission" | "length" | "duplicate" | "history" | "invalidFile"
                    | "emptyFile" | "ocrUnavailable" | "voiceMissing" | "noSpeech"
                    | "fileQuestion" => reason.as_str(),
                    _ if reason.contains("çok uzun") => "length",
                    _ if op == "chat" || op == "load" => "engine",
                    _ => "operation",
                };
                emit(json!({"error":code}))?;
            }
        }
        line.clear();
    }
    Ok(())
}

#[cfg(test)]
mod routing_tests {
    use super::*;
    #[test]
    fn answers_carry_the_number_of_their_request() {
        assert_eq!(request_number("{\"rid\":17,\"op\":\"chat\"}"), 17);
        assert_eq!(request_number("{\"op\":\"chat\",\"rid\":17}"), 0);
        let line = numbered(&json!({"done":true,"result":{"a":1}}), 17);
        assert_eq!(line, "{\"done\":true,\"result\":{\"a\":1},\"rid\":17}");
        assert_eq!(numbered(&json!({"text":"x"}), 0), "{\"text\":\"x\"}");
    }
    #[test]
    fn bilingual_auto_ignores_legacy_overrides() {
        assert_eq!(route(&json!({"prompt":"Hello"})), "qwen-fast");
        assert_eq!(
            route(&json!({"prompt":"Algoritmayı adım adım incele"})),
            "qwen-chat"
        );
        assert_eq!(
            route(&json!({"prompt":"Find the logical error"})),
            "qwen-chat"
        );
        assert_eq!(
            route(&json!({"prompt":"Debug this","mode":"fast"})),
            "qwen-chat"
        );
        assert_eq!(
            route(&json!({"prompt":"Selam","mode":"thinking"})),
            "qwen-fast"
        );
    }
}
