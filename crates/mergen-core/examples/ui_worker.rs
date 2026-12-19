//! Line-delimited JSON bridge for the local UI. Each request supplies its own context.
use mergen_core::{
    model_manager::ModelManager, model_runtime::ModelRuntime, ollama_engine::OllamaEngine,
};
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};

fn emit(event: Value) -> io::Result<()> {
    let mut out = io::stdout().lock();
    writeln!(out, "{event}")?;
    out.flush()
}

fn answer(runtime: &ModelRuntime<OllamaEngine>, request: Value) -> io::Result<()> {
    let mut chat = runtime.conversation()?;
    if let Some(turns) = request["turns"].as_array() {
        for turn in turns {
            if let (Some(question), Some(answer)) =
                (turn["question"].as_str(), turn["answer"].as_str())
            {
                chat.record_local_reply(question, answer);
            }
        }
    }
    let prompt = request["prompt"].as_str().unwrap_or_default();
    chat.send(prompt, |text| emit(json!({"text":text})))?;
    emit(json!({"done":true}))
}

fn main() -> io::Result<()> {
    let manager = ModelManager::new("data/engine-test");
    let mut runtime = ModelRuntime::new(OllamaEngine::start(".tools/ollama")?);
    runtime.load(&manager, Some("qwen-fast"))?;
    for line in io::stdin().lock().lines() {
        let request = serde_json::from_str(&line?)?;
        if let Err(error) = answer(&runtime, request) {
            let code = if error.kind() == io::ErrorKind::InvalidInput {
                "length"
            } else {
                "engine"
            };
            emit(json!({"error":code}))?;
        }
    }
    runtime.unload()
}
