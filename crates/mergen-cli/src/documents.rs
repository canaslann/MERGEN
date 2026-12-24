use crate::recall::Worker;
use mergen_core::ollama_engine::Conversation;
use serde_json::{json, Value};
use std::{
    env, io,
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc::{self, RecvTimeoutError},
    time::{Duration, Instant},
};

pub const HELP: &str = "  /belge     ekle <dosya> | liste | ara <metin> | sor <soru> | sil <id>";

fn clean(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_control() || *c == '\n')
        .collect()
}

pub fn run(
    documents: Option<(&Path, &mut Option<Worker>)>,
    session: &Conversation<'_>,
    args: &str,
    mut emit: impl FnMut(&str) -> io::Result<()>,
) -> io::Result<()> {
    let Some((home, worker)) = documents else {
        return emit("Gizli sohbette belge dizini kapalı.\n");
    };
    let (op, arg) = args.split_once(char::is_whitespace).unwrap_or((args, ""));
    let arg = arg.trim();
    match op {
        "liste" if arg.is_empty() => (),
        "ekle" | "ara" | "sor" | "sil" if !arg.is_empty() => (),
        _ => return emit(&format!("{HELP}\n")),
    }
    if matches!(op, "ara" | "sor") && arg.len() > 320 {
        return emit("Belge sorgusu en fazla 320 UTF-8 baytı olabilir.\n");
    }
    let start = Instant::now();
    let mut result = None;
    if matches!(op, "ara" | "sor") {
        if let Some(w) = worker {
            match w.query(json!({"documents":arg})) {
                Ok(reply) if reply.get("fallback").is_none() => result = Some(reply),
                Ok(_) => (),
                Err(_) => *worker = None,
            }
        }
        if result.is_none() {
            emit("Yalnızca kelime araması etkin.\n")?;
        }
    }
    let response = match result {
        Some(reply) => reply,
        None => local(home, op, arg)?,
    };
    if op == "ekle" {
        if let Some(w) = worker {
            w.documents_changed()?;
        }
    }
    if response["indexing"] == true {
        emit("Anlamsal dizin hazırlanıyor, sonuçlar kısmi olabilir.\n")?;
    }
    if let Some(message) = response["message"].as_str() {
        return emit(&format!("{}\n", clean(message)));
    }
    let hits = response["hits"]
        .as_array()
        .ok_or_else(|| io::Error::other("Geçersiz sonuç"))?;
    emit(&format!("Arama: {} ms\n", start.elapsed().as_millis()))?;
    let mut excerpts = Vec::new();
    for (i, hit) in hits.iter().enumerate() {
        let source = clean(hit["source"].as_str().unwrap_or_default());
        let text = clean(hit["text"].as_str().unwrap_or_default());
        emit(&format!("[{}] {source}\n", i + 1))?;
        if op == "ara" {
            emit(&format!("{text}\n"))?;
        }
        excerpts.push(text);
    }
    if op == "sor" {
        emit("MERGEN  > ")?;
        session.answer_document(arg, &excerpts, &mut emit)?;
        emit("\n")?;
    }
    Ok(())
}

/// The OCR helper allows 30 seconds plus 10 for each of at most 500 pages.
pub(crate) const OCR_SECONDS: u64 = 5400;

/// Run a helper to its end and pass on its output lines. It is ended together
/// with its own children when `stopped` says so, when it stays silent for the
/// first limit or when it exceeds the second. Returns whether it succeeded.
pub(crate) fn supervise(
    mut command: Command,
    write: impl FnOnce(ChildStdin) -> io::Result<()> + Send,
    (quiet, total): (Duration, Duration),
    stopped: impl Fn() -> bool,
    mut each: impl FnMut(String) -> io::Result<()>,
) -> io::Result<bool> {
    use std::io::{BufRead, BufReader};
    struct Running(Child);
    impl Drop for Running {
        fn drop(&mut self) {
            if !matches!(self.0.try_wait(), Ok(None)) {
                return;
            }
            // OCR runs in a child of the helper and would continue on its own.
            #[cfg(windows)]
            if let Some(root) = env::var_os("SystemRoot") {
                use std::os::windows::process::CommandExt;
                let _ = Command::new(Path::new(&root).join("System32/taskkill.exe"))
                    .args(["/T", "/F", "/PID", &self.0.id().to_string()])
                    .creation_flags(0x08000000)
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
            }
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()?;
    let input = child.stdin.take().unwrap();
    let output = BufReader::new(child.stdout.take().unwrap());
    let (sender, lines) = mpsc::channel();
    // Not joined. Another process may still hold the pipe after the helper ended.
    std::thread::spawn(move || {
        for line in output.lines() {
            if sender.send(line).is_err() {
                break;
            }
        }
    });
    std::thread::scope(|scope| {
        // Ending the process also unblocks a write that it never read.
        let mut child = Running(child);
        // A helper that failed early closes its input. Its exit code reports that.
        scope.spawn(move || {
            let _ = write(input);
        });
        let start = Instant::now();
        let mut heard = start;
        let mut exited: Option<Instant> = None;
        loop {
            match lines.recv_timeout(Duration::from_millis(50)) {
                Ok(line) => {
                    heard = Instant::now();
                    each(line?)?;
                }
                Err(RecvTimeoutError::Disconnected) if exited.is_some() => break,
                // The output ended a moment before the process.
                Err(RecvTimeoutError::Disconnected) => {
                    std::thread::sleep(Duration::from_millis(5));
                }
                Err(RecvTimeoutError::Timeout) => {}
            }
            if stopped() {
                return Err(io::Error::new(io::ErrorKind::Interrupted, "canceled"));
            }
            if exited.is_none() && child.0.try_wait()?.is_some() {
                exited = Some(Instant::now());
            }
            if exited.is_some_and(|when| when.max(heard).elapsed() > Duration::from_secs(1)) {
                break;
            }
            if exited.is_none() && (heard.elapsed() > quiet || start.elapsed() > total) {
                return Err(io::Error::new(io::ErrorKind::TimedOut, "timeout"));
            }
        }
        Ok(child.0.wait()?.success())
    })
}

pub(crate) fn local(home: &Path, op: &str, arg: &str) -> io::Result<Value> {
    let engine = env::var_os("MERGEN_ENGINE_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| ".tools/ollama".into());
    let mut command = Command::new("python");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    use std::io::Write;
    const SCRIPT: &str = concat!(
        "WINDOWS_OCR = r'''",
        include_str!("../../../python/windows_ocr.ps1"),
        "'''\n",
        include_str!("../../../python/visual_reader.py"),
        "\n",
        include_str!("../../../python/documents.py")
    );
    command
        .args([
            "-I",
            "-X",
            "utf8",
            "-c",
            &format!(
                "import sys;exec(sys.stdin.buffer.read({}).decode('utf8'))",
                SCRIPT.len()
            ),
        ])
        .arg(engine.with_file_name("documents"));
    // Adding a scanned book reads every page with OCR. The rest is a lookup.
    let limit = Duration::from_secs(if op == "ekle" { OCR_SECONDS } else { 300 });
    let mut output = String::new();
    let finished = supervise(
        command,
        |mut stdin| {
            stdin.write_all(SCRIPT.as_bytes())?;
            Ok(serde_json::to_writer(stdin, &json!([home, op, arg]))?)
        },
        (limit, limit),
        || false,
        |line| {
            output.push_str(&line);
            output.push('\n');
            Ok(())
        },
    )?;
    if !finished {
        return Err(io::Error::other("Python belge işlemi tamamlanamadı."));
    }
    Ok(serde_json::from_str(&output)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn python(code: &str) -> Command {
        let mut command = Command::new("python");
        command.args(["-I", "-c", code]);
        command
    }

    #[test]
    fn helpers_end_on_time_or_on_request() {
        let long = Duration::from_secs(60);
        let short = Duration::from_millis(1500);
        let start = Instant::now();
        // Silent, and never reads the large input it is given.
        let result = supervise(
            python("import time;time.sleep(50)"),
            |mut input| io::Write::write_all(&mut input, &vec![b'x'; 1 << 20]),
            (short, long),
            || false,
            |_| Ok(()),
        );
        assert_eq!(result.unwrap_err().to_string(), "timeout");
        // Busy, but over the total.
        let mut count = 0;
        let result = supervise(
            python("import time\nwhile 1:print(1,flush=True);time.sleep(.05)"),
            |_| Ok(()),
            (long, short),
            || false,
            |_| {
                count += 1;
                Ok(())
            },
        );
        assert_eq!(result.unwrap_err().to_string(), "timeout");
        assert!(count > 0);
        let result = supervise(
            python("import time;time.sleep(50)"),
            |_| Ok(()),
            (long, long),
            || start.elapsed() > Duration::from_millis(10),
            |_| Ok(()),
        );
        assert_eq!(result.unwrap_err().to_string(), "canceled");
        assert!(start.elapsed() < Duration::from_secs(30));
    }

    #[test]
    fn a_leftover_process_does_not_hold_the_result() {
        let start = Instant::now();
        let mut lines = Vec::new();
        let done = supervise(
            python(
                "import subprocess,sys\nsubprocess.Popen([sys.executable,'-c','import time;time.sleep(20)'])\nprint(sys.stdin.read())",
            ),
            |mut input| io::Write::write_all(&mut input, b"one\ntwo"),
            (Duration::from_secs(60), Duration::from_secs(60)),
            || false,
            |line| {
                lines.push(line);
                Ok(())
            },
        );
        assert!(done.unwrap());
        assert_eq!(lines, ["one", "two"]);
        assert!(start.elapsed() < Duration::from_secs(15));
        let failed = supervise(
            python("raise SystemExit(3)"),
            |_| Ok(()),
            (Duration::from_secs(60), Duration::from_secs(60)),
            || false,
            |_| Ok(()),
        );
        assert!(!failed.unwrap());
    }
}
