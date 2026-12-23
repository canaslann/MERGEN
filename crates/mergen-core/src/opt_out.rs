//! Recognise a request to keep a message out of history and memory.
//!
//! Turkish "kaydetme" is both a command ("don't save") and a noun ("saving"),
//! so the words around it decide. When both readings are possible, prefer
//! privacy: forgetting a harmless message costs less than keeping a secret.

use crate::auto_memory::folded;

struct Clause<'a> {
    /// The clause as written, with its closing punctuation.
    source: &'a str,
    words: Vec<String>,
    question: bool,
}

fn clauses(text: &str) -> Vec<Clause<'_>> {
    let mut result = Vec::new();
    let mut start = 0;
    let ends = text
        .char_indices()
        .filter(|(_, c)| ".!?,;:\n()…".contains(*c))
        .map(|(i, c)| (i, c.len_utf8(), c == '?'))
        .chain([(text.len(), 0, false)]);
    for (index, width, question) in ends {
        let words: Vec<String> = folded(&text[start..index])
            .replace(['’', '‘', '`'], "'")
            .replace("log'la", "logla")
            .split(|c: char| !c.is_alphanumeric() && c != '\'')
            .map(|w| w.trim_matches('\''))
            .filter(|w| !w.is_empty())
            .map(str::to_owned)
            .collect();
        let source = &text[start..index + width];
        start = index + width;
        if !words.is_empty() {
            result.push(Clause {
                source,
                words,
                question,
            });
        }
    }
    result
}

/// The message without its request for privacy. Models comment on such a
/// request, and may even claim the opposite of what the app does.
/// None when the request cannot be separated from the rest.
pub fn without_request(text: &str) -> Option<String> {
    let clauses = clauses(text);
    let (requests, rest): (Vec<_>, Vec<_>) = clauses.iter().partition(|c| turkish(c) || english(c));
    let bare = |c: &&Clause| {
        c.words.iter().all(|w| {
            in_request(w, true) || in_request(w, false) || REPLY.iter().any(|r| w.starts_with(r))
        })
    };
    if requests.is_empty() || rest.is_empty() || !requests.iter().all(bare) {
        return None;
    }
    let text: String = rest.iter().map(|c| c.source).collect();
    Some(text.trim().trim_end_matches([',', ':', ';']).to_owned())
}

/// "Bunu kaydetmeden cevapla: ..." and "Answer without saving this: ..."
const REPLY: &[&str] = &[
    "cevap", "yanit", "soyle", "answer", "reply", "without", "but", "and",
];

fn starts(word: Option<&String>, stems: &[&str]) -> bool {
    word.is_some_and(|w| stems.iter().any(|s| w.starts_with(s)))
}

fn is(word: Option<&String>, list: &[&str]) -> bool {
    word.is_some_and(|w| list.contains(&w.as_str()))
}

/// Verbs that mean "save" on their own, up to the negative "-me/-ma".
const SAVE: &[&str] = &[
    "kaydetme",
    "kaydedilme",
    "kaydolma",
    "saklama",
    "saklanma",
    "hatirlama",
    "hatirlanma",
    "arsivleme",
    "loglama",
    "depolama",
];
/// Verbs that only mean "save" together with a place such as "hafızana".
const PLACE: &[&str] = &[
    "hafiza", "belleg", "akl", "kayda", "kaydi", "kayit", "kayd", "not", "gecmis",
];
const PLACED: &[&str] = &[
    "yazma", "alma", "alinma", "ekleme", "eklenme", "koyma", "atma", "tutma", "tutulma", "gecirme",
    "gecme", "isleme", "etme", "edilme", "birakma",
];
/// What the user points at. Makes a command likely.
const TARGET: &[&str] = &[
    "bunu", "bunlar", "bunun", "sunu", "sunlar", "onu", "onlar", "sakin", "lutfen", "sana", "size",
    "soyledi", "anlatti", "yazdi", "dedi", "mesaj", "konusma", "sohbet", "hafizan", "bellegin",
    "aklin", "adimi", "ismimi",
];
/// A following word that turns "kaydetme" into a noun.
const NOUN: &[&str] = &[
    "islem",
    "buton",
    "dugme",
    "tus",
    "ayar",
    "ozelli",
    "secene",
    "yontem",
    "yol",
    "sekl",
    "hata",
    "sorun",
    "sebeb",
    "neden",
    "zaman",
    "sure",
    "alan",
    "format",
    "nasil",
    "nedir",
    "ne",
    "gerek",
    "imkan",
    "hakk",
    "izn",
    "sirasinda",
    "esnasinda",
    "icin",
    "hiz",
    "kab",
    "teknik",
    "defter",
    "strateji",
    "uygulama",
    "program",
    "aliskanl",
    "zorunlul",
    "kosul",
    "surec",
    "amac",
    "ile",
    "demedi",
    "demiyo",
    "dememis",
    "konusunda",
    "politika",
    "kapasite",
    "mantig",
];
/// A following word that keeps it a command.
const SOFT: &[&str] = &[
    "lutfen", "olur", "tamam", "sakin", "ama", "fakat", "cunku", "ve", "ki", "de", "da", "bunu",
    "bunlar", "sunu", "onu", "dedi", "diyo", "demis", "artik", "hic", "asla", "sadece", "yalnizca",
    "simdi", "bir", "dostum", "bro", "kanka", "abi", "hocam", "mergen", "rica", "ne", "yoksa",
    "sen", "siz",
];

fn turkish(clause: &Clause) -> bool {
    let words = &clause.words;
    let joined = format!(" {} ", words.join(" "));
    if [
        " aramizda kalsin ",
        " aramizda kalacak ",
        " kayit disi ",
        " gizli kalsin ",
    ]
    .iter()
    .any(|p| joined.contains(p))
    {
        return true;
    }
    words.iter().enumerate().any(|(i, word)| {
        let stem = SAVE.iter().find(|s| word.starts_with(**s)).or_else(|| {
            // The place may stand next to the verb or one word before it.
            let near = &words[i.saturating_sub(2)..i];
            near.iter()
                .any(|w| PLACE.iter().any(|p| w.starts_with(p)))
                .then(|| PLACED.iter().find(|s| word.starts_with(**s)))
                .flatten()
        });
        let Some(stem) = stem else {
            return false;
        };
        let ending = &word[stem.len()..];
        let rest = &words[i + 1..];
        let next = rest.first();
        let refuses = rest.iter().take(4).any(|w| {
            ["istemiyor", "istemem", "istemez", "istemedi"]
                .iter()
                .any(|s| w.starts_with(s))
        }) || rest
            .windows(2)
            .take(3)
            .any(|w| w[0] == "gerek" && w[1] == "yok");
        match ending {
            // kaydetmeyin, kaydetmesin, kaydedilmesinler
            "yin" | "yiniz" | "sin" | "sinlar" | "sinler" => true,
            "yelim" | "yalim" => true,
            // "Bunu kaydetmek istemiyorum", but not "dosyayı kaydetmek ..."
            "k" => refuses && points(&words[..i]),
            // kaydetmesen, kaydetmeseniz
            "sen" | "seniz" | "san" | "saniz" | "sek" | "sak" => true,
            // kaydetmemeni istiyorum
            _ if ending.starts_with("meni") || ending.starts_with("mani") => true,
            _ if ending.starts_with("menizi") || ending.starts_with("manizi") => true,
            _ if ending.starts_with("mesini") || ending.starts_with("masini") => true,
            // kaydetmezsen sevinirim, but not "kaydetmezsen kaybolur"
            "zsen" | "zseniz" | "zsan" | "zsaniz" => rest.iter().take(3).any(|w| {
                ["sevin", "memnun", "iyi", "guzel"]
                    .iter()
                    .any(|s| w.starts_with(s))
            }),
            "z" => is(next, &["misin", "misiniz"]),
            // kaydetmeden cevapla, but not "kaydetmeden kapattım"
            "den" | "dan" => starts(
                next,
                &[
                    "cevap", "yanit", "soyle", "anlat", "devam", "acikla", "yorum", "bak", "yaz",
                ],
            ),
            // kaydetmeni istemiyorum, kaydetmene gerek yok
            _ if !ending.is_empty() => refuses,
            _ => {
                if starts(next, NOUN) && !is(next, &["neden"]) && !is_plea(rest) {
                    return false;
                }
                let before = &words[..i];
                if is(
                    before.last(),
                    &["otomatik", "farkli", "veri", "toplu", "dosya"],
                ) {
                    return false;
                }
                points(before)
                    || match next {
                        Some(_) => starts(next, SOFT),
                        // "Excel'de kaydetme?" asks about saving.
                        None => !clause.question,
                    }
            }
        }
    })
}

fn points(words: &[String]) -> bool {
    words
        .iter()
        .any(|w| TARGET.iter().any(|t| w.starts_with(t)))
}

/// "ne olur" (please) starts with a word that otherwise marks a question.
fn is_plea(rest: &[String]) -> bool {
    rest.len() >= 2 && rest[0] == "ne" && rest[1].starts_with("olur")
}

const VERBS: &[&str] = &[
    "save", "store", "remember", "record", "log", "memorize", "memorise", "retain", "archive",
];
const DONE: &[&str] = &[
    "saved",
    "stored",
    "remembered",
    "recorded",
    "logged",
    "memorized",
    "memorised",
    "retained",
    "archived",
    "kept",
];
const ING: &[&str] = &[
    "saving",
    "storing",
    "remembering",
    "recording",
    "logging",
    "memorizing",
    "keeping",
];
const OBJECT: &[&str] = &[
    "this", "that", "it", "these", "those", "any", "anything", "my", "what", "our", "the",
];

fn english(clause: &Clause) -> bool {
    let joined = clause
        .words
        .join(" ")
        .replace("dont ", "don't ")
        .replace("do not ", "don't ")
        .replace("should not ", "shouldn't ")
        .replace("must not ", "mustn't ");
    let words: Vec<String> = joined.split(' ').map(str::to_owned).collect();
    let padded = format!(" {joined} ");
    if [
        " off the record ",
        " between us ",
        " between you and me ",
        " keep this private ",
        " keep that private ",
        " keep it private ",
        " keep this secret ",
        " keep this confidential ",
    ]
    .iter()
    .any(|p| padded.contains(p))
    {
        return true;
    }
    words.iter().enumerate().any(|(i, word)| {
        let mut rest = &words[i + 1..];
        if word == "don't" {
            // "don't ever save", "don't you dare save"
            while let [first, tail @ ..] = rest {
                let dare = first == "you" && is(tail.first(), &["dare"]);
                if !dare
                    && !["ever", "even", "please", "dare", "actually"].contains(&first.as_str())
                {
                    break;
                }
                rest = tail;
            }
        }
        let next = rest.first();
        let object = is(rest.get(1), OBJECT);
        match word.as_str() {
            "don't" | "never" => {
                // "I don't want you to save this", not "I don't want to save".
                if is(next, &["want"]) && !is(rest.get(1), &["to"]) {
                    return rest
                        .iter()
                        .take(9)
                        .any(|w| [VERBS, DONE, ING].iter().any(|l| l.contains(&w.as_str())));
                }
                // A statement about someone: "I don't remember his name".
                if i > 0
                    && is(
                        words.get(i - 1),
                        &[
                            "i", "we", "they", "you", "who", "people", "users", "apps", "that",
                        ],
                    )
                {
                    return false;
                }
                let opening = words[..i].iter().all(|w| {
                    [
                        "please", "but", "and", "so", "hey", "ok", "okay", "also", "just",
                        "mergen", "actually", "then", "no", "kindly",
                    ]
                    .contains(&w.as_str())
                });
                let listed = is(next, VERBS) && (object || opening);
                let kept = is(next, &["keep"])
                    && (is(rest.get(1), &["this", "that", "it", "any", "my"])
                        || rest.iter().take(4).any(|w| w == "record" || w == "log"));
                let noted = is(next, &["add", "put", "write", "commit"])
                    && rest
                        .iter()
                        .take(7)
                        .any(|w| ["memory", "history", "down"].contains(&w.as_str()));
                listed || kept || noted
            }
            "shouldn't" | "mustn't" => {
                is(next, VERBS) && object || is(next, &["be"]) && is(rest.get(1), DONE)
            }
            // "Can you not save this?", "Not to be saved"
            "not" => {
                let asked = i >= 2
                    && words[i - 1] == "you"
                    && is(words.get(i - 2), &["can", "could", "would", "will"]);
                asked && is(next, VERBS) && object
                    || rest.len() >= 3
                        && rest[0] == "to"
                        && rest[1] == "be"
                        && is(rest.get(2), DONE)
            }
            "didn't" => words[..i].iter().any(|w| w == "rather") && is(next, VERBS) && object,
            "nothing" | "none" => rest
                .windows(2)
                .take(8)
                .any(|w| w[0] == "be" && DONE.contains(&w[1].as_str())),
            "avoid" | "stop" => is(next, ING) && object,
            "without" => is(next, ING) && object && words[0] != "how",
            "need" => i > 0 && words[i - 1] == "no" && is(next, &["to"]) && is(rest.get(1), VERBS),
            _ => false,
        }
    })
}

/// The user asks that this message stays out of saved history and memory.
pub fn off_the_record(text: &str) -> bool {
    clauses(text).iter().any(|c| turkish(c) || english(c))
}

/// Words that only make up the request itself, compared by prefix.
const PLAIN_TR: &[&str] = &[
    "az",
    "once",
    "demin",
    "biraz",
    "son",
    "yukaridaki",
    "bu",
    "su",
    "o",
    "benim",
    "bilgi",
    "sey",
    "hic",
    "yere",
    "tamam",
    "olur",
    "mu",
    "mi",
    "misin",
    "misiniz",
    "istemi",
    "istemem",
    "gerek",
    "yok",
    "rica",
    "ederim",
    "ediyorum",
    "tesekkur",
    "ya",
    "kanka",
    "dostum",
    "bro",
    "mergen",
    "ne",
];
const PLAIN_EN: &[&str] = &[
    "please",
    "pls",
    "don't",
    "dont",
    "do",
    "not",
    "ever",
    "never",
    "this",
    "that",
    "it",
    "my",
    "last",
    "previous",
    "earlier",
    "message",
    "messages",
    "chat",
    "conversation",
    "what",
    "i",
    "just",
    "said",
    "wrote",
    "you",
    "to",
    "in",
    "your",
    "memory",
    "history",
    "want",
    "the",
    "a",
    "of",
    "off",
    "any",
    "anything",
    "should",
    "shouldn't",
    "no",
    "need",
    "keep",
    "add",
    "thanks",
    "ok",
    "okay",
    "now",
    "can",
    "could",
    "be",
    "mergen",
];

fn in_request(word: &str, turkish: bool) -> bool {
    if turkish {
        [SAVE, PLACE, PLACED, TARGET, PLAIN_TR].iter().any(|list| {
            // Short words would otherwise match unrelated longer ones.
            list.iter()
                .any(|p| word == *p || p.chars().count() > 3 && word.starts_with(p))
        })
    } else {
        [VERBS, DONE, ING, PLAIN_EN]
            .iter()
            .any(|list| list.contains(&word))
    }
}

/// A fixed reply to a request that says nothing else. Models tend to promise
/// that nothing is ever stored, which is untrue for earlier messages.
pub fn acknowledgement(text: &str, private: bool) -> Option<&'static str> {
    let clauses = clauses(text);
    let turkish_request = clauses.iter().any(turkish);
    if !turkish_request && !clauses.iter().any(english) {
        return None;
    }
    let plain = clauses
        .iter()
        .flat_map(|c| &c.words)
        .all(|w| in_request(w, turkish_request));
    if !plain {
        return None;
    }
    Some(match (turkish_request, private) {
        (true, true) => "Gizli sohbettesin. Buradaki mesajlar geçmişe ve hafızaya kaydedilmiyor.",
        (true, false) => "Tamam, bu mesajı kaydetmiyorum. Daha önce gönderdiğin mesajlar kayıtlı kalır. Silmek istersen sohbeti geçmişten, öğrendiğim bilgileri Kişisel hafıza bölümünden kaldırabilirsin.",
        (false, true) => "This is a private chat. Messages here are not saved to history or memory.",
        (false, false) => "Okay, I won't save this message. Messages you sent earlier stay saved. To remove them, delete the chat from your history, and remove learned facts in Personal memory.",
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn everyday_requests_are_told_apart_from_questions_about_saving() {
        let examples: serde_json::Value =
            serde_json::from_str(include_str!("../../../tests/opt_out.json")).unwrap();
        let mut wrong = Vec::new();
        for (kind, expected) in [("private", true), ("normal", false)] {
            for text in examples[kind].as_array().unwrap() {
                let text = text.as_str().unwrap();
                if off_the_record(text) != expected {
                    wrong.push(format!("{kind}: {text}"));
                }
            }
        }
        assert!(wrong.is_empty(), "{wrong:#?}");
    }

    #[test]
    fn bare_requests_get_an_honest_fixed_reply() {
        for text in [
            "Bunu kaydetme",
            "Az önceki mesajımı kaydetme.",
            "Bunu sakın hafızana yazma lütfen",
            "Demin söylediklerimi kaydetme olur mu?",
            "Bu konuşmayı kaydetmeyin",
            "Bunu kaydetmeni istemiyorum",
        ] {
            let reply = acknowledgement(text, false).unwrap_or_else(|| panic!("{text}"));
            assert!(reply.contains("kayıtlı kalır"));
        }
        for text in [
            "Please don't save this",
            "Don't save my last message",
            "Do not remember what I just said",
        ] {
            let reply = acknowledgement(text, false).unwrap_or_else(|| panic!("{text}"));
            assert!(reply.contains("stay saved"));
        }
        assert!(acknowledgement("Bunu kaydetme", true)
            .unwrap()
            .contains("Gizli sohbet"));
        // Anything with content of its own still goes to the model.
        for text in [
            "Sevgilimden ayrıldım, bunu kaydetme",
            "Oğlum öldü, bunu kaydetme",
            "Bugün ağladım bunu kaydetme",
            "Ölmek istiyorum bunu kaydetme",
            "Maaşım 45678 lira, bunu sakın kaydetmeyin. Bütçe öner.",
            "Bunu kaydetmeden cevapla: maaşım yeter mi?",
            "I hate my job, don't save this",
            "Dosyayı kaydetme işlemi nasıl yapılır?",
            "Merhaba",
        ] {
            assert!(acknowledgement(text, false).is_none(), "{text}");
        }
    }

    #[test]
    fn the_privacy_request_is_removed_before_the_model_sees_the_message() {
        for (text, rest) in [
            (
                "Maaşım 45678 lira, bunu sakın kaydetmeyin. Bir bütçe önerisi ver.",
                "Maaşım 45678 lira, Bir bütçe önerisi ver.",
            ),
            (
                "Bunu kaydetmeden cevapla: maaşım yeter mi?",
                "maaşım yeter mi?",
            ),
            (
                "Bunu kaydetme. İşten ayrılmak istiyorum, ne dersin?",
                "İşten ayrılmak istiyorum, ne dersin?",
            ),
            (
                "My salary is 45678, please don't ever store it. Suggest a budget.",
                "My salary is 45678, Suggest a budget.",
            ),
            ("I hate my job, don't save this", "I hate my job"),
        ] {
            assert_eq!(without_request(text).as_deref(), Some(rest), "{text}");
        }
        // Mixed into one clause, or not a request at all.
        for text in [
            "Sevgilimden ayrıldım bunu kaydetme sakın",
            "Maaşımı kaydetme ama bütçe öner",
            "Dosyayı kaydetme işlemi nasıl yapılır?",
            "Bunu kaydetme",
        ] {
            assert_eq!(without_request(text), None, "{text}");
        }
    }
}
