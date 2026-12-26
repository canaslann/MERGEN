use super::{chunk, emit, json, App, Instant, Result, Value};
use mergen_core::history::Turn;
use mergen_core::ollama_engine::Conversation;
use std::io::{self, BufRead, BufReader, Write};
use std::process::{Command, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::time::Duration;

/// How long a helper may stay silent, and how long it may take altogether.
fn limits(op: &str) -> (Duration, Duration) {
    let (quiet, total) = match op {
        "web" => (60, 60),
        // Reads attachments. Scanned pages report nothing until all are done.
        "extract" => (super::documents::OCR_SECONDS, super::documents::OCR_SECONDS),
        // These report their progress.
        "analysis" | "compare" => (300, 1800),
        _ => (600, 600),
    };
    (Duration::from_secs(quiet), Duration::from_secs(total))
}

// Streamed separately from the JSON payload. The combined Python modules
// exceed the Windows command-line limit.
const SCRIPT: &str = concat!(
    "MERGEN_RECALL_WORKER = True\n",
    "WINDOWS_OCR = r'''",
    include_str!("../../../../python/windows_ocr.ps1"),
    "'''\n",
    include_str!("../../../../python/visual_reader.py"),
    "\n",
    include_str!("../../../../python/documents.py"),
    "\n",
    include_str!("../../../../python/full_document.py"),
    "\n",
    include_str!("../../../../python/compare_documents.py"),
    "\n",
    include_str!("../../../../python/web_search.py"),
    "\n",
    include_str!("../../../../python/desktop_media.py")
);

fn python() -> Command {
    let mut cmd = Command::new("python");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.args([
        "-I",
        "-X",
        "utf8",
        "-c",
        &format!(
            "import sys;exec(sys.stdin.buffer.read({}).decode('utf8'))",
            SCRIPT.len()
        ),
        ".tools",
    ]);
    cmd
}

fn checked(value: Value) -> Result<Value> {
    match value["error"].as_str() {
        Some(code) => Err(code.to_owned().into()),
        None => Ok(value),
    }
}

/// Answers questions about attached files. It stays open between questions,
/// because loading its encoder takes longer than answering. It ends by itself
/// after idle minutes.
pub(super) struct Helper {
    // First, so that it ends before its pipes close.
    _child: super::documents::Running,
    requests: Sender<Vec<u8>>,
    lines: Receiver<io::Result<String>>,
}

impl Helper {
    fn start() -> io::Result<Self> {
        let mut child = python()
            .arg("--serve")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()?;
        let mut input = child.stdin.take().unwrap();
        let output = BufReader::new(child.stdout.take().unwrap());
        let (requests, waiting) = mpsc::channel::<Vec<u8>>();
        // Files can be large. Writing here would delay a cancel.
        std::thread::spawn(move || {
            let mut write = |bytes: &[u8]| input.write_all(bytes).and_then(|()| input.flush());
            if write(SCRIPT.as_bytes()).is_ok() {
                for bytes in waiting {
                    if write(&bytes).is_err() {
                        break;
                    }
                }
            }
        });
        let (sender, lines) = mpsc::channel();
        std::thread::spawn(move || {
            for line in output.lines() {
                if sender.send(line).is_err() {
                    break;
                }
            }
        });
        Ok(Self {
            requests,
            lines,
            _child: super::documents::Running(child),
        })
    }

    /// None when the helper ended instead of answering. After an error a late
    /// answer may still arrive, so the helper must not be used again.
    fn ask(
        &self,
        req: &Value,
        (quiet, total): (Duration, Duration),
        stopped: impl Fn() -> bool,
        mut progress: impl FnMut(Value) -> io::Result<()>,
    ) -> io::Result<Option<Value>> {
        let mut bytes = serde_json::to_vec(req)?;
        bytes.push(b'\n');
        if self.requests.send(bytes).is_err() {
            return Ok(None);
        }
        let start = Instant::now();
        let mut heard = start;
        loop {
            match self.lines.recv_timeout(Duration::from_millis(50)) {
                Ok(line) => {
                    heard = Instant::now();
                    let event: Value = serde_json::from_str(&line?)?;
                    if event.get("progress").is_none() {
                        return Ok(Some(event));
                    }
                    progress(event)?;
                }
                Err(RecvTimeoutError::Disconnected) => return Ok(None),
                Err(RecvTimeoutError::Timeout) => {}
            }
            if stopped() {
                return Err(io::Error::new(io::ErrorKind::Interrupted, "canceled"));
            }
            if heard.elapsed() > quiet || start.elapsed() > total {
                return Err(io::Error::new(io::ErrorKind::TimedOut, "timeout"));
            }
        }
    }
}

/// Run one request in its own process. Web pages and new files are read here,
/// away from the helper that holds the text of earlier ones.
pub fn process(req: &Value) -> Result<Value> {
    let mut value = Value::Null;
    let finished = super::documents::supervise(
        python(),
        |input| {
            let mut input = std::io::BufWriter::new(input);
            input.write_all(SCRIPT.as_bytes())?;
            serde_json::to_writer(&mut input, req)?;
            input.flush()
        },
        limits(req["op"].as_str().unwrap_or_default()),
        super::canceled,
        |line| {
            let event: Value = serde_json::from_str(&line)?;
            if event.get("progress").is_some() {
                emit(event)?;
            } else {
                value = event;
            }
            Ok(())
        },
    )?;
    if !finished || value.is_null() {
        return Err("invalidFile".into());
    }
    checked(value)
}

fn clipped(s: &str, limit: usize) -> String {
    let mut end = limit.min(s.len());
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    s[..end].to_owned()
}

// Keep each final citation tied to a contiguous group from just one file.
fn groups(scan: &Value) -> Result<Vec<Value>> {
    let docs = scan.as_array().ok_or("invalidFile")?;
    let mut groups = vec![];
    for (i, doc) in docs.iter().enumerate() {
        let rows = doc["sections"].as_array().ok_or("invalidFile")?;
        let slots = rows
            .len()
            .min(4 / docs.len() + usize::from(i < 4 % docs.len()));
        for j in 0..slots {
            let batch = &rows[j * rows.len() / slots..(j + 1) * rows.len() / slots];
            groups.push(
                json!({"name":doc["name"],"mode":"analysis","sections":batch,
                "page":batch[0]["page"],"part":batch[0]["part"]}),
            );
        }
    }
    Ok(groups)
}

fn condense(session: &Conversation<'_>, prompt: &str, sources: &mut [Value]) -> Result<()> {
    let slots = sources.len();
    let limit = (1090 - prompt.len()) / slots - if slots > 1 { 43 } else { 0 };
    let mut done = 0;
    let total: usize = sources
        .iter()
        .map(|s| {
            let n = s["sections"].as_array().unwrap().len();
            if n > 4 {
                n.div_ceil(4) + 1
            } else {
                1
            }
        })
        .sum();
    for source in sources {
        let rows = source["sections"].as_array().unwrap();
        let mut notes: Vec<_> = rows
            .iter()
            .map(|r| {
                let context = r["context"].as_str().unwrap();
                let quote = r["text"].as_str().unwrap();
                let selected = if context.len() <= limit / rows.len() {
                    context
                } else {
                    quote
                };
                selected.replace("<|", "< |")
            })
            .collect();
        while notes.len() > 1 {
            let mut next = vec![];
            for batch in notes.chunks(4) {
                emit(
                    json!({"progress":{"phase":"merge","done":done,"total":total,"percent":55+35*done/total}}),
                )?;
                done += 1;
                let combined = batch.join(" ");
                if batch.len() == 1 || combined.len() <= limit {
                    next.push(combined);
                    continue;
                }
                let question=format!("In the language of the question, give one short factual sentence. Keep names and numbers. Question: {prompt}");
                let size = (1080 - question.len()) / batch.len();
                let excerpts: Vec<_> = batch.iter().map(|s| clipped(s, size)).collect();
                let mut note = String::new();
                session.answer_document(&question, &excerpts, |s| {
                    note.push_str(s);
                    Ok(())
                })?;
                for id in 1..=4 {
                    note = note.replace(&format!("[{id}]"), "");
                }
                next.push(note.trim().replace("<|", "< |"));
            }
            notes = next;
        }
        source["text"] = json!(clipped(&notes[0], limit));
    }
    emit(json!({"progress":{"phase":"write","percent":95}}))?;
    Ok(())
}

impl App {
    fn ask_media(&mut self, req: &Value) -> Result<Value> {
        let limits = limits(req["op"].as_str().unwrap_or_default());
        loop {
            // Taken out, so that any failure below also ends the helper.
            let open = self.media.take();
            let reused = open.is_some();
            let helper = match open {
                Some(helper) => helper,
                None => Helper::start()?,
            };
            let mut silent = true;
            let answer = helper.ask(req, limits, super::canceled, |event| {
                silent = false;
                emit(event)
            })?;
            if let Some(value) = answer {
                self.media = Some(helper);
                return checked(value);
            }
            // It may have closed for idleness just before this request.
            if !(reused && silent) {
                return Err("invalidFile".into());
            }
        }
    }

    pub(super) fn document_turn(
        &mut self,
        req: &Value,
        private: bool,
        retain: bool,
    ) -> Result<Value> {
        let prompt = req["prompt"].as_str().ok_or("prompt")?;
        if prompt.len() > 480 {
            return Err("fileQuestion".into());
        }
        let files = req["files"].as_array().ok_or("invalidFile")?;
        if files.is_empty() || files.len() > 4 {
            return Err("invalidFile".into());
        }
        let chat = req["id"].as_i64();
        let visual = files.iter().any(|file| file["vision"] == true);
        let model = if visual {
            "qwen-vision"
        } else {
            self.routed(req)?
        };
        let compare = req["compare"] == true && !visual;
        if compare && files.len() < 2 {
            return Err("invalidFile".into());
        }
        let full = req["analysis"] == true && !compare && !visual;
        // Results saved by an earlier way of comparing are not shown again.
        let version = if compare { 2 } else { 1 };
        let mut cached = None;
        if (full || compare)
            && req["regenerate"] != true
            && retain
            && !private
            && chat.is_some()
            && files
                .iter()
                .all(|f| f.get("parts").is_none() && f.get("packed").is_none())
        {
            let db = self.normal()?.store.as_ref().ok_or("history")?;
            db.transcript_with_sources(chat, |q, a, details| {
                if q != prompt || cached.is_some() {
                    return;
                }
                if let Some(meta) = details.and_then(|v| serde_json::from_str::<Value>(&v).ok()) {
                    if meta["analysisVersion"] == version
                        && meta["model"] == model
                        && meta["comparison"].is_object() == compare
                        && meta["files"] == req["files"]
                    {
                        cached = Some((a.to_owned(), meta));
                    }
                }
            })?;
        }
        let start = Instant::now();
        let mut snapshots = Vec::new();
        let (answer, tokens, mut result) = if let Some((answer, mut meta)) = cached {
            chunk(&answer)?;
            meta["cached"] = json!(true);
            meta["tokens"] = json!(0);
            meta["ms"] = json!(0);
            meta["first"] = json!(0);
            (answer, 0, meta)
        } else {
            let mut inputs = Vec::new();
            let mut labels = Vec::new();
            let mut images = Vec::new();
            for (i, file) in files.iter().enumerate() {
                let key = file["key"].as_str().ok_or("invalidFile")?;
                let mut original = None;
                let mut doc = if file["parts"].is_array() || file["packed"].is_string() {
                    // Serialized SQLite indexes come only from our own local worker.
                    let mut fresh = file.clone();
                    fresh.as_object_mut().unwrap().remove("index");
                    fresh
                } else {
                    if private {
                        return Err("invalidFile".into());
                    }
                    let db = self.normal()?.store.as_ref().ok_or("history")?;
                    let snapshot = db.chat_file(chat.ok_or("history")?, key)?;
                    let saved = serde_json::from_str(&snapshot)?;
                    original = Some(snapshot);
                    saved
                };
                if retain && !private && doc["index"]["version"] != 1 {
                    emit(
                        json!({"progress":{"phase":"index","file":i+1,"files":files.len(),"percent":i*100/files.len()}}),
                    )?;
                    let index = self.ask_media(&json!({"op":"index","file":doc}))?;
                    doc["index"] = index;
                    let snapshot = serde_json::to_string(&doc)?;
                    if let Some(old) = original {
                        self.normal()?
                            .store
                            .as_ref()
                            .ok_or("history")?
                            .cache_file_index(chat.ok_or("history")?, key, &old, &snapshot)?;
                    } else {
                        snapshots.push((key.to_owned(), snapshot));
                    }
                }
                let mut label = json!({"key":key,"name":doc["name"],"size":doc["size"]});
                if let Some(image) = doc.as_object_mut().and_then(|d| d.remove("image")) {
                    images.push((i, image));
                }
                for field in ["vision", "ocr", "chart", "dimensionsOnly", "partialOcr"] {
                    if let Some(value) = doc.get(field) {
                        label[field] = value.clone();
                    }
                }
                if doc["index"]["version"] == 1 {
                    label["indexed"] = json!(true);
                }
                labels.push(label);
                inputs.push(doc);
            }
            let op = if compare {
                "compare"
            } else if full {
                "analysis"
            } else {
                "passages"
            };
            let mut hits = if op == "passages"
                && inputs.iter().all(|d| {
                    d["parts"].as_array().is_some_and(|a| {
                        a.len() == 1
                            && a[0][1]
                                .as_str()
                                .is_some_and(|s| s.len() <= 460 / files.len())
                    })
                }) {
                Value::Array(inputs.iter().map(|d|json!({"mode":"excerpt","reranked":false,"name":d["name"],"page":d["parts"][0][0],"part":1,"text":d["parts"][0][1]})).collect())
            } else {
                self.ask_media(
                    &json!({"op":op,"prompt":prompt,"previous":req["previous"],"files":inputs}),
                )?
            };
            let mut comparison = Value::Null;
            let summary = hits
                .get("summary")
                .and_then(Value::as_str)
                .map(str::to_owned);
            if compare {
                comparison = hits["comparison"].take();
                hits = hits["sources"].take();
            }
            if compare {
                emit(json!({"progress":{"phase":"write","percent":95}}))?;
            }
            let (answer, tokens, first) = if let Some(summary) = summary {
                chunk(&summary)?;
                (summary, 0, Some(start.elapsed().as_millis()))
            } else {
                if full {
                    let session = self.load(model)?.conversation()?;
                    let mut grouped = groups(&hits)?;
                    condense(&session, prompt, &mut grouped)?;
                    hits = Value::Array(grouped);
                }
                let passages: Vec<_> = hits
                    .as_array()
                    .ok_or("invalidFile")?
                    .iter()
                    .filter_map(|h| {
                        let text = h["text"].as_str()?;
                        let passage = if files.len() > 1 {
                            let name = h["name"].as_str()?;
                            let mut end = name.len().min(40);
                            while !name.is_char_boundary(end) {
                                end -= 1;
                            }
                            format!("{} - {text}", &name[..end])
                        } else {
                            text.to_owned()
                        };
                        Some(passage.replace("<|", "< |"))
                    })
                    .collect();
                let mut first = None;
                let mut answer = String::new();
                let mut receive = |s: &str| {
                    if !s.is_empty() {
                        first.get_or_insert(start.elapsed().as_millis());
                    }
                    answer.push_str(s);
                    chunk(s)
                };
                let tokens = if visual {
                    let pictures = images
                        .iter()
                        .map(|(_, v)| v.as_str().ok_or("invalidFile"))
                        .collect::<std::result::Result<Vec<_>, _>>()?;
                    let mut evidence = String::new();
                    for (i, part) in passages.iter().enumerate() {
                        evidence.push_str(&format!("[{}] {part}\n", i + 1));
                    }
                    for (order, (i, _)) in images.iter().enumerate() {
                        evidence.push_str(&format!(
                            "Image {} is {}\n",
                            order + 1,
                            labels[*i]["name"]
                        ));
                    }
                    let fast = if req["detail"] != true && !self.single() {
                        self.fast_image(prompt, &pictures, &evidence).ok()
                    } else {
                        None
                    };
                    if let Some((answer, count)) = fast {
                        receive(&answer)?;
                        count
                    } else {
                        self.load(model)?.conversation()?.answer_images(
                            prompt,
                            &pictures,
                            &evidence,
                            &mut receive,
                        )?
                    }
                } else {
                    self.load(model)?.conversation()?.answer_document(
                        prompt,
                        &passages,
                        &mut receive,
                    )?
                };
                (answer, tokens, first)
            };
            let mut result = json!({"model":model,"files":labels,"sources":hits,"tokens":tokens,"ms":start.elapsed().as_millis(),
            "first":first,"unsaved":!retain,"context":0});
            if compare {
                result["comparison"] = comparison;
            }
            if full || compare {
                result["analysisVersion"] = json!(version);
            }
            (answer, tokens, result)
        };
        if retain && !private {
            let chats = self.normal()?;
            chats.choice = None;
            let db = chats.store.as_mut().ok_or("history")?;
            match chat {
                Some(id) => {
                    db.select(id)?.ok_or("history")?;
                }
                None => db.new_chat()?,
            }
            let turn = Turn {
                prompt: prompt.into(),
                answer,
                tokens: tokens.min(512) as usize,
            };
            let id = db.append_document(&turn, &serde_json::to_string(&result)?, &snapshots)?;
            result["id"] = json!(id);
        }
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn question(prompt: &str) -> Value {
        json!({"op":"passages","prompt":prompt,"files":[{"name":"a.txt",
            "parts":[[1,"The code is KUZ-18."],[2,"The city is Bursa."]]}]})
    }

    #[test]
    fn one_helper_answers_several_questions() {
        let limits = (Duration::from_secs(60), Duration::from_secs(60));
        let helper = Helper::start().unwrap();
        let ask = |req: &Value| helper.ask(req, limits, || false, |_| Ok(()));
        let first = ask(&question("KUZ-18")).unwrap().unwrap();
        assert_eq!(first[0]["page"], 1);
        // A request that fails leaves the helper ready for the next one.
        let failed = ask(&json!({"op":"passages"})).unwrap().unwrap();
        assert!(checked(failed).is_err());
        let second = ask(&question("Bursa")).unwrap().unwrap();
        assert_eq!(second[0]["page"], 2);
        let stopped = helper.ask(&question("Bursa"), limits, || true, |_| Ok(()));
        if let Err(error) = stopped {
            assert_eq!(error.to_string(), "canceled");
        }
    }

    #[test]
    fn a_closed_helper_is_noticed() {
        let limits = (Duration::from_secs(60), Duration::from_secs(60));
        let mut helper = Helper::start().unwrap();
        helper._child.0.kill().unwrap();
        helper._child.0.wait().unwrap();
        let answer = helper.ask(&question("Bursa"), limits, || false, |_| Ok(()));
        assert!(answer.unwrap().is_none());
    }
}
