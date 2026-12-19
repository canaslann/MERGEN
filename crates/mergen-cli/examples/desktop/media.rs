use super::{chunk, json, App, Instant, Result, Value};
use mergen_core::history::Turn;
use std::io::Write;
use std::process::{Command, Stdio};

pub fn process(req: &Value) -> Result<Value> {
    let mut cmd = Command::new("python");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd
        .args([
            "-I",
            "-X",
            "utf8",
            "-c",
            concat!(
                "MERGEN_RECALL_WORKER = True\n",
                include_str!("../../../../python/documents.py"),
                "\n",
                include_str!("../../../../python/desktop_media.py")
            ),
            ".tools",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()?;
    child
        .stdin
        .take()
        .unwrap()
        .write_all(&serde_json::to_vec(req)?)?;
    let output = child.wait_with_output()?;
    let value: Value = serde_json::from_slice(&output.stdout)?;
    if let Some(code) = value["error"].as_str() {
        return Err(code.to_owned().into());
    }
    Ok(value)
}

impl App {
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
        let mut snapshots = Vec::new();
        let mut inputs = Vec::new();
        let mut labels = Vec::new();
        for file in files {
            let key = file["key"].as_str().ok_or("invalidFile")?;
            let doc = if file["parts"].is_array() || file["packed"].is_string() {
                if retain && !private {
                    snapshots.push((key.to_owned(), serde_json::to_string(file)?));
                }
                file.clone()
            } else {
                if private {
                    return Err("invalidFile".into());
                }
                let db = self.normal()?.store.as_ref().ok_or("history")?;
                serde_json::from_str(&db.chat_file(chat.ok_or("history")?, key)?)?
            };
            labels.push(json!({"key":key,"name":doc["name"],"size":doc["size"]}));
            inputs.push(doc);
        }
        let hits = process(
            &json!({"op":"passages","prompt":prompt,"previous":req["previous"],"files":inputs}),
        )?;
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
        let session = self.load("qwen-fast")?.conversation()?;
        let start = Instant::now();
        let mut first = None;
        let mut answer = String::new();
        let tokens = session.answer_document(prompt, &passages, |s| {
            first.get_or_insert(start.elapsed().as_millis());
            answer.push_str(s);
            chunk(s)
        })?;
        let mut result = json!({"files":labels,"sources":hits,"tokens":tokens,"ms":start.elapsed().as_millis(),
            "first":first,"unsaved":!retain,"context":0});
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
