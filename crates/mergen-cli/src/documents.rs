use crate::recall::Worker;
use mergen_core::ollama_engine::Conversation;
use serde_json::{json, Value};
use std::{
    env, io,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::Instant,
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
    let mut child = command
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
        .arg(engine.with_file_name("documents"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()?;
    let mut stdin = child.stdin.take().unwrap();
    stdin.write_all(SCRIPT.as_bytes())?;
    serde_json::to_writer(stdin, &json!([home, op, arg]))?;
    let output = child.wait_with_output()?;
    if !output.status.success() {
        return Err(io::Error::other("Python belge işlemi tamamlanamadı."));
    }
    Ok(serde_json::from_slice(&output.stdout)?)
}
