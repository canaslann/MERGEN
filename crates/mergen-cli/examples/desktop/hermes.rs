use super::{json, App, Instant, Path, Result, Value, Write};
use std::process::{Command, Stdio};
use std::time::Duration;

// A model may only propose identifiers. Never forward model JSON as worker RPCs.
fn decode(raw: &Value, prompt: &str) -> Option<Vec<Value>> {
    let items = raw.as_array()?;
    if !(1..=6).contains(&items.len()) {
        return None;
    }
    let mut steps = Vec::new();
    for item in items {
        let step = match item.as_str()? {
            "notepad" => json!({"op":"openApp","app":"Notepad"}),
            "calculator" => json!({"op":"openApp","app":"Calculator"}),
            "paint" => json!({"op":"openApp","app":"Paint"}),
            "desktop" => json!({"op":"listFolder","desktop":true,"path":""}),
            cmd @ ("hostname" | "whoami") => json!({"op":"terminalInfo","command":cmd}),
            other if other.starts_with("open ") || other.starts_with("close ") => {
                let (verb, name) = other.split_once(' ')?;
                if name.is_empty()
                    || name.len() > 80
                    || !prompt.to_lowercase().contains(&name.to_lowercase())
                    || !name
                        .chars()
                        .all(|c| c.is_alphanumeric() || " .+-_".contains(c))
                {
                    return None;
                }
                json!({"op":if verb=="open"{"openApp"}else{"closeApp"},"app":name})
            }
            other => {
                let (kind, name) = other.split_once(' ')?;
                let stem = name.strip_suffix(".txt").unwrap_or(name);
                if stem.is_empty()
                    || stem.len() > 100
                    || stem.trim() != stem
                    || !stem
                        .chars()
                        .all(|c| c.is_alphanumeric() || " _-".contains(c))
                    || !prompt.contains(stem)
                {
                    return None;
                }
                match kind {
                    "folder" if stem == name => {
                        json!({"op":"createFolder","desktop":true,"path":name})
                    }
                    "text" if stem != name => {
                        json!({"op":"createText","desktop":true,"path":name,"content":""})
                    }
                    _ => return None,
                }
            }
        };
        if steps.contains(&step) {
            return None;
        }
        steps.push(step);
    }
    Some(steps)
}

pub(super) fn plan(app: &mut App, req: &Value) -> Result<Value> {
    let prompt = req["prompt"].as_str().ok_or("length")?.trim();
    if prompt.is_empty() || prompt.len() > 1600 {
        return Err("length".into());
    }
    let screen = req["op"] == "screenPlan";
    let context = if screen {
        req["context"]
            .as_str()
            .filter(|t| !t.is_empty() && t.len() <= 5000)
            .ok_or("length")?
    } else {
        ""
    };
    let python = Path::new(".tools/hermes/Scripts/python.exe");
    if !python.is_file() {
        return Err("hermesMissing".into());
    }
    let (addr, model, options) = app.load("qwen-fast")?.local_endpoint()?;
    if !addr.ip().is_loopback() {
        return Err("permission".into());
    }
    let mut cmd = Command::new(python);
    cmd.env_clear();
    for key in [
        "SystemRoot",
        "WINDIR",
        "TEMP",
        "TMP",
        "SystemDrive",
        "COMSPEC",
        "PATHEXT",
    ] {
        if let Some(v) = std::env::var_os(key) {
            cmd.env(key, v);
        }
    }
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
            include_str!("../../../../python/hermes_bridge.py"),
            &addr.port().to_string(),
            model,
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()?;
    let start = Instant::now();
    child.stdin.take().unwrap().write_all(
        json!({"prompt":prompt,"options":options,"context":context})
            .to_string()
            .as_bytes(),
    )?;
    while child.try_wait()?.is_none() {
        if start.elapsed() > Duration::from_secs(100) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("hermesFailed".into());
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let output = child.wait_with_output()?;
    if !output.status.success() {
        return Err("hermesFailed".into());
    }
    let raw: Value = serde_json::from_slice(&output.stdout).map_err(|_| "hermesFailed")?;
    if screen {
        let ids = raw.as_array().ok_or("hermesFailed")?;
        let choices: Option<Vec<usize>> = ids
            .iter()
            .map(|v| v.as_str()?.parse::<usize>().ok().filter(|i| *i < 120))
            .collect();
        return Ok(json!({"choices":choices.unwrap_or_default()}));
    }
    Ok(json!({"steps":decode(&raw,prompt).unwrap_or_default()}))
}

#[test]
fn limited_proposals() {
    assert_eq!(
        decode(&json!(["folder Ödev", "notepad"]), "Ödev")
            .unwrap()
            .len(),
        2
    );
    for bad in [
        json!(["paint", "delete"]),
        json!(["text ../a.txt"]),
        json!(["folder Unknown"]),
        json!(["whoami", "whoami"]),
        json!([{"op":"setPermission"}]),
        json!(["powershell"]),
    ] {
        assert!(decode(&bad, "../a").is_none());
    }
}
