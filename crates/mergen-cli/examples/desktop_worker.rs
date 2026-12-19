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
    time::Instant,
};

// CLI notifications must not be mixed into the response stream.
macro_rules! println { ($($args:tt)*) => { eprintln!($($args)*) }; }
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
#[allow(dead_code)]
#[path = "../src/session_input.rs"]
mod session_input;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
type Runtime = ModelRuntime<OllamaEngine>;

fn emit(value: Value) -> io::Result<()> {
    let mut out = io::stdout().lock();
    writeln!(out, "{value}")?;
    out.flush()
}
fn chunk(text: &str) -> io::Result<()> {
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
    manager: ModelManager,
    chats: Option<saved_chats::Chats>,
    runtime: Option<Runtime>,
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

impl App {
    fn load(&mut self, id: &str) -> Result<&Runtime> {
        if self
            .runtime
            .as_ref()
            .and_then(|r| r.loaded_model())
            .map(|m| m.id())
            != Some(id)
        {
            self.runtime = None;
            let cpu_only = id.starts_with("qwen-") && id != "qwen-test" && low_vram();
            emit(json!({"loading":if cpu_only {"CPU"}else{"GPU"}}))?;
            let mut engine = ModelRuntime::new(OllamaEngine::start_with_cpu_only(
                ".tools/ollama",
                cpu_only,
            )?);
            engine.load(&self.manager, Some(id))?;
            self.runtime = Some(engine);
        }
        Ok(self.runtime.as_ref().unwrap())
    }

    fn models(&mut self, req: &Value, op: &str) -> Result<Value> {
        let id = req["id"].as_str().unwrap_or_default();
        match op {
            "register" => self
                .manager
                .register(id, Path::new(req["path"].as_str().ok_or("path")?))?,
            "select" => self.manager.select(id)?,
            "clear" => self.manager.clear_selection()?,
            "remove" => {
                self.manager.remove(id)?;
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
                self.load(id)?;
            }
            "unload" => self.runtime = None,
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
        let loaded = self
            .runtime
            .as_ref()
            .and_then(|r| r.loaded_model())
            .map(|m| m.id());
        let gpu = self.runtime.as_ref().and_then(|r| r.gpu_memory().ok());
        Ok(
            json!({"rows":rows,"selected":registry.active().map(|m| m.id()),"loaded":loaded,"gpu":gpu}),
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

    fn chat(&mut self, req: &Value) -> Result<Value> {
        let prompt = req["prompt"].as_str().ok_or("prompt")?;
        // Route conversational commands before any retrieval, inference or storage.
        if let Some(command) = session_input::parse(prompt) {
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
        if !private && retain {
            self.normal()?;
        }
        self.load("qwen-fast")?;
        let runtime = self.runtime.as_ref().unwrap();
        let mut session = runtime.conversation()?;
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
            context = Some(chats.context(prompt, session.turns(), true)?);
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
            let tokens = session.send_with_context(
                prompt,
                context.as_ref().map_or(&[], |c| &c.memories[..]),
                retain,
                context.as_ref().and_then(|c| c.excerpt.as_deref()),
                |part| {
                    first.get_or_insert(timer.elapsed().as_millis());
                    chunk(part)
                },
            )?;
            tokens
        };
        let mut result = json!({"tokens":tokens,"ms":timer.elapsed().as_millis(),"first":first,
            "context":session.turns(),"unsaved":!retain});
        if let Some(c) = context {
            let chats = self.chats.as_mut().unwrap();
            result["source"] = json!(c.source);
            chats.save(&mut session, c.action)?;
            let db = chats.store.as_ref().ok_or("history")?;
            result["id"] = json!(db.active());
            result["changed"] = json!(before != memories(db)?);
        }
        Ok(result)
    }

    fn run(&mut self, req: &Value, op: &str) -> Result<Value> {
        match op {
            "extract" | "dictate" => return media::process(req),
            "models" | "register" | "select" | "clear" | "remove" | "load" | "unload" => {
                return self.models(req, op)
            }
            "files" | "addFile" | "dropFile" | "searchFile" | "askFile" => {
                return self.docs(op, req["arg"].as_str().unwrap_or_default())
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

fn main() -> Result<()> {
    let mut app = App {
        manager: ModelManager::new("data/engine-test"),
        chats: None,
        runtime: None,
    };
    let mut line = String::new();
    while app.read(&mut line)? {
        let request: Value = serde_json::from_str(&line)?;
        let op = request["op"].as_str().unwrap_or_default();
        match app.run(&request, op) {
            Ok(result) => emit(json!({"done":true,"result":result}))?,
            Err(err) => {
                let reason = err.to_string();
                let code = match reason.as_str() {
                    "length" | "duplicate" | "history" | "invalidFile" | "emptyFile"
                    | "voiceMissing" | "noSpeech" | "fileQuestion" => reason.as_str(),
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
