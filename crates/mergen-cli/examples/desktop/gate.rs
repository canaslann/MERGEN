use mergen_core::permissions::Permissions;

#[derive(Default)]
struct Gate {
    recording: Option<(String, Instant, bool)>,
    upload: Option<(Value, Instant, i64)>,
    pending: Option<(Value, Instant)>,
}

impl Gate {
    fn dispatch(&mut self, app: &mut App, mut req: Value, policy: &Permissions) -> Result<Value> {
        let pending = self.pending.take();
        let mut reply = None;
        if req["op"] == "decision" {
            let (original, when) = pending.ok_or("permission")?;
            reply = Some(req["approve"] == true && when.elapsed().as_secs() < 120);
            req = original;
        }
        let operation = req["op"].as_str().unwrap_or_default().to_owned();
        let op = operation.as_str();
        if let Some(obj) = req.as_object_mut() {
            obj.remove("_checked_path");
        }
        if op == "extract" {
            if let Some((grant, start, id)) = self.upload.take() {
                if grant["name"] == req["name"]
                    && grant["key"] == req["key"]
                    && start.elapsed().as_secs() < 120
                    && grant["private"] == req["private"]
                {
                    policy.finish(id, "ok")?;
                    reply = Some(true);
                }
            }
        }
        let prompt = req["prompt"].as_str().unwrap_or_default();
        let private = req["private"] == true || mergen_core::off_the_record(prompt);
        let tool = match op {
            "permissions" => return policy.snapshot(),
            "toolResult" => {
                policy.finish(
                    req["ticket"].as_i64().unwrap_or_default(),
                    if req["ok"] == true { "ok" } else { "failed" },
                )?;
                return Ok(json!(true));
            }
            "paste" => "clipboard",
            "webLink" => "web",
            "dictate" => {
                if let Some((key, start, secret)) = self.recording.take() {
                    if req["capture"] == key && start.elapsed().as_secs() < 180 && secret == private
                    {
                        reply = Some(true);
                    }
                }
                "microphone"
            }
            "extractPath" => "files",
            "setPermission" => {
                self.recording = None;
                self.upload = None;
                policy.set(
                    req["tool"].as_str().unwrap_or_default(),
                    req["mode"].as_str().unwrap_or_default(),
                )?;
                return policy.snapshot();
            }
            "microphone" | "clipboard" => op,
            "extract" | "addFile" | "dropFile" | "searchFile" | "askFile" | "reuseFile"
            | "files" | "attachment" => "files",
            "chat" if req["files"].as_array().is_some_and(|f| !f.is_empty()) => "files",
            "chat"
                if !private
                    && session_input::parse(prompt).is_none()
                    && web::enabled(&req, prompt) =>
            {
                "web"
            }
            _ => return app.run(&req, op),
        };
        if !policy.check(tool, op, reply, private)? {
            let detail = match op {
                "webLink" => &req["url"],
                "extractPath" | "addFile" | "dropFile" => &req["arg"],
                "attachment" | "extract" => &req["name"],
                "chat" if tool == "web" => &req["prompt"],
                _ => &Value::Null,
            };
            let challenge = json!({"challenge":{"tool":tool,"action":op,"detail":detail}});
            self.pending = Some((req, Instant::now()));
            return Ok(challenge);
        }
        let id = if private { 0 } else { policy.last_id() };
        if op == "paste" && req["text"] == true {
            return Ok(json!({"clipboardRead":true,"ticket":id}));
        }
        if op == "webLink" {
            return Ok(json!({"external":req["url"],"ticket":id}));
        }
        if op == "microphone" {
            self.recording = req["capture"]
                .as_str()
                .filter(|k| !k.is_empty())
                .map(|k| (k.to_owned(), Instant::now(), private));
        }
        if matches!(op, "microphone" | "clipboard" | "paste") {
            return Ok(json!({"ticket":id}));
        }
        if matches!(op, "extract" | "attachment") && !policy.root()?.is_empty() {
            policy.finish(id, "scope")?;
            return Err("folder".into());
        }
        if op == "attachment" {
            self.upload = Some((req, Instant::now(), id));
            return Ok(json!({"ticket":id}));
        }
        if matches!(op, "addFile" | "extractPath") {
            let Ok(path) = policy.file(Path::new(req["arg"].as_str().unwrap_or_default())) else {
                policy.finish(id, "scope")?;
                return Err("folder".into());
            };
            if op == "extractPath" {
                let name = Path::new(&path)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .ok_or("invalidFile")?;
                req = json!({"op":"extract","key":req["key"],"name":name,"_checked_path":path});
            } else {
                req["arg"] = json!(path);
            }
        }
        let result = app.run(&req, if op == "extractPath" { "extract" } else { op });
        policy.finish(id, if result.is_ok() { "ok" } else { "failed" })?;
        result
    }
}
