use mergen_core::permissions::Permissions;
#[path = "windows.rs"]
mod windows;
#[path = "system.rs"]
mod system;
#[path = "agent.rs"]
mod agent;
use system::SETTINGS;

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
            if reply.is_none() {
                obj.remove("approvedRoot");
            }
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
        if windows::ACTIONS.contains(&op) && windows::place(&req)?.is_some() && reply.is_none() {
            req["approvedRoot"] = json!(windows::root_for(policy, &req)?);
        }
        // An automatic search is optional. If web is off for the assistant,
        // answer locally instead of rejecting the question.
        if op == "chat" && req["web"] == "auto" {
            let rules = policy.snapshot()?;
            if rules["web"] == "block" || rules["paused"] == true {
                req["web"] = json!("off");
            }
        }
        let prompt = req["prompt"].as_str().unwrap_or_default();
        let private = req["private"] == true || mergen_core::off_the_record(prompt);
        let tool = match op {
            // The permission kept its first name, so a block the user set stays.
            "screenPlan" | "screenStep" => {
                if policy.snapshot()?["screen"] == "block" {
                    return Err("permission".into());
                }
                "hermes"
            }
            "screenList" | "screenRead" | "screenAct" | "screenVision" => "screen",
            // Planning changes nothing. Every step passes this gate by itself.
            "actionPlan" => return agent::plan(app, &req, policy),
            "compose" => return agent::compose(app, &req),
            "openApp" | "closeApp" => {
                system::app_name(&req)?;
                "apps"
            }
            op if system::OPS.contains(&op) => {
                system::check(&req, op)?;
                system::tool(op)
            }
            "terminalInfo" if matches!(req["command"].as_str(), Some("hostname" | "whoami")) => {
                "terminal"
            }
            "terminalInfo" => return Err("permission".into()),
            "permissions" => return policy.snapshot(),
            "toolResult" => {
                policy.finish(
                    req["ticket"].as_i64().unwrap_or_default(),
                    if req["ok"] == true { "ok" } else { "failed" },
                )?;
                return Ok(json!(true));
            }
            op if windows::ACTIONS.contains(&op) => "files",
            "paste" => "clipboard",
            "webLink" => {
                let url = req["url"].as_str().unwrap_or_default();
                if !url.starts_with("https://")
                    || url.len() > 2000
                    || url.chars().any(|c| c.is_control() || c.is_whitespace())
                {
                    return Err("permission".into());
                }
                "web"
            }
            // One approval covers one open microphone, not every sentence. The
            // block and stop switches still apply to each piece of audio.
            "hear" | "dictate"
                if self.recording.as_ref().is_some_and(|(key, start, secret)| {
                    req["capture"] == *key
                        && start.elapsed().as_secs() < 180
                        && *secret == private
                }) =>
            {
                let rules = policy.snapshot()?;
                if rules["paused"] == true || rules["microphone"] == "block" {
                    self.recording = None;
                    return Err("permission".into());
                }
                if let Some(grant) = &mut self.recording {
                    grant.1 = Instant::now();
                }
                return app.run(&req, op);
            }
            "hear" | "dictate" => "microphone",
            "voiceEnd" => {
                self.recording = None;
                return Ok(json!(true));
            }
            "extractPath" => "files",
            "setPermission" => {
                app.voice = None;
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
                    && recall::lookback(prompt).is_none()
                    && web::enabled(&req, prompt) =>
            {
                "web"
            }
            _ => return app.run(&req, op),
        };
        let allowed = policy.check(tool, op, reply, private)?;
        // Pick the free name before asking or creating. A reply keeps it.
        if reply.is_none()
            && req["unnamed"] == true
            && matches!(op, "createFolder" | "createText")
        {
            req["path"] = json!(windows::unnamed(policy, &req, op)?);
        }
        if !allowed {
            let description = json!(format!(
                "{}\n{}{}{}",
                req["approvedRoot"].as_str().unwrap_or(&policy.root()?),
                req["path"].as_str().unwrap_or(""),
                if let Some(to) = req["to"].as_str() {
                    format!(" → {to}")
                } else {
                    String::new()
                },
                if let Some(content) = req["content"].as_str() {
                    format!("\n\n{content}")
                } else {
                    String::new()
                }
            ));
            let screen_detail = json!(format!(
                "{}\n{}  {}\n{}{}",
                req["target"]["title"].as_str().unwrap_or(""),
                req["kind"].as_str().unwrap_or(""),
                req["identity"]
                    .as_str()
                    .and_then(|s| s.split_once('|'))
                    .map(|(_, label)| label)
                    .unwrap_or(""),
                if req["x"].is_number() {
                    format!("({},{}) ", req["x"], req["y"])
                } else {
                    String::new()
                },
                req["text"].as_str().unwrap_or("")
            ));
            let system_detail = json!([&req["app"], &req["command"], &req["value"], &req["content"]]
                .iter()
                .filter_map(|v| v.as_str().map(str::to_owned).or(v.as_u64().map(|n| n.to_string())))
                .collect::<Vec<_>>()
                .join(" · "));
            let detail = match op {
                "screenRead" | "screenAct" => &screen_detail,
                "screenPlan" | "screenStep" | "screenVision" => &req["prompt"],
                op if windows::ACTIONS.contains(&op) => &description,
                "openApp" | "closeApp" => &req["app"],
                "terminalInfo" => &req["command"],
                "webLink" => &req["url"],
                "openFolder" | "openDocument" => &req["path"],
                op if system::OPS.contains(&op) => &system_detail,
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
        if matches!(op, "openApp" | "closeApp") {
            return Ok(
                json!({"appAction":op,"name":req["app"],"ticket":id,"tr":req["tr"]==true,
                "direct":policy.direct()?,"exact":req["exact"]==true}),
            );
        }
        if system::OPS.contains(&op) {
            let mut act = system::check(&req, op)?;
            if matches!(op, "openFolder" | "openDocument" | "screenshot") {
                act["path"] = match windows::opened(policy, &req, op) {
                    Ok(path) => json!(path),
                    Err(error) => {
                        policy.finish(id, "failed")?;
                        return Err(error);
                    }
                };
            }
            act["ticket"] = json!(id);
            return Ok(act);
        }
        if op == "terminalInfo" {
            let result = windows::terminal(req["command"].as_str().ok_or("permission")?);
            policy.finish(id, if result.is_ok() { "ok" } else { "failed" })?;
            return result;
        }
        if windows::ACTIONS.contains(&op) {
            let result = windows::run(policy, &req, op);
            policy.finish(id, if result.is_ok() { "ok" } else { "failed" })?;
            return result;
        }
        if op == "paste" && req["text"] == true {
            return Ok(json!({"clipboardRead":true,"ticket":id}));
        }
        if op == "webLink" {
            return Ok(json!({"external":req["url"],"ticket":id}));
        }
        if op == "microphone" {
            // Start loading the speech models while the user begins to talk.
            let _ = app.speech();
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
