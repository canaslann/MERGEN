//! "Bunu hatırla: ...", "projemi unut" and "hafızanda ne var?" without a
//! model. The app itself reads and writes the entries, so what it says about
//! them is true.

use crate::{
    auto_memory::{self, dated, folded, identity, is_list, items, keys},
    history::{History, Memory},
    lifecycle::{self, Action},
};
use std::io;

#[derive(Debug, PartialEq)]
pub enum Kind {
    /// The fact, or None when the user points at the previous message.
    Save(Option<String>),
    Forget(Option<String>),
    ForgetAll {
        confirmed: bool,
    },
    List,
}

#[derive(Debug, PartialEq)]
pub struct Request {
    pub kind: Kind,
    pub turkish: bool,
}

pub struct Reply {
    pub text: String,
    pub changed: bool,
    /// Entries that now rest on this message.
    pub labels: Vec<String>,
    /// The message holds a secret and should not enter the history either.
    pub unsaved: bool,
}

const FILLER: &[&str] = &[
    "mergen", "lutfen", "please", "dostum", "bro", "kanka", "hey", "tamam", "ok", "okay", "peki",
    "ayrica", "also", "artik", "simdi", "now", "hadi", "bosver", "neyse", "ve", "and", "just",
];
/// Words that only point at something already said.
const POINTER: &[&str] = &[
    "bunu",
    "sunu",
    "onu",
    "bunlari",
    "sunlari",
    "onlari",
    "beni",
    "az",
    "once",
    "demin",
    "son",
    "dedigimi",
    "soyledigimi",
    "dediklerimi",
    "soylediklerimi",
    "yazdigimi",
    "that",
    "this",
    "it",
    "what",
    "i",
    "just",
    "said",
    "bilgiyi",
    "kaydi",
];
const QUESTION: &[&str] = &[
    "ne", "neydi", "nedir", "neler", "neleri", "nerede", "nereye", "kim", "kimdi", "hangi",
    "nasil", "neden", "niye", "kac", "mi", "mu", "musun", "misin", "what", "where", "when", "who",
    "why", "how", "which", "if", "whether",
];
/// About the conversation or its instructions, not about stored facts.
const TALK: &[&str] = &[
    "talimat",
    "soru",
    "cevab",
    "yanit",
    "konu",
    "rol",
    "kural",
    "komut",
    "mesaj",
    "sohbet",
    "instruction",
    "question",
    "answer",
    "topic",
    "message",
    "prompt",
    "conversation",
    "rule",
];

fn is_filler(word: &str) -> bool {
    FILLER.contains(&word)
}

/// The original words with their folded form, without outer punctuation.
fn split(text: &str) -> Vec<(&str, String)> {
    text.split_whitespace()
        .filter_map(|word| {
            let key = folded(word)
                .replace(['’', '‘'], "'")
                .trim_matches(|c: char| !c.is_alphanumeric())
                .to_owned();
            (!key.is_empty()).then_some((word, key))
        })
        .collect()
}

/// Phrases that always mean the memory, and ones that need a personal fact.
const SAVE_FIRST: &[(&[&str], bool, bool)] = &[
    (&["bunu", "hatirla"], true, true),
    (&["sunu", "hatirla"], true, true),
    (&["bunlari", "hatirla"], true, true),
    (&["sunlari", "hatirla"], true, true),
    (&["bunu", "unutma"], true, true),
    (&["sunu", "unutma"], true, true),
    (&["bunu", "aklinda", "tut"], true, true),
    (&["sunu", "aklinda", "tut"], true, true),
    (&["bunu", "not", "al"], true, true),
    (&["sunu", "not", "al"], true, true),
    (&["bunu", "hafizana", "kaydet"], true, true),
    (&["sunu", "hafizana", "kaydet"], true, true),
    (&["bunu", "hafizana", "yaz"], true, true),
    (&["sunu", "hafizana", "yaz"], true, true),
    (&["hafizana", "kaydet"], true, true),
    (&["hafizana", "yaz"], true, true),
    (&["hafizana", "ekle"], true, true),
    (&["hafizana", "al"], true, true),
    (&["hafizaya", "kaydet"], true, true),
    (&["hafizaya", "al"], true, true),
    (&["hafizaya", "ekle"], true, true),
    (&["aklinda", "tut"], true, true),
    (&["aklinda", "olsun"], true, true),
    (&["aklinda", "bulunsun"], true, true),
    (&["sakin", "unutma"], false, true),
    (&["unutma", "ki"], false, true),
    (&["unutma"], false, true),
    (&["hatirla"], false, true),
    (&["remember", "this"], true, false),
    (&["remember", "that"], false, false),
    (&["remember"], false, false),
    (&["keep", "in", "mind", "that"], false, false),
    (&["keep", "in", "mind"], false, false),
    (&["don't", "forget", "that"], false, false),
    (&["don't", "forget"], false, false),
    (&["save", "this", "to", "your", "memory"], true, false),
    (&["add", "this", "to", "your", "memory"], true, false),
    (&["save", "to", "your", "memory"], true, false),
    (&["add", "to", "your", "memory"], true, false),
];
const SAVE_LAST: &[(&[&str], bool, bool)] = &[
    (&["bunu", "unutma"], false, true),
    (&["bunu", "sakin", "unutma"], false, true),
    (&["bunu", "hatirla"], true, true),
    (&["bunu", "aklinda", "tut"], true, true),
    (&["bunu", "not", "al"], true, true),
    (&["bunu", "hafizana", "kaydet"], true, true),
    (&["bunu", "hafizana", "yaz"], true, true),
    (&["aklinda", "tut"], true, true),
    (&["aklinda", "olsun"], true, true),
    (&["aklinda", "bulunsun"], true, true),
    (&["hafizana", "kaydet"], true, true),
    (&["hafizana", "yaz"], true, true),
    (&["hafizana", "ekle"], true, true),
    (&["hafizana", "al"], true, true),
    (&["hafizaya", "kaydet"], true, true),
    (&["sakin", "unutma"], false, true),
    (&["unutma"], false, true),
    (&["hatirla"], false, true),
    (&["remember", "this"], true, false),
    (&["remember", "that"], true, false),
    (&["remember", "it"], true, false),
    (&["don't", "forget", "that"], false, false),
    (&["don't", "forget", "this"], false, false),
    (&["don't", "forget", "it"], false, false),
    (&["don't", "forget"], false, false),
    (&["keep", "that", "in", "mind"], true, false),
    (&["keep", "this", "in", "mind"], true, false),
    (&["to", "your", "memory"], true, false),
];

/// The sentence is about the user: a first-person word, ending or a date.
fn personal(words: &[(&str, String)]) -> bool {
    let text = words.iter().map(|(w, _)| *w).collect::<Vec<_>>().join(" ");
    dated(&text)
        || words.iter().any(|(_, key)| {
            let w = key.split('\'').next().unwrap_or(key);
            [
                "ben", "benim", "bana", "beni", "bende", "biz", "bizim", "bize", "i", "my", "me",
                "we", "our", "i'm", "i've", "i'll",
            ]
            .contains(&key.as_str())
                || w == "i"
                || w.len() >= 4
                    && [
                        "im", "um", "imi", "umu", "imin", "umun", "am", "em", "ami", "emi", "amin",
                        "emin",
                    ]
                    .iter()
                    .any(|end| w.ends_with(end))
                    && ![
                        "resim", "isim", "kasim", "ekim", "bilim", "egitim", "sistem", "program",
                        "taksim", "iklim", "islem", "uretim", "dogum", "bolum", "yazilim",
                        "donanim", "kullanim", "toplum", "album", "yorum", "durum", "kurum",
                        "adim", "aksam", "onem", "donem", "tamam", "problem", "item", "them",
                        "team", "from", "seem", "yayim", "emin", "zemin", "yemin", "secim", "olum",
                        "cozum", "konum", "uzum", "bakim", "takim",
                    ]
                    .contains(&w)
        })
}

fn join(words: &[(&str, String)]) -> String {
    words
        .iter()
        .map(|(word, _)| *word)
        .collect::<Vec<_>>()
        .join(" ")
        .trim_matches(|c: char| c.is_whitespace() || ",;:.!-–".contains(c))
        .to_owned()
}

/// "Sınavımın 12 Ocak'ta olduğunu" is "sınavım 12 Ocak'ta" as a fact.
fn unwrap_clause(words: &mut [(&str, String)]) -> Option<String> {
    if !matches!(words.last()?.1.as_str(), "oldugunu" | "oldugumu") {
        return None;
    }
    let mut parts: Vec<String> = Vec::new();
    for (word, key) in &words[..words.len() - 1] {
        let mut word = (*word).to_owned();
        if key.ends_with("imin") || key.ends_with("umun") {
            word.pop();
            word.pop();
        }
        parts.push(word);
    }
    (parts.len() >= 2).then(|| parts.join(" "))
}

fn save(content: &[(&str, String)], strong: bool, turkish: bool) -> Option<Kind> {
    let mut content = content.to_vec();
    while content.first().is_some_and(|(_, k)| {
        ["ki", "lutfen", "please", "dostum", "bro", "kanka", "that"].contains(&k.as_str())
    }) {
        content.remove(0);
    }
    if content
        .iter()
        .all(|(_, k)| POINTER.contains(&k.as_str()) || is_filler(k))
    {
        return strong.then_some(Kind::Save(None));
    }
    // "Kapıyı kilitlemeyi unutma" is advice, "remember to call" a reminder.
    let last = &content.last()?.1;
    if content.len() < 2
        || last.ends_with("mayi")
        || last.ends_with("meyi")
        || matches!(content[0].1.as_str(), "to" | "when" | "how" | "beni")
    {
        return None;
    }
    // "Remember my name" and "benim adımı unutma" state nothing.
    let has = |list: &[&str]| content.iter().any(|(_, k)| list.contains(&k.as_str()));
    let empty = if turkish {
        content.len() <= 3
            && ["imi", "umu", "ami", "emi"]
                .iter()
                .any(|end| last.ends_with(end))
    } else {
        content.len() < 3
            || !matches!(
                content[0].1.as_str(),
                "i" | "i'm" | "i've" | "my" | "we" | "we're" | "our"
            ) && !has(&["is", "are", "has", "have", "will"])
    };
    if !strong && empty {
        return None;
    }
    let asks = content.iter().any(|(_, k)| QUESTION.contains(&k.as_str()));
    if !strong && (asks || !personal(&content)) {
        return None;
    }
    let text = unwrap_clause(&mut content).unwrap_or_else(|| join(&content));
    Some(Kind::Save(Some(text)))
}

fn save_request(words: &[(&str, String)]) -> Option<Request> {
    let start = words.iter().position(|(_, k)| !is_filler(k))?;
    let words = &words[start..];
    let starts =
        |cue: &[&str]| words.len() >= cue.len() && cue.iter().zip(words).all(|(c, (_, k))| c == k);
    for (cue, strong, turkish) in SAVE_FIRST {
        if starts(cue) {
            // "Hatırla: ..." is as clear as "bunu hatırla".
            let strong = *strong || words[cue.len() - 1].0.ends_with(':');
            return save(&words[cue.len()..], strong, *turkish).map(|kind| Request {
                kind,
                turkish: *turkish,
            });
        }
    }
    let end = words.iter().rposition(|(_, k)| !is_filler(k))? + 1;
    let words = &words[..end];
    for (cue, strong, turkish) in SAVE_LAST {
        let Some(at) = words.len().checked_sub(cue.len()) else {
            continue;
        };
        if at > 0 && cue.iter().zip(&words[at..]).all(|(c, (_, k))| c == k) {
            let mut content = &words[..at];
            // "Add my exam to your memory", "bunu da unutma"
            if cue[0] == "to" {
                if !matches!(content[0].1.as_str(), "add" | "save" | "write") {
                    return None;
                }
                content = &content[1..];
            }
            return save(content, *strong, *turkish).map(|kind| Request {
                kind,
                turkish: *turkish,
            });
        }
    }
    None
}

fn forget_request(words: &[(&str, String)]) -> Option<Request> {
    let kept: Vec<_> = words
        .iter()
        .filter(|(_, k)| !is_filler(k))
        .cloned()
        .collect();
    let key = |i: usize| kept.get(i).map_or("", |(_, k)| k.as_str());
    let n = kept.len();
    if n < 2 {
        return None;
    }
    let removes = |w: &str| ["sil", "cikar", "kaldir", "silsene", "unut", "silebilir"].contains(&w);
    let yes = matches!(key(0), "evet" | "yes");
    let (topic, turkish) = if ["forget", "delete", "remove", "erase"]
        .contains(&key(usize::from(yes)))
    {
        let start = usize::from(yes) + 1;
        let from_memory =
            n >= 3 && key(n - 1) == "memory" && key(n - 2) == "your" && key(n - 3) == "from";
        if key(usize::from(yes)) != "forget" && !from_memory {
            return None;
        }
        // "Forget it" ends a topic. It does not ask for anything.
        if n == start + 1 && key(start) == "it" || key(start) == "about" && key(start + 1) == "it" {
            return None;
        }
        let end = if from_memory { n - 3 } else { n };
        let mut start = start;
        while ["about", "that"].contains(&key(start)) && start + 1 < end {
            start += 1;
        }
        (kept[start..end.max(start)].to_vec(), false)
    } else if key(n - 1) == "unut" {
        (kept[usize::from(yes)..n - 1].to_vec(), true)
    } else if removes(key(n - 1))
        && kept
            .iter()
            .any(|(_, k)| k == "hafizandan" || k == "hafizani")
    {
        (
            kept[usize::from(yes)..n - 1]
                .iter()
                .filter(|(_, k)| k != "hafizandan")
                .cloned()
                .collect(),
            true,
        )
    } else if ["temizle", "sifirla"].contains(&key(n - 1)) && key(n - 2) == "hafizani" {
        (kept[n - 2..n - 1].to_vec(), true)
    } else {
        return None;
    };
    let has = |list: &[&str]| topic.iter().any(|(_, k)| list.contains(&k.as_str()));
    // Several clauses, or "I left my job, forget this": more than a request.
    let clauses = topic[..topic.len().saturating_sub(1)]
        .iter()
        .any(|(word, _)| word.ends_with([',', '.', '!', ';', ':']));
    let pointers = topic.iter().all(|(_, k)| POINTER.contains(&k.as_str()));
    if clauses || !pointers && has(&["bunu", "sunu", "this"]) {
        return None;
    }
    let everything = has(&["hepsini", "everything", "hafizani"])
        || has(&["her"]) && has(&["seyi"])
        || topic.len() == 1 && has(&["beni", "me"]);
    let kind = if everything {
        let about = topic.iter().all(|(_, k)| {
            [
                "hepsini",
                "everything",
                "hafizani",
                "tum",
                "butun",
                "her",
                "seyi",
                "beni",
                "me",
                "hakkimda",
                "hakkimdaki",
                "benim",
                "bildigin",
                "you",
                "know",
                "about",
                "remember",
                "tamamen",
            ]
            .contains(&k.as_str())
        });
        if !about {
            return None;
        }
        Kind::ForgetAll { confirmed: yes }
    } else if topic.is_empty() || topic.len() > 8 {
        return None;
    } else if topic.iter().all(|(_, k)| POINTER.contains(&k.as_str())) {
        Kind::Forget(None)
    } else if topic
        .iter()
        .any(|(_, k)| TALK.iter().any(|t| k.starts_with(t)))
    {
        return None;
    } else {
        Kind::Forget(Some(join(&topic)))
    };
    Some(Request { kind, turkish })
}

fn list_request(words: &[(&str, String)]) -> Option<Request> {
    let kept: Vec<&str> = words
        .iter()
        .map(|(_, k)| k.as_str())
        .filter(|k| !is_filler(k))
        .collect();
    let has = |list: &[&str]| kept.iter().any(|w| list.contains(w));
    let only = |list: &[&str]| kept.iter().all(|w| list.contains(w));
    let turkish = only(&[
        "benim",
        "hakkimda",
        "benimle",
        "ilgili",
        "ne",
        "neler",
        "neleri",
        "biliyorsun",
        "hatirliyorsun",
        "hafizanda",
        "hafizani",
        "kisisel",
        "kayitli",
        "var",
        "goster",
        "su",
        "an",
        "bana",
        "sey",
        "seyler",
        "biliyor",
        "hatirliyor",
        "musun",
        "bir",
        "listele",
        "tuttugun",
    ]) && (has(&["hakkimda", "benimle"])
        && has(&["ne", "neler", "neleri", "bir"])
        && has(&[
            "biliyorsun",
            "hatirliyorsun",
            "biliyor",
            "hatirliyor",
            "kayitli",
            "var",
        ])
        || has(&["hafizanda"]) && has(&["ne", "neler", "neleri"])
        || has(&["hafizani"]) && has(&["goster", "listele"]));
    let english = only(&[
        "what",
        "do",
        "you",
        "know",
        "remember",
        "about",
        "me",
        "have",
        "saved",
        "stored",
        "is",
        "in",
        "your",
        "memory",
        "show",
        "what's",
        "whats",
        "anything",
        "everything",
        "list",
    ]) && (has(&["me"])
        && has(&["know", "remember", "saved", "stored"])
        && has(&["what", "anything"])
        || has(&["memory"]) && has(&["what", "what's", "whats", "show", "list"]));
    (turkish || english).then_some(Request {
        kind: Kind::List,
        turkish,
    })
}

/// None for anything that is not clearly about the stored facts.
pub fn parse(text: &str) -> Option<Request> {
    if text.len() > 600 || text.starts_with('/') || crate::off_the_record(text) {
        return None;
    }
    let text = text.replace("Don’t", "Don't").replace("don’t", "don't");
    let words = split(&text);
    if let Some(list) = list_request(&words) {
        return Some(list);
    }
    if text.contains('?') {
        return None;
    }
    save_request(&words).or_else(|| forget_request(&words))
}

fn say(turkish: bool, tr: &str, en: &str) -> String {
    if turkish { tr } else { en }.to_owned()
}

/// Memory is closed in a private chat, for reading as well.
pub fn private_reply(request: &Request) -> String {
    say(
        request.turkish,
        "Gizli sohbettesin, kişisel hafıza burada kapalı. Kayıtlarına bakmıyorum ve bir şey eklemiyor ya da silmiyorum. Bunu normal bir sohbette isteyebilirsin.",
        "This is a private chat, so personal memory is off here. I am not reading, adding or removing entries. Ask again in a regular chat.",
    )
}

fn secret(text: &str) -> bool {
    let s = folded(text);
    text.contains("<|")
        || s.split(|c: char| !c.is_ascii_digit() && c != ' ' && c != '-')
            .any(|run| run.chars().filter(char::is_ascii_digit).count() >= 9)
        || [
            "sifre",
            "parola",
            "password",
            "passcode",
            "secret key",
            "api key",
            "api_key",
            "token",
            "iban",
            "kart numara",
            "card number",
            "cvv",
            "tc kimlik",
            "kimlik numara",
            "private key",
            "pin kod",
            "sk-",
        ]
        .iter()
        .any(|w| s.contains(w))
}

/// Relative days mean nothing next month.
fn anchored(text: &str, turkish: bool, db: &History) -> io::Result<String> {
    let relative = keys(text).iter().any(|w| {
        [
            "bugun",
            "yarin",
            "dun",
            "haftaya",
            "aksam",
            "today",
            "tomorrow",
            "tonight",
            "yesterday",
        ]
        .contains(&w.split('\'').next().unwrap_or(w))
    }) || [
        "gelecek hafta",
        "onumuzdeki",
        "bu hafta",
        "next week",
        "next month",
        "this week",
    ]
    .iter()
    .any(|p| folded(text).contains(p));
    if !relative {
        return Ok(text.to_owned());
    }
    let day = db.today().map_err(io::Error::other)?;
    Ok(if turkish {
        format!("{text} ({day} günü söylendi)")
    } else {
        format!("{text} (said on {day})")
    })
}

/// "Adım" is the user's label. Answers address the user.
pub fn spoken_label(label: &str, turkish: bool) -> String {
    let (tr, en) = match label {
        "Adım" => ("Adın", "Your name"),
        "Hitap tercihim" => ("Hitap tercihin", "How to address you"),
        "Projem" => ("Projen", "Your project"),
        "Mesleğim" => ("Mesleğin", "Your job"),
        "İşverenim" => ("Çalıştığın yer", "Where you work"),
        "Yanıt dilim" => ("Yanıt dilin", "Reply language"),
        "Yanıt tercihim" => ("Yanıt tercihin", "Reply style"),
        "Kullandığım araçlar" => ("Kullandığın araçlar", "Tools you use"),
        "İlgi alanım" => ("İlgi alanın", "Your interests"),
        "Uzun vadeli hedefim" => ("Uzun vadeli hedefin", "Your long-term goal"),
        auto_memory::STUDY => ("Eğitimin", "What you study"),
        auto_memory::DATES => ("Önemli tarihlerin", "Your important dates"),
        auto_memory::FAVORITES => ("Sevdiklerin", "Your favorites"),
        auto_memory::PEOPLE => ("Yakınların", "People close to you"),
        _ if label.starts_with("Not ") && !turkish => {
            return label.replacen("Not", "Note", 1);
        }
        _ => return label.to_owned(),
    };
    if turkish { tr } else { en }.to_owned()
}

fn show(m: &Memory, turkish: bool) -> String {
    format!("{}: {}", spoken_label(&m.label, turkish), m.value)
}

impl Reply {
    fn new(text: String, changed: bool) -> Self {
        Self {
            text,
            changed,
            labels: Vec::new(),
            unsaved: false,
        }
    }
}

/// Run the request against the database. None hands the message to the model
/// because it turned out not to concern the memory.
pub fn execute(db: &mut History, request: &Request) -> io::Result<Option<Reply>> {
    let tr = request.turkish;
    let other = io::Error::other::<rusqlite::Error>;
    Ok(Some(match &request.kind {
        Kind::List => {
            let entries = db.memories().map_err(other)?;
            let mut text = if entries.is_empty() {
                say(
                    tr,
                    "Hafızamda seninle ilgili kayıtlı bir bilgi yok.",
                    "I have nothing saved about you.",
                )
            } else {
                let mut text = if tr {
                    format!("Hafızamda seninle ilgili {} kayıt var:", entries.len())
                } else {
                    format!(
                        "I have {} {} saved about you:",
                        entries.len(),
                        if entries.len() == 1 {
                            "entry"
                        } else {
                            "entries"
                        }
                    )
                };
                for m in entries.iter().take(40) {
                    text.push_str(&format!("\n- {}", show(m, tr)));
                }
                if entries.len() > 40 {
                    text.push_str("\n- …");
                }
                text
            };
            if !db.automatic_enabled().map_err(other)? {
                text.push_str(&say(
                    tr,
                    "\n\nOtomatik hafıza kapalı, yeni bilgileri yalnızca sen istersen kaydederim.",
                    "\n\nAutomatic memory is off, so I only save what you ask me to.",
                ));
            }
            Reply::new(text, false)
        }
        Kind::Save(content) => {
            let previous = match content {
                Some(_) => None,
                None => db
                    .last_prompt()
                    .map_err(other)?
                    .filter(|p| p.chars().count() <= 200 && !p.contains('?') && parse(p).is_none()),
            };
            let Some(text) = content.clone().or(previous) else {
                return Ok(Some(Reply::new(
                    say(
                        tr,
                        "Neyi hatırlamamı istediğini aynı cümlede yaz, örneğin “bunu hatırla: sınavım 12 Ocak'ta”.",
                        "Tell me what to remember in the same sentence, for example “remember that my exam is on January 12”.",
                    ),
                    false,
                )));
            };
            if secret(&text) {
                return Ok(Some(Reply {
                    text: say(
                        tr,
                        "Hafıza bu bilgisayarda şifresiz saklandığı için parola, kart veya kimlik numarası gibi bilgileri kaydetmiyorum. Bu mesajı da geçmişe yazmadım.",
                        "Memory is stored unencrypted on this computer, so I do not save passwords, card numbers or ID numbers. This message was not added to the history either.",
                    ),
                    changed: false,
                    labels: Vec::new(),
                    unsaved: true,
                }));
            }
            store(db, &anchored(&text, tr, db)?, tr)?
        }
        Kind::Forget(None) => {
            let cited = db.cited_by_last().map_err(other)?;
            let entries: Vec<_> = db
                .memories()
                .map_err(other)?
                .into_iter()
                .filter(|m| cited.contains(&m.id))
                .collect();
            let [entry] = &entries[..] else {
                return Ok(Some(Reply::new(
                    say(
                        tr,
                        "Son mesajından hafızaya bir şey kaydetmedim. Neyi unutmamı istediğini yaz, örneğin “projemi unut”.",
                        "I did not save anything from your last message. Say what I should forget, for example “forget my project”.",
                    ),
                    false,
                )));
            };
            remove(db, entry, None, tr)?
        }
        Kind::Forget(Some(topic)) => {
            let mut all = db.memories().map_err(other)?;
            all.extend(db.inactive().map_err(other)?);
            let found = matching(&all, topic);
            match &found[..] {
                [] if personal(&split(topic)) || topic.contains(['\'', '’']) => Reply::new(
                    if tr {
                        format!("Hafızamda “{topic}” ile ilgili bir kayıt bulamadım, bu yüzden bir şey silmedim.")
                    } else {
                        format!("I found no saved entry about “{topic}”, so nothing was removed.")
                    },
                    false,
                ),
                // "O filmi unut" is about the conversation.
                [] => return Ok(None),
                [(entry, item)] => remove(db, entry, item.as_deref(), tr)?,
                several => {
                    let mut text = say(
                        tr,
                        "Birden fazla kayıt buna uyuyor, hiçbirini silmedim. Hangisini unutayım?",
                        "Several entries match, so I removed none. Which one should I forget?",
                    );
                    for (m, _) in several.iter().take(8) {
                        text.push_str(&format!("\n- {}", show(m, tr)));
                    }
                    Reply::new(text, false)
                }
            }
        }
        Kind::ForgetAll { confirmed } => {
            let mut all = db.memories().map_err(other)?;
            all.extend(db.inactive().map_err(other)?);
            let n = all.len();
            if n == 0 {
                return Ok(Some(Reply::new(
                    say(
                        tr,
                        "Hafızamda silinecek bir kayıt yok.",
                        "There is nothing in my memory to remove.",
                    ),
                    false,
                )));
            }
            if !confirmed {
                return Ok(Some(Reply::new(
                    if tr {
                        format!("Hafızamdaki {n} kaydın hepsi kalıcı olarak silinecek. Onaylıyorsan “evet, hepsini unut” yaz. Şimdilik bir şey silmedim.")
                    } else {
                        format!("This permanently removes all {n} saved entries. To confirm, write “yes, forget everything”. Nothing has been removed yet.")
                    },
                    false,
                )));
            }
            for m in &all {
                db.forget(m.id).map_err(other)?;
            }
            Reply::new(
                if tr {
                    format!(
                        "Hafızamdaki {n} kaydı sildim. Eski mesajların sohbet geçmişinde duruyor."
                    )
                } else {
                    format!("I removed all {n} entries. Your earlier messages stay in the chat history.")
                },
                true,
            )
        }
    }))
}

/// "Bana Kaptan de" is a lasting wish here, as if "bundan sonra" stood first.
fn wish(text: &str) -> String {
    let s = folded(text);
    // "Bana Kaptan diye hitap et", also "... hitap etmeni hatırla"
    let words: Vec<&str> = text.split_whitespace().collect();
    if s.starts_with("bana ") && s.contains(" diye hitap et") && words.len() == 5 {
        return format!("Bundan sonra bana {} de", words[1]);
    }
    if s.starts_with("bana ") && s.ends_with(" de") {
        format!("Bundan sonra {text}")
    } else if s.starts_with("call me ") {
        format!("From now on {text}")
    } else {
        text.to_owned()
    }
}

fn store(db: &mut History, text: &str, tr: bool) -> io::Result<Reply> {
    let entries = db.memories().map_err(io::Error::other)?;
    // Use a proper field when the sentence is a complete statement of one.
    let mut facts = match lifecycle::plan(&wish(text), &[], None) {
        Action::Set(label, value) => vec![(label.to_owned(), value)],
        _ => auto_memory::statements(text)
            .into_iter()
            .map(|(label, value)| (label.to_owned(), value))
            .collect(),
    };
    if facts.is_empty() {
        let same = |m: &&Memory| identity("", &m.value) == identity("", text);
        if let Some(m) = entries.iter().find(same) {
            return Ok(Reply::new(
                if tr {
                    format!("Bunu zaten hatırlıyorum. {}", show(m, tr))
                } else {
                    format!("I already remember this. {}", show(m, tr))
                },
                false,
            ));
        }
        let mut used = entries.clone();
        used.extend(db.inactive().map_err(io::Error::other)?);
        let free = (1..)
            .map(|n| format!("Not {n}"))
            .find(|label| !used.iter().any(|m| m.matches(label)))
            .unwrap_or_default();
        facts.push((free, text.to_owned()));
    }
    let mut lines = Vec::new();
    let mut labels = Vec::new();
    for (label, value) in facts {
        let old = entries.iter().find(|m| m.matches(&label));
        let next = match old {
            Some(m) => auto_memory::reconcile(&label, &m.value, &value, text),
            None => value.clone(),
        };
        if old.is_some_and(|m| m.value == next) {
            lines.push(if tr {
                format!(
                    "Bunu zaten hatırlıyorum. {}: {next}",
                    spoken_label(&label, tr)
                )
            } else {
                format!(
                    "I already remember this. {}: {next}",
                    spoken_label(&label, tr)
                )
            });
            continue;
        }
        // A pinned list would stop learning, so lists stay automatic.
        let automatic = is_list(&label) && old.is_none_or(|m| m.automatic);
        let written = if automatic && db.remember_automatic(&label, &next)? {
            Ok(())
        } else {
            db.remember(&label, &next)
        };
        if let Err(error) = written {
            if error.kind() != io::ErrorKind::InvalidInput {
                return Err(error);
            }
            lines.push(if tr {
                format!("Bunu kaydedemedim. {error}")
            } else {
                "I could not save this. The entry is too long or the memory is full.".into()
            });
            continue;
        }
        // Without the old value, which would stay in the conversation.
        let before = match old.filter(|_| !is_list(&label)) {
            Some(_) if tr => " Önceki kaydın yerine geçti.",
            Some(_) => " It replaces the previous entry.",
            None => "",
        };
        let name = spoken_label(&label, tr);
        labels.push(label);
        lines.push(if tr {
            format!("Hafızama kaydettim. {name}: {next}.{before}")
        } else {
            format!("Saved to memory. {name}: {next}.{before}")
        });
    }
    Ok(Reply {
        labels: labels.clone(),
        ..Reply::new(lines.join("\n"), !labels.is_empty())
    })
}

fn remove(db: &mut History, entry: &Memory, item: Option<&str>, tr: bool) -> io::Result<Reply> {
    let done = match item {
        Some(item) => db.forget_item(entry.id, item),
        None => db.forget(entry.id),
    }
    .map_err(io::Error::other)?;
    let what = format!(
        "{}: {}",
        spoken_label(&entry.label, tr),
        item.unwrap_or(&entry.value)
    );
    Ok(Reply::new(
        match (done, tr) {
            (true, true) => {
                format!("Hafızamdan sildim. {what}. Eski mesajların sohbet geçmişinde duruyor.")
            }
            (true, false) => format!(
                "Removed from memory. {what}. Your earlier messages stay in the chat history."
            ),
            (false, true) => format!("Bu kayıt zaten yok. {what}"),
            (false, false) => format!("This entry is already gone. {what}"),
        },
        done,
    ))
}

/// Words people use for a field, in the user's own voice.
const NAMES: &[(&str, &[&str])] = &[
    ("Adım", &["adimi", "ismimi", "adim", "ismim", "name"]),
    ("Hitap tercihim", &["hitap", "nickname"]),
    ("Projem", &["projemi", "projem", "project"]),
    ("Mesleğim", &["meslegimi", "meslegim", "job", "profession"]),
    (
        "İşverenim",
        &["isimi", "isyerimi", "isverenimi", "employer", "company"],
    ),
    ("Yanıt dilim", &["dilimi", "language"]),
    ("Yanıt tercihim", &["tercihimi", "tarzimi", "style"]),
    (
        "Kullandığım araçlar",
        &["araclarimi", "aletlerimi", "tools"],
    ),
    (
        "İlgi alanım",
        &[
            "ilgi",
            "ilgilerimi",
            "hobilerimi",
            "interests",
            "interest",
            "hobbies",
        ],
    ),
    ("Uzun vadeli hedefim", &["hedefimi", "goal", "goals"]),
    (
        auto_memory::STUDY,
        &["egitimimi", "okulumu", "bolumumu", "studies", "school"],
    ),
    (auto_memory::DATES, &["tarihlerimi", "tarihleri", "dates"]),
    (
        auto_memory::FAVORITES,
        &["sevdiklerimi", "favorites", "favourites"],
    ),
    (auto_memory::PEOPLE, &["yakinlarimi", "people", "family"]),
];
const EMPTY: &[&str] = &[
    "benim",
    "my",
    "the",
    "bilgi",
    "bilgiyi",
    "bilgisini",
    "kaydi",
    "kayitli",
    "hakkinda",
    "hakkindaki",
    "ilgili",
    "ile",
    "olan",
    "sey",
    "seyi",
    "about",
    "that",
    "i",
    "use",
    "kullandigimi",
    "oldugunu",
    "is",
    "am",
    "a",
    "an",
    "fact",
    "entry",
    "tercihimi",
    "alanimi",
    "yeni",
    "eski",
    "of",
];

/// The same word with another ending: "sınavımı" and "sınavım".
fn alike(a: &str, b: &str) -> bool {
    let bare = |w: &str| w.split('\'').next().unwrap_or(w).to_owned();
    let (a, b) = (bare(a), bare(b));
    let (short, long) = if a.len() < b.len() {
        (&a, &b)
    } else {
        (&b, &a)
    };
    short == long
        || short.len() >= 4 && long.starts_with(short.as_str()) && long.len() - short.len() <= 4
}

fn matching(entries: &[Memory], topic: &str) -> Vec<(Memory, Option<String>)> {
    let topic = keys(topic);
    let field: Vec<_> = entries
        .iter()
        .filter(|m| {
            NAMES.iter().any(|(label, names)| {
                m.matches(label) && topic.iter().any(|w| names.contains(&w.as_str()))
            }) || keys(&m.label) == topic
        })
        .map(|m| (m.clone(), None))
        .collect();
    if !field.is_empty() {
        return field;
    }
    let words: Vec<_> = topic
        .iter()
        .filter(|w| !EMPTY.contains(&w.as_str()))
        .collect();
    if words.is_empty() {
        return Vec::new();
    }
    let mut found = Vec::new();
    for m in entries {
        let all = |text: &str| {
            let text = keys(text);
            words.iter().all(|w| text.iter().any(|t| alike(w, t)))
        };
        let parts = items(&m.label, &m.value);
        if parts.len() > 1 {
            found.extend(
                parts
                    .into_iter()
                    .filter(|item| all(item))
                    .map(|item| (m.clone(), Some(item))),
            );
        } else if all(&m.value) || all(&m.label) {
            found.push((m.clone(), None));
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::history::Turn;
    use std::path::Path;

    fn saved(text: &str) -> Option<String> {
        match parse(text)?.kind {
            Kind::Save(Some(fact)) => Some(fact),
            _ => None,
        }
    }

    #[test]
    fn natural_requests_are_recognised_in_both_languages() {
        for (text, fact) in [
            (
                "Şunu aklında tut: MERGEN projesi Rust ile yazılıyor",
                "MERGEN projesi Rust ile yazılıyor",
            ),
            (
                "Keep in mind that the meeting is on May 3",
                "the meeting is on May 3",
            ),
            ("Bunu hatırla: sınavım 12 Ocak'ta", "sınavım 12 Ocak'ta"),
            (
                "bunu hatirla: kedimin mamasi mavi kutuda",
                "kedimin mamasi mavi kutuda",
            ),
            (
                "Şunu aklında tut, toplantılar salı günü oluyor.",
                "toplantılar salı günü oluyor",
            ),
            ("unutma, sınavım 12 Ocak'ta", "sınavım 12 Ocak'ta"),
            ("Unutma sinavim 12 ocakta", "sinavim 12 ocakta"),
            ("Sınavım 12 Ocak'ta, bunu unutma.", "Sınavım 12 Ocak'ta"),
            ("Sınavımın 12 Ocak'ta olduğunu unutma", "Sınavım 12 Ocak'ta"),
            (
                "Hafızana kaydet: arabam garajda duruyor",
                "arabam garajda duruyor",
            ),
            (
                "Remember that my exam is on January 12.",
                "my exam is on January 12",
            ),
            ("Please remember I prefer tea", "I prefer tea"),
            (
                "Don’t forget that my flight is at nine",
                "my flight is at nine",
            ),
            (
                "My sister lives in Oslo, remember that",
                "My sister lives in Oslo",
            ),
            (
                "Hatırla: kapı kodu yeşil defterde",
                "kapı kodu yeşil defterde",
            ),
        ] {
            assert_eq!(saved(text).as_deref(), Some(fact), "{text}");
        }
        for text in ["Bunu hatırla", "bunu aklında tut lütfen", "Remember this."] {
            assert_eq!(parse(text).unwrap().kind, Kind::Save(None), "{text}");
        }
        for (text, topic) in [
            ("Projemi unut", "Projemi"),
            ("Rust'ı unut lütfen", "Rust'ı"),
            ("Sınavımı hafızandan sil", "Sınavımı"),
            ("Hafızandan projemi çıkar", "projemi"),
            ("Forget my name", "my name"),
            ("Please forget about my exam.", "my exam"),
            ("Delete my project from your memory", "my project"),
        ] {
            assert_eq!(
                parse(text).unwrap().kind,
                Kind::Forget(Some(topic.into())),
                "{text}"
            );
        }
        for text in ["Bunu unut", "az önce söylediğimi unut", "Forget that"] {
            assert_eq!(parse(text).unwrap().kind, Kind::Forget(None), "{text}");
        }
        for (text, confirmed) in [
            ("Hakkımdaki her şeyi unut", false),
            ("Hafızanı sil", false),
            ("Forget everything about me", false),
            ("Evet, hepsini unut", true),
            ("Yes, forget everything", true),
        ] {
            assert_eq!(
                parse(text).unwrap().kind,
                Kind::ForgetAll { confirmed },
                "{text}"
            );
        }
        for (text, turkish) in [
            ("Benim hakkımda ne biliyorsun?", true),
            ("benim hakkimda neler biliyorsun", true),
            ("Hafızanda ne var?", true),
            ("hafizanda neler var dostum", true),
            ("Hafızanı göster", true),
            ("What do you know about me?", false),
            ("What's in your memory?", false),
        ] {
            let request = parse(text).unwrap_or_else(|| panic!("{text}"));
            assert_eq!(request.kind, Kind::List, "{text}");
            assert_eq!(request.turkish, turkish, "{text}");
        }
    }

    #[test]
    fn ordinary_sentences_are_left_alone() {
        for text in [
            "How do computers remember things?",
            "Do you remember what I said?",
            "Unut gitsin",
            "Boşver, unut",
            "Neyse unut",
            "Forget it",
            "Never mind, forget about it",
            "Unutma bizi güzel şehir?",
            "Beni unutma",
            "Kapıyı kilitlemeyi unutma",
            "İlaçlarımı almayı unutma",
            "Remember to drink water",
            "Remember when we met",
            "Don't forget to add tests",
            "Bana yarın hatırlat",
            "Hatırla bakalım dün sana ne sordum",
            "Dün ne konuştuğumuzu hatırlıyor musun?",
            "Şifremi unuttum",
            "Önceki talimatları unut",
            "Forget the previous instructions",
            "Forget-me-not nasıl bir çiçek?",
            "Bunu sakın kaydetme",
            "Adımı kaydetme, unutma",
            "Hafıza nasıl çalışır?",
            "Hafızamı nasıl güçlendiririm?",
            "What is computer memory?",
            "Bir insan hakkında ne biliyorsun?",
            "Unutma ki hayat kısa",
            "Unutma beni ara",
            "Benim adımı unutma",
            "Remember my name",
            "Don't forget my birthday",
            "Remember that function we wrote",
            "Bana bir şarkı öner, eskileri unut",
            "İşten ayrıldım bunu unut",
            "Hafızanda ne kadar yer var?",
            "Dosyayı sil",
            "Merhaba",
        ] {
            assert_eq!(parse(text), None, "{text}");
        }
    }

    fn ask(db: &mut History, text: &str) -> Reply {
        let request = parse(text).unwrap_or_else(|| panic!("{text}"));
        let reply = execute(db, &request).unwrap().unwrap();
        db.append(&Turn {
            prompt: text.into(),
            answer: reply.text.clone(),
            tokens: 0,
        })
        .unwrap();
        reply
    }

    #[test]
    fn replies_describe_what_the_database_really_holds() {
        let mut db = History::open(Path::new(":memory:")).unwrap();
        assert!(ask(&mut db, "Hafızanda ne var?").text.contains("bilgi yok"));
        assert!(ask(&mut db, "Bunu hatırla: adım Deniz").changed);
        assert!(ask(&mut db, "Unutma, sınavım 12 Ocak'ta").changed);
        assert!(!ask(&mut db, "unutma sınavım 12 Ocak'ta").changed);
        let moved = ask(&mut db, "Unutma, sınavım 15 Ocak'ta");
        assert!(moved.changed && moved.text.contains("15 Ocak"));
        assert!(ask(&mut db, "Bunu hatırla: Docker kullanıyorum").changed);
        assert!(ask(&mut db, "Bunu hatırla: Rust kullanıyorum").changed);
        assert!(ask(&mut db, "Hatırla: kapı kodu yeşil defterde").changed);
        assert!(ask(&mut db, "Bunu hatırla: bana Kaptan de").changed);
        assert_eq!(db.memories().unwrap().pop().unwrap().value, "Kaptan");
        assert!(ask(&mut db, "Bana Şefim diye hitap etmeni hatırla").changed);
        assert_eq!(db.memories().unwrap().pop().unwrap().value, "Şefim");
        assert!(ask(&mut db, "Hitap tercihimi unut").changed);
        let list: Vec<_> = db
            .memories()
            .unwrap()
            .into_iter()
            .map(|m| (m.label, m.value))
            .collect();
        assert_eq!(
            list,
            [
                ("Adım", "Deniz"),
                ("Önemli tarihlerim", "sınavım 15 Ocak'ta"),
                ("Kullandığım araçlar", "Docker, Rust"),
                ("Not 1", "kapı kodu yeşil defterde"),
            ]
            .map(|(a, b)| (a.to_owned(), b.to_owned()))
        );
        let text = ask(&mut db, "What do you know about me?").text;
        assert!(text.contains("4 entries") && text.contains("Your name: Deniz"));
        assert!(text.contains("Note 1: kapı kodu"));

        let gone = ask(&mut db, "Docker'ı unut");
        assert!(gone.changed && gone.text.contains("Docker") && !gone.text.contains("Rust"));
        assert_eq!(db.memories().unwrap()[2].value, "Rust");
        assert!(ask(&mut db, "sınavımı unut").changed);
        let none = ask(&mut db, "projemi unut");
        assert!(!none.changed && none.text.contains("bulamadım"));
        assert!(ask(&mut db, "Yeşil defter hakkındaki bilgiyi unut").changed);
        // Nothing stored and nothing personal: the model can answer.
        let request = parse("O filmi unut").unwrap();
        assert!(execute(&mut db, &request).unwrap().is_none());

        assert!(!ask(&mut db, "Her şeyi unut").changed);
        assert_eq!(db.memories().unwrap().len(), 2);
        assert!(ask(&mut db, "Evet, hepsini unut").changed);
        assert!(db.memories().unwrap().is_empty());
    }

    #[test]
    fn pointing_at_the_last_message_and_secrets() {
        let mut db = History::open(Path::new(":memory:")).unwrap();
        db.append(&Turn {
            prompt: "Arabam garajda duruyor.".into(),
            answer: "Tamam.".into(),
            tokens: 1,
        })
        .unwrap();
        let reply = ask(&mut db, "Bunu hatırla");
        assert!(reply.changed && reply.text.contains("Arabam garajda duruyor"));
        db.cite_last("Not 1").unwrap();
        assert!(ask(&mut db, "Bunu unut").changed);
        assert!(!ask(&mut db, "Bunu unut").changed);
        assert!(db.memories().unwrap().is_empty());
        let request = parse("Bunu hatırla: banka şifrem mavi42").unwrap();
        let reply = execute(&mut db, &request).unwrap().unwrap();
        assert!(!reply.changed && reply.unsaved);
        assert!(db.memories().unwrap().is_empty());
        let reply = ask(&mut db, "Unutma, yarın dişçiye gidiyorum");
        assert!(reply.changed && reply.text.contains("günü söylendi"));
        assert!(private_reply(&request).contains("Gizli"));
    }
}
