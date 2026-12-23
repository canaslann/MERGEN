use super::{json, App, Instant, Path, Result, Value, Write};
use std::process::{Command, Stdio};
use std::time::Duration;

pub(super) fn plan(app: &mut App, req: &Value) -> Result<Value> {
    let prompt = req["prompt"].as_str().ok_or("length")?.trim();
    if prompt.is_empty() || prompt.len() > 1600 {
        return Err("length".into());
    }
    let context = req["context"]
        .as_str()
        .filter(|t| !t.is_empty() && t.len() <= 5000)
        .ok_or("length")?;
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
    let ids = raw.as_array().ok_or("hermesFailed")?;
    let choices: Option<Vec<usize>> = ids
        .iter()
        .map(|v| v.as_str()?.parse::<usize>().ok().filter(|i| *i < 120))
        .collect();
    Ok(json!({"choices":choices.unwrap_or_default()}))
}
