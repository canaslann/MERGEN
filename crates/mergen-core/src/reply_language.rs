//! Find the language a user explicitly asks the reply to be in.
//!
//! "İngilizceye çevir" is written in Turkish but wants English. Telling the
//! model to follow the language of the message gives the wrong instruction.

use crate::auto_memory::folded;

const NAMES: &[(&str, &str, &str)] = &[
    ("ingilizce", "english", "English"),
    ("turkce", "turkish", "Turkish"),
    ("almanca", "german", "German"),
    ("fransizca", "french", "French"),
    ("ispanyolca", "spanish", "Spanish"),
    ("italyanca", "italian", "Italian"),
    ("portekizce", "portuguese", "Portuguese"),
    ("rusca", "russian", "Russian"),
    ("arapca", "arabic", "Arabic"),
    ("japonca", "japanese", "Japanese"),
    ("korece", "korean", "Korean"),
    ("cince", "chinese", "Chinese"),
    ("yunanca", "greek", "Greek"),
    ("hollandaca", "dutch", "Dutch"),
    ("farsca", "persian", "Persian"),
    ("azerice", "azerbaijani", "Azerbaijani"),
    ("kurtce", "kurdish", "Kurdish"),
    ("latince", "latin", "Latin"),
];

/// Complete forms only, so "çevrilmiş kitap" and "yazma becerisi" do not count.
const TRANSLATE_TR: &[&str] = &[
    "cevir",
    "cevirir",
    "cevirin",
    "cevirsene",
    "cevirebilir",
    "cevirmeni",
    "ceviri",
    "cevirisini",
    "cevirip",
    "tercume",
];
const WRITE_TR: &[&str] = &[
    "yaz",
    "yazar",
    "yazsana",
    "yazin",
    "yazabilir",
    "soyle",
    "soyler",
    "soylesene",
    "anlat",
    "anlatir",
    "acikla",
    "aciklar",
    "cevap",
    "cevapla",
    "yanit",
    "yanitla",
    "ozetle",
    "ver",
    "devam",
    "konus",
    "tekrarla",
    "olsun",
];
const WRITE_EN: &[&str] = &[
    "say",
    "write",
    "reply",
    "answer",
    "respond",
    "explain",
    "tell",
    "put",
    "summarize",
    "summarise",
    "repeat",
    "speak",
    "continue",
    "give",
    "rewrite",
    "rephrase",
];

pub struct Requested {
    pub language: &'static str,
    /// The text itself is wanted, not a comment about it.
    pub translation: bool,
}

pub fn requested(text: &str) -> Option<Requested> {
    let words: Vec<String> = folded(text)
        .replace('’', "'")
        .split(|c: char| !c.is_alphanumeric() && c != '\'')
        .filter(|w| !w.is_empty())
        .map(str::to_owned)
        .collect();
    let mut found: Option<Requested> = None;
    for (i, word) in words.iter().enumerate() {
        let Some((language, turkish, ending)) = NAMES.iter().find_map(|(tr, en, name)| {
            word.strip_prefix(tr)
                .map(|end| (*name, true, end.trim_start_matches('\'').to_owned()))
                .or_else(|| (word == en).then(|| (*name, false, String::new())))
        }) else {
            continue;
        };
        let after = &words[i + 1..];
        let near = |list: &[&str], count: usize| {
            after.iter().take(count).any(|w| list.contains(&w.as_str()))
        };
        let (wanted, translation) = if turkish {
            match ending.as_str() {
                // "İngilizceye çevir", also with a few words in between
                "ye" | "ya" => (near(TRANSLATE_TR, 3), true),
                // "İngilizcesini yaz", "İngilizcesi ne?"
                "si" | "sini" => (near(WRITE_TR, 2) || near(&["ne", "nedir"], 1), true),
                // "İngilizce anlat", "İngilizce olarak cevap ver"
                "" => (
                    near(TRANSLATE_TR, 1)
                        || near(WRITE_TR, 3) && !near(&["kurs", "kitap", "ogren"], 2),
                    false,
                ),
                _ => (false, false),
            }
        } else {
            let before = i.checked_sub(1).map(|b| words[b].as_str());
            let translate = words[..i].iter().any(|w| w.starts_with("translat"));
            match before {
                Some("to" | "into") if translate => (true, true),
                Some("in") => (
                    translate
                        || words[..i].iter().any(|w| WRITE_EN.contains(&w.as_str()))
                        || i == 1,
                    // "Say it in French" asks for the same text.
                    translate || i >= 2 && matches!(words[i - 2].as_str(), "it" | "that" | "this"),
                ),
                _ => (false, false),
            }
        };
        if wanted {
            // Two different targets: leave the choice to the model.
            if found.as_ref().is_some_and(|f| f.language != language) {
                return None;
            }
            found = Some(Requested {
                language,
                translation,
            });
        }
    }
    found
}

/// Words a request about the previous reply is made of. Endings are free.
const REQUEST_STEMS: &[&str] = &[
    "cevir", "tercume", "kisa", "ozet", "cumle", "indir", "bunu", "sunu", "mesaj", "cevab",
    "yanit", "misin", "musun", "translat", "shorten", "short", "summari", "sentence", "please",
    "lutfen",
];
const REQUEST_WORDS: &[&str] = &[
    "onu", "onun", "tek", "bir", "iki", "ve", "sonra", "simdi", "once", "onceki", "son", "biraz",
    "daha", "de", "da", "bana", "yaz", "yazar", "yazip", "soyle", "soyler", "ver", "verir", "az",
    "olarak", "it", "that", "this", "to", "into", "in", "now", "and", "then", "say", "make",
    "write", "one", "two", "a", "can", "could", "you", "your", "last", "previous", "reply",
    "answer", "message", "the", "me", "more", "concise", "brief", "briefly", "give",
];

/// True when a translation request means the previous reply. Any other word
/// may be the text itself or point elsewhere ("Sorumu İngilizceye çevir").
pub fn about_last_reply(text: &str) -> bool {
    if text.contains([':', '"', '“', '«', '\n']) || !requested(text).is_some_and(|r| r.translation)
    {
        return false;
    }
    folded(text)
        .replace('’', "'")
        .split(|c: char| !c.is_alphanumeric() && c != '\'')
        .filter(|w| !w.is_empty())
        .all(|w| {
            REQUEST_WORDS.contains(&w)
                || REQUEST_STEMS.iter().any(|stem| w.starts_with(stem))
                || NAMES
                    .iter()
                    .any(|(tr, en, _)| w.starts_with(tr) || &w == en)
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_request_for_another_language_changes_the_reply() {
        for (text, language, translation) in [
            (
                "Bunu tek cümleye indir ve İngilizceye çevir.",
                "English",
                true,
            ),
            ("Şimdi bunu Almancaya çevir", "German", true),
            ("İngilizce'ye çevirir misin?", "English", true),
            ("Şunu Türkçeye çevir: The door is open.", "Turkish", true),
            ("Bunun İngilizcesini yaz", "English", true),
            ("Bunun Fransızcası ne?", "French", true),
            ("Translate that to Turkish.", "Turkish", true),
            ("Shorten it and translate it into German", "German", true),
            ("Bunu İngilizce anlat", "English", false),
            ("Bundan sonra İngilizce olarak cevap ver", "English", false),
            ("Say it in French", "French", true),
            ("Explain ownership in French", "French", false),
            ("In English please", "English", false),
        ] {
            let r = requested(text).unwrap_or_else(|| panic!("{text}"));
            assert_eq!(
                (r.language, r.translation),
                (language, translation),
                "{text}"
            );
        }
        for text in [
            "İngilizcemi nasıl geliştiririm?",
            "İngilizce kursu önerir misin?",
            "İngilizce yazma becerimi geliştirmek istiyorum",
            "İngilizceye çevrilmiş Türk romanları öner",
            "Türkçe ve İngilizce arasındaki fark nedir?",
            "Bunu İngilizceye çevir ve kuralı Türkçe açıkla",
            "What is the German word order?",
            "I live in Turkish Cyprus",
            "How can I improve my English?",
            "Merhaba",
        ] {
            assert!(requested(text).is_none(), "{text}");
        }
    }

    #[test]
    fn a_translation_request_is_about_the_last_reply_only_without_its_own_text() {
        for text in [
            "Bunu tek cümleye indir ve İngilizceye çevir.",
            "Almancaya çevirir misin?",
            "Kısalt ve İngilizceye çevir",
            "Son mesajını İngilizceye çevir.",
            "Bunun Fransızcasını yaz",
            "Shorten it and translate it into Turkish",
            "Now say it in Turkish.",
        ] {
            assert!(about_last_reply(text), "{text}");
        }
        for text in [
            "Şunu Türkçeye çevir: The door is open.",
            "Yarın erken kalkmam lazım cümlesini İngilizceye çevir",
            "Sorumu İngilizceye çevir",
            "\"Günaydın\" Almancaya çevir",
            "Translate good morning to Turkish",
            "Bunu İngilizce anlat",
            "Bunu kısalt",
        ] {
            assert!(!about_last_reply(text), "{text}");
        }
    }
}
