//! One CPU encoder per normal session. The worker is optional and has no network code.
use mergen_core::history::Memory;
use serde_json::{json, Value};
use std::{
    env,
    io::{self, BufRead, BufReader, Write},
    path::Path,
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc,
    thread,
    time::Duration,
};

pub struct Worker {
    child: Child,
    input: ChildStdin,
    output: mpsc::Receiver<String>,
    cold: bool,
}

impl Worker {
    pub fn start() -> Option<Self> {
        if env::var_os("MERGEN_RECALL").as_deref() == Some("off".as_ref()) {
            return None;
        }
        let engine = env::var_os("MERGEN_ENGINE_HOME")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| ".tools/ollama".into());
        let root = engine.parent()?.join("recall");
        if !root.join("model_quint8_avx2.onnx").is_file() || !root.join("tokenizer.json").is_file()
        {
            return None;
        }
        let mut command = Command::new("python");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let mut child = command
            .args([
                "-I",
                "-X",
                "utf8",
                "-u",
                "-c",
                concat!(
                    "MERGEN_RECALL_WORKER = True\n",
                    include_str!("../../../python/documents.py"),
                    "\n",
                    include_str!("../../../python/recall_worker.py"),
                ),
            ])
            .arg(root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;
        let input = child.stdin.take()?;
        let stdout = child.stdout.take()?;
        let (tx, output) = mpsc::channel();
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        Some(Self {
            child,
            input,
            output,
            cold: true,
        })
    }

    pub fn attach(&mut self, directory: &Path) -> io::Result<()> {
        writeln!(
            self.input,
            "{}",
            json!({"open":directory.join("history.sqlite3")})
        )
    }

    pub fn index(&mut self) -> io::Result<()> {
        writeln!(self.input, "{}", json!({"index":true}))
    }

    pub fn documents_changed(&mut self) -> io::Result<()> {
        writeln!(self.input, "{}", json!({"documents_changed":true}))
    }

    pub fn idle(&mut self, idle: bool) -> io::Result<()> {
        writeln!(self.input, "{}", json!({"idle":idle}))
    }

    pub fn query(&mut self, request: Value) -> io::Result<Value> {
        writeln!(self.input, "{request}")?;
        let timeout = if self.cold || request.get("documents").is_some() {
            5000
        } else {
            900
        };
        let line = self
            .output
            .recv_timeout(Duration::from_millis(timeout))
            .map_err(|_| io::Error::other("Arama işlemi yanıt vermedi"))?;
        self.cold = false;
        let response: Value = serde_json::from_str(&line)?;
        if let Some(error) = response.get("error") {
            return Err(io::Error::other(error.to_string()));
        }
        Ok(response)
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        // Allow an in-flight SQLite write to commit before private mode or exit.
        let _ = writeln!(self.input, "null");
        for _ in 0..20 {
            if let Ok(Some(_)) = self.child.try_wait() {
                return;
            }
            thread::sleep(Duration::from_millis(5));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

pub fn archive_question(prompt: &str) -> bool {
    let text = prompt.to_lowercase();
    let first = text.split('?').next().unwrap_or("");
    first.split_whitespace().count() >= 2
        && [
            "neydi",
            "nerede",
            "hangi",
            "kaçtı",
            "kacti",
            "hatırl",
            "hatirl",
            "önceki",
            "onceki",
            "konuşmu",
            "konusmu",
            "kararlaştır",
            "geçen",
            "gecen ",
            "ne zaman",
            "kimdi",
            "mıştık",
            "mistik",
            "muştuk",
            "mustuk",
            "yorduk",
            "what was",
            "what did",
            "where did",
            "where was",
            "when did",
            "which ",
            "do you remember",
            "recall ",
            "earlier",
            "last time",
            "previous",
            "we chose",
            "we discussed",
            "remind me",
            "how much did",
            "who was",
        ]
        .iter()
        .any(|cue| first.contains(cue))
}

pub fn summary_requested(prompt: &str) -> bool {
    let text = prompt.to_lowercase();
    if [
        "kaldığımız yerden",
        "kaldigimiz yerden",
        "ne konuşmuştuk",
        "ne konusmustuk",
        "what did we decide last time",
        "what did we talk about",
        "what did we discuss last time",
        "pick up where we left off",
    ]
    .iter()
    .any(|cue| text.contains(cue))
    {
        return true;
    }
    [
        "özet",
        "ozet",
        "summar",
        "recap",
        "nerede kalmıştık",
        "nerede kalmistik",
        "where did we leave off",
    ]
    .iter()
    .any(|c| text.contains(c))
        && [
            "sohbet",
            "konuş",
            "konus",
            "şimdiye",
            "simdiye",
            "chat",
            "conversation",
            "last time",
            "discuss",
            "our ",
            "nerede kal",
            "we leave off",
        ]
        .iter()
        .any(|c| text.contains(c))
}

pub fn may_recall(prompt: &str) -> bool {
    let text = prompt.to_lowercase();
    text.split_whitespace().count() >= 2
        && !text.starts_with("sadece ")
        && !text.starts_with("only ")
        && !text.starts_with("just say ")
}

// Persistent storage and the GPU's per-turn prompt have separate budgets.
pub fn select(mut memories: Vec<Memory>, scores: &Value, budget: usize) -> Vec<Memory> {
    let similarities: std::collections::HashMap<i64, f64> = scores
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|pair| Some((pair[0].as_i64()?, pair[1].as_f64()?)))
        .collect();
    let rank = |m: &Memory| {
        let similarity = similarities.get(&m.id).copied().unwrap_or_default();
        let priority = match m.label.as_str() {
            "Adım" | "Hitap tercihim" | "Yanıt dilim" | "Yanıt tercihim" => 0.55,
            _ if !m.automatic => 0.12,
            _ => 0.,
        };
        (similarity + priority + f64::from(m.strength) * 0.018).max(0.)
    };
    let size = |m: &Memory| m.profile_label().len() + m.value.len() + 5;
    let large = memories.iter().map(size).sum::<usize>() > budget;
    if large {
        memories.sort_by_cached_key(|m| std::cmp::Reverse(((rank(m) * 1000.) as u32, m.id)));
    }
    let mut left = budget;
    memories.retain(|m| {
        if size(m) > left || (large && scores.is_array() && rank(m) < 0.27) {
            return false;
        }
        left -= size(m);
        true
    });
    memories
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn questions_and_summaries_are_distinct() {
        assert!(archive_question("Otelimizin adı neydi?"));
        assert!(archive_question("What did we choose?"));
        assert!(summary_requested("Bu sohbeti özetle."));
        assert!(summary_requested("What did we decide last time?"));
        assert!(!summary_requested("Summarize this article."));
        assert!(!summary_requested("Geçen sefer hangi oteli seçmiştik?"));
    }

    #[test]
    fn confirmations_break_ties_without_overriding_clear_relevance() {
        let entries = || {
            (1..=2)
                .map(|id| Memory {
                    id,
                    label: format!("Alan {id}"),
                    value: "abc".into(),
                    automatic: true,
                    strength: if id == 1 { 6 } else { 0 },
                })
                .collect()
        };
        assert_eq!(select(entries(), &json!([[1, 0.5], [2, 0.5]]), 15)[0].id, 1);
        assert_eq!(select(entries(), &json!([[1, 0.5], [2, 0.8]]), 15)[0].id, 2);
    }

    #[test]
    fn large_profile_uses_relevance_and_byte_budget() {
        let memories = (1..=3)
            .map(|id| Memory {
                id,
                label: format!("Bilgi {id}"),
                value: "ö".repeat(100),
                automatic: true,
                strength: 0,
            })
            .collect();
        let selected = select(memories, &json!([[1, 0.8], [2, 0.01], [3, 0.5]]), 420);
        assert_eq!(selected.len(), 1);
        assert_eq!(selected[0].id, 1);
    }
}
