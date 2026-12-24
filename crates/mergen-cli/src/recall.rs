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
    time::{Duration, Instant},
};

/// Windows limits a command line to 32767 characters, so the source arrives as
/// the first line of input.
const BOOT: &str =
    "import json,sys;exec(compile(json.loads(sys.stdin.readline()),'recall_worker','exec'))";
const SOURCE: &str = concat!(
    "MERGEN_RECALL_WORKER = True\n",
    include_str!("../../../python/documents.py"),
    "\n",
    include_str!("../../../python/recall_worker.py"),
);

pub struct Worker {
    child: Child,
    input: ChildStdin,
    output: mpsc::Receiver<String>,
    cold: bool,
    asked: u64,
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
            .args(["-I", "-X", "utf8", "-u", "-c", BOOT])
            .arg(root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;
        let mut input = child.stdin.take()?;
        writeln!(input, "{}", json!(SOURCE)).ok()?;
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
            asked: 0,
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

    pub fn query(&mut self, mut request: Value) -> io::Result<Value> {
        self.asked += 1;
        request["id"] = json!(self.asked);
        writeln!(self.input, "{request}")?;
        let timeout = if self.cold || request.get("documents").is_some() {
            5000
        } else {
            900
        };
        let end = Instant::now() + Duration::from_millis(timeout);
        // The answer to a question that ran out of time may still arrive here.
        let response = loop {
            let line = self
                .output
                .recv_timeout(end.saturating_duration_since(Instant::now()))
                .map_err(|_| io::Error::other("Arama işlemi yanıt vermedi"))?;
            let response: Value = serde_json::from_str(&line)?;
            if response["id"] == json!(self.asked) {
                break response;
            }
        };
        self.cold = false;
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

/// A question about earlier messages themselves: "Dün sana ne sormuştum?"
#[derive(Debug, Default, PartialEq)]
pub struct Lookback {
    /// Oldest and newest day, counted back from today.
    pub days: Option<(i64, i64)>,
    pub topic: Vec<String>,
}

pub fn lookback(prompt: &str) -> Option<Lookback> {
    let words = mergen_core::folded_words(prompt);
    let line = format!(" {} ", words.join(" "));
    let has = |cues: &[&str]| cues.iter().any(|cue| line.contains(cue));
    let asked = has(&[
        " sormustum ",
        " sordum ",
        " sormustuk ",
        " did i ask ",
        " have i asked ",
        " i asked you ",
    ]);
    let talked = has(&[
        " konusmustuk ",
        " konustuk ",
        " konusmustum ",
        " demistin ",
        " soylemistin ",
        " anlatmistin ",
        " did we talk ",
        " did we discuss ",
        " we talked about ",
        " we discussed ",
        " did you say ",
        " did you tell ",
    ]);
    let question = prompt.contains('?')
        || has(&[
            " ne ", " neler ", " neleri ", " hangi ", " what ", " which ",
        ]);
    if !(asked || talked) || !question || words.len() > 16 {
        return None;
    }
    let days = [
        (&[" evvelsi gun "][..], (2, 2)),
        (&[" dun ", " yesterday "], (1, 1)),
        (
            &[" bugun ", " bu sabah ", " today ", " this morning "],
            (0, 0),
        ),
        (&[" gecen gun ", " gecenlerde ", " the other day "], (1, 10)),
        (&[" gecen hafta ", " last week "], (1, 14)),
        (&[" bu hafta ", " this week "], (0, 7)),
        (&[" gecen ay ", " last month "], (1, 62)),
    ]
    .iter()
    .find(|(cues, _)| has(cues))
    .map(|(_, days)| *days);
    let turkish = words
        .iter()
        .position(|w| ["hakkinda", "ilgili", "uzerine", "konusunda"].contains(&w.as_str()));
    let english = words.iter().position(|w| w == "about");
    let rest = match (turkish, english) {
        (Some(end), _) => &words[..end],
        (None, Some(start)) => &words[start + 1..],
        _ => &[],
    };
    let topic: Vec<_> = rest
        .iter()
        .filter(|w| {
            w.len() >= 2
                && ![
                    "dun",
                    "bugun",
                    "gecen",
                    "gun",
                    "gunu",
                    "hafta",
                    "ay",
                    "bu",
                    "sabah",
                    "evvelsi",
                    "gecenlerde",
                    "sana",
                    "seninle",
                    "bana",
                    "biz",
                    "ben",
                    "ile",
                    "sen",
                    "peki",
                    "mergen",
                    "daha",
                    "once",
                    "en",
                    "son",
                    "ne",
                    "neler",
                    "hangi",
                    "the",
                    "other",
                    "day",
                    "last",
                    "week",
                    "month",
                    "this",
                    "yesterday",
                    "today",
                    "morning",
                    "my",
                    "our",
                    "you",
                    "me",
                    "it",
                    "that",
                    "to",
                    "in",
                    "on",
                ]
                .contains(&w.as_str())
        })
        .cloned()
        .collect();
    (asked || days.is_some() || !topic.is_empty()).then_some(Lookback { days, topic })
}

impl Lookback {
    /// At least half of the topic words, with free endings.
    pub fn matches(&self, prompt: &str, answer: &str) -> bool {
        if lookback(prompt).is_some() || private(prompt) || private(answer) {
            return false;
        }
        if self.topic.is_empty() {
            return true;
        }
        let mut words = mergen_core::folded_words(prompt);
        words.extend(mergen_core::folded_words(answer));
        let bare = |w: &str| w.split('\'').next().unwrap_or(w).to_owned();
        let found = self
            .topic
            .iter()
            .filter(|topic| {
                let topic = bare(topic);
                words.iter().any(|w| {
                    let w = bare(w);
                    w == topic
                        || topic.len() >= 4 && w.starts_with(&topic)
                        || w.len() >= 4 && topic.starts_with(&w)
                })
            })
            .count();
        found * 2 >= self.topic.len()
    }
}

/// The same line the recall worker draws around secrets.
fn private(text: &str) -> bool {
    text.contains(['@'])
        || mergen_core::folded_words(text).iter().any(|w| {
            w.bytes().filter(u8::is_ascii_digit).count() >= 7
                || ["sifre", "parola", "password", "iban", "secret"]
                    .iter()
                    .any(|s| w.starts_with(s))
        })
}

/// The start of a text on one line, cut after a sentence when possible.
pub fn shorten(text: &str, limit: usize) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let line = line.replace("<|", "< |");
    let sentence = line
        .match_indices(['.', '!', '?'])
        .map(|(i, _)| i + 1)
        .find(|end| *end >= 20 && line[*end..].starts_with(' '))
        .unwrap_or(line.len());
    let cut: String = line[..sentence].chars().take(limit).collect();
    if cut.len() < sentence {
        cut + "…"
    } else {
        cut
    }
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
    fn the_worker_source_travels_over_its_input() {
        // Only the start is needed. The encoder is not installed here.
        let source = format!(
            "import sys\nassert __name__ == '__main__'\nchecked = {}\ncompile(checked, 'w', 'exec')\nfor line in sys.stdin:\n    print('İ', line.strip())\n",
            json!(SOURCE)
        );
        let Ok(mut child) = Command::new("python")
            .args(["-I", "-X", "utf8", "-u", "-c", BOOT])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
        else {
            return;
        };
        let mut input = child.stdin.take().unwrap();
        writeln!(input, "{}\nnull", json!(source)).unwrap();
        drop(input);
        let output = child.wait_with_output().unwrap();
        assert_eq!(String::from_utf8_lossy(&output.stdout).trim(), "İ null");
    }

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
    fn questions_about_earlier_messages_name_a_day_or_a_topic() {
        let topic = |t: &[&str]| t.iter().map(|w| (*w).to_owned()).collect::<Vec<_>>();
        for (text, days, words) in [
            ("Dün sana ne sormuştum?", Some((1, 1)), &[][..]),
            (
                "geçen gün JARVIS hakkında ne konuşmuştuk",
                Some((1, 10)),
                &["jarvis"],
            ),
            ("Teleskoplar hakkında ne demiştin?", None, &["teleskoplar"]),
            ("What did I ask you yesterday?", Some((1, 1)), &[]),
            ("What did we talk about last week?", Some((1, 14)), &[]),
            (
                "What did you tell me about photosynthesis?",
                None,
                &["photosynthesis"],
            ),
            ("En son ne sormuştum?", None, &[]),
        ] {
            let found = lookback(text).unwrap_or_else(|| panic!("{text}"));
            assert_eq!(found.days, days, "{text}");
            assert_eq!(found.topic, topic(words), "{text}");
        }
        for text in [
            "Ne konuşmuştuk?",
            "Dün hava nasıldı?",
            "Dün arkadaşımla konuştuk.",
            "What did we talk about?",
            "Otelimizin adı neydi?",
        ] {
            assert!(lookback(text).is_none(), "{text}");
        }
        let look = lookback("Teleskop hakkında ne konuştuk?").unwrap();
        assert!(look.matches("Teleskopun mucidi kim", "Bilinmiyor."));
        assert!(!look.matches("Mikroskop nedir", "Bir araç."));
        assert!(!look.matches("Teleskop hakkında ne konuştuk?", "Bilmiyorum."));
        assert!(!look.matches("Teleskop şifresi", "1234"));
        assert_eq!(
            shorten("Bir  teleskop ışığı\ntoplar. Aynalar kullanır.", 90),
            "Bir teleskop ışığı toplar."
        );
        assert_eq!(shorten("abcdef", 3), "abc…");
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
