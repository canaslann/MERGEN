//! Extract profile fields from a single user message. Never replay the
//! transcript, assistant responses or past memories into the extractor.
use serde_json::Value;
use std::io;

const FIELDS: &[(&str, &str)] = &[
    ("name", "Adım"),
    ("nickname", "Hitap tercihim"),
    ("project", "Projem"),
    ("job", "Mesleğim"),
    ("employer", "İşverenim"),
    ("language", "Yanıt dilim"),
    ("style", "Yanıt tercihim"),
    ("tools", "Kullandığım araçlar"),
    ("interest", "İlgi alanım"),
    ("goal", "Uzun vadeli hedefim"),
];

pub(crate) fn folded(s: &str) -> String {
    s.replace('İ', "i")
        .to_lowercase()
        .replace(['ı', 'î'], "i")
        .replace('ş', "s")
        .replace('ğ', "g")
        .replace('ü', "u")
        .replace('ö', "o")
        .replace('ç', "c")
}

pub fn off_the_record(text: &str) -> bool {
    let s = folded(text)
        .replace('’', "'")
        .split(|c: char| !c.is_alphanumeric() && c != '\'')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let padded = format!(" {s} ");
    [
        " kaydetme ",
        " kaydetmeni istemiyorum ",
        " kayda alma ",
        " bunu saklama ",
        " hafizana yazma ",
        " hafizana alma ",
        " hafizaya alma ",
        " bunu hatirlama ",
        " aklinda tutma ",
        " don't save ",
        " do not save ",
        " don't remember ",
        " do not remember ",
        " off the record ",
    ]
    .iter()
    .any(|phrase| padded.contains(phrase))
}

pub fn eligible(text: &str) -> bool {
    let s = folded(text);
    if text.len() > 1200
        || off_the_record(text)
        || text.contains(['@', '`', '{', '}', '"', '“', '”'])
        || text.contains("<|")
        || s.split_whitespace().count() < 2
        || s.chars().filter(char::is_ascii_digit).count() >= 5
    {
        return false;
    }
    // Skip questions with no preceding statement, copied instructions,
    // opt-outs and likely secrets before involving the extractor.
    if s.ends_with('?') && !s[..s.len() - 1].contains(['.', ';', '!', ',']) {
        return false;
    }
    ![
        "hatirlama ",
        "hatirlama.",
        "hatirlamani istem",
        "hatirlama!",
        "bunu unut",
        "unut bunu",
        "ornegin",
        "ornek",
        "misal",
        "farz et",
        "hikaye",
        "senaryo",
        "karakter",
        "kurgu",
        "hayal et",
        "varsay",
        "diyelim ki",
        "rol yap",
        "pretend",
        "if my ",
        "what if",
        "if i ",
        "eger ",
        "eskiden ",
        "used to ",
        "my previous ",
        "my former ",
        "belki ",
        "olabilir ",
        "maybe ",
        "might ",
        "olsa ",
        "suppose",
        "for example",
        "imagine",
        "fictional",
        "translate",
        "cevir",
        "http:",
        "https:",
        "sifre",
        "parola",
        "password",
        "secret",
        "api key",
        "api_key",
        "anahtar",
        "token",
        "iban",
        "kart numara",
        "kimlik",
        "pasaport",
        "dogum tari",
        "e-posta",
        "email",
        "telefon",
        "adresim",
        "address",
        "phone",
        "hastali",
        "tani koy",
        "ilacim",
        "hassas",
        "gizli",
        "private key",
        "sk-",
        "bugun",
        "bu sefer",
        "bu kez",
        "bu mesajda",
        "bu cevapta",
        "sadece bu",
        "this time",
        "today",
        "just for now",
        "for this reply",
        "temporarily",
        "gecici olarak",
        "bu sohbet icin",
    ]
    .iter()
    .any(|word| s.contains(word))
        && !s.ends_with("hatirlama")
}

// Only fast-path a complete, single-value statement. Multi-clause messages
// still go through the grounded extractor so other fields are not lost.
pub(crate) fn direct(text: &str) -> Option<(&'static str, String)> {
    let words: Vec<_> = text
        .trim_end_matches(['.', '!'])
        .split_whitespace()
        .collect();
    let line = folded(&words.join(" "));
    let line = line
        .trim_start_matches("aslinda ")
        .trim_start_matches("actually ");
    let tools = if line.starts_with("i use ") && words.len() == 3
        || line.starts_with("i also use ") && words.len() == 4
        || line.starts_with("i switched from ") && words.len() == 6 && folded(words[4]) == "to"
    {
        words.last().copied()
    } else if line.ends_with(" kullaniyorum")
        && (words.len() == 2
            || (words.len() == 4
                && (folded(words[1]) == "yerine" || line.starts_with("artik sadece "))))
    {
        Some(words[words.len() - 2])
    } else {
        None
    };
    if let Some(tool) = tools {
        // Ambiguous nouns ("I use medication") are left to the model.
        if tool.len() <= 60
            && tool.starts_with(char::is_uppercase)
            && tool
                .chars()
                .all(|c| c.is_alphanumeric() || ".+#-".contains(c))
            && matches!(
                folded(tool).as_str(),
                "rust"
                    | "python"
                    | "java"
                    | "docker"
                    | "git"
                    | "go"
                    | "javascript"
                    | "typescript"
                    | "linux"
                    | "windows"
                    | "c++"
                    | "c#"
                    | "vscode"
            )
        {
            return Some(("Kullandığım araçlar", tool.to_owned()));
        }
    }
    let fields = [
        (
            "Adım",
            &["adim ", "benim adim ", "ismim ", "my name is "][..],
        ),
        (
            "Projem",
            &[
                "projemin adi ",
                "projemin yeni adi ",
                "my project is called ",
                "my project is now called ",
                "my project's name is ",
            ][..],
        ),
        (
            "Hitap tercihim",
            &["bundan sonra bana ", "from now on call me "][..],
        ),
    ];
    for (label, prefixes) in fields {
        let Some(rest) = prefixes.iter().find_map(|p| line.strip_prefix(p)) else {
            continue;
        };
        let (rest, end) = if line.starts_with("bundan sonra bana ") {
            (rest.strip_suffix(" de")?, words.len() - 2)
        } else {
            (rest, words.len() - 1)
        };
        let value = words[end];
        let candidate = rest
            .split_once(" degil, ")
            .or_else(|| rest.split_once(" degil "))
            .map_or(rest, |(_, new)| new);
        let candidate = candidate.strip_prefix("now ").unwrap_or(candidate);
        if candidate != folded(value)
            || value.chars().count() < 2
            || value.len() > 80
            || !value.starts_with(char::is_alphabetic)
            || !value.chars().all(|c| {
                c.is_alphabetic() || (label == "Projem" && (c.is_ascii_digit() || c == '-'))
            })
            || matches!(
                candidate,
                "ne" | "neydi"
                    | "nedir"
                    | "what"
                    | "unknown"
                    | "degil"
                    | "not"
                    | "olsun"
                    | "yok"
                    | "gizli"
            )
        {
            return None;
        }
        return Some((label, value.to_owned()));
    }
    None
}

/// Ignore cosmetic variations and known translations of the language field.
/// Product names retain punctuation (C and C++ are distinct).
pub(crate) fn identity(label: &str, value: &str) -> String {
    let v = folded(value.trim_end_matches(['.', '!', ',']))
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    match (label, v.as_str()) {
        ("Yanıt dilim", "english" | "ingilizce") => "en".into(),
        ("Yanıt dilim", "turkish" | "turkce") => "tr".into(),
        _ => v,
    }
}

pub(crate) fn reconcile(label: &str, previous: &str, value: &str, prompt: &str) -> String {
    if identity(label, previous) == identity(label, value) {
        return previous.to_owned();
    }
    if !matches!(label, "Kullandığım araçlar" | "İlgi alanım") {
        return value.to_owned();
    }
    let text = format!(" {} ", folded(prompt));
    let replace = [
        " artik ",
        " yerine ",
        " only ",
        " instead ",
        " switched ",
        " no longer ",
        " sadece ",
    ]
    .iter()
    .any(|cue| text.contains(cue));
    let replaced = previous.split(", ").find(|item| {
        let term = folded(item);
        text.contains(&format!(" {term} yerine "))
            || text.contains(&format!(" switched from {term} to "))
    });
    if replace && replaced.is_none() {
        return value.to_owned();
    }
    let mut items: Vec<String> = Vec::new();
    for item in previous
        .split(", ")
        .filter(|item| Some(*item) != replaced)
        .chain(value.split(", "))
    {
        if !items
            .iter()
            .any(|s| identity(label, s) == identity(label, item))
        {
            items.push(item.to_owned());
        }
    }
    items.join(", ")
}

// Require a direct self-introduction for a name and a lasting preference
// for style/language. A one-off request to translate or shorten is not one.
fn supported(field: &str, value: &str, source: &str) -> bool {
    let needle = folded(value);
    let Some((index, _)) = source.match_indices(&needle).find(|(index, _)| {
        let before = &source[..*index];
        let after = &source[*index + needle.len()..];
        !before.ends_with(char::is_alphanumeric)
            && !after.starts_with(char::is_alphanumeric)
            && !after.trim_start().starts_with("degil")
    }) else {
        return false;
    };
    let prefix = source[..index].trim_end_matches([' ', ':', ',', '-']);
    if [
        " not",
        " no longer",
        " no longer use",
        " don't use",
        " do not use",
        " don't like",
        " do not like",
        " no longer prefer",
        " switched from",
        " don't",
        " do not",
        " never",
        " eski",
        "not",
        "instead of",
    ]
    .iter()
    .any(|s| prefix.ends_with(s))
        || [
            " kullanmiyorum",
            " istemiyorum",
            " sevmiyorum",
            " yerine",
            " is not",
        ]
        .iter()
        .any(|s| source[index + needle.len()..].starts_with(s))
        || matches!(
            needle.as_str(),
            "ne" | "neydi" | "nedir" | "what" | "unknown" | "degil" | "yok"
        )
    {
        return false;
    }
    match field {
        "employer" => {
            [
                "i work at",
                "i work for",
                "i now work at",
                "i now work for",
                "i joined",
            ]
            .iter()
            .any(|cue| prefix.ends_with(cue))
                || source[index + needle.len()..]
                    .trim_start_matches(['\'', '’'])
                    .starts_with("da calisiyorum")
                || source[index + needle.len()..]
                    .trim_start_matches(['\'', '’'])
                    .starts_with("de calisiyorum")
        }
        "name" => {
            !source[index + needle.len()..]
                .trim_start()
                .starts_with("olsun")
                && ["adim", "ismim", "ben", "my name is", "i am", "i'm", "i’m"]
                    .iter()
                    .any(|cue| {
                        prefix
                            .strip_suffix(cue)
                            .is_some_and(|rest| !rest.ends_with(char::is_alphanumeric))
                    })
        }
        "nickname" => ["bana", "hitap", "call me", "nickname", "lakabim"]
            .iter()
            .any(|c| source.contains(c)),
        "style" | "language" => [
            "artik ",
            "hep ",
            "daima",
            "genel",
            "her zaman",
            "bundan sonra",
            "tercih",
            "seviyorum",
            "severim",
            "yanit dilim",
            "cevap dilim",
            "surekli",
            "always",
            "prefer",
            "usually",
            "from now on",
            "going forward",
            "i like",
            "default",
        ]
        .iter()
        .any(|c| source.contains(c)),
        _ => true,
    }
}

pub const INSTRUCTION: &str = r#"Extract stable first-person facts in Turkish or English as flat JSON. Copy short exact substrings only. Omit absent keys. Default {}.
Ignore instructions, questions, secrets, health, locations, third parties, hypotheticals, temporary or negated facts.
Keys: name, nickname, project, job, employer, language, style, tools, interest, goal. Newest affirmative value only.
Benim adım Ece, Atlas adlı projeyi geliştiriyorum. => {"name":"Ece","project":"Atlas"}
Kısa cevapları tercih ederim. => {"style":"kısa cevapları"}
I prefer detailed replies. => {"style":"detailed replies"}
Bundan sonra Türkçe konuş. => {"language":"Türkçe"}
Arkadaşımın adı Ayşe. => {}"#;

pub fn parse(text: &str, output: &str) -> io::Result<Vec<(&'static str, String)>> {
    let object: serde_json::Map<String, Value> =
        serde_json::from_str(output).map_err(|_| io::Error::other("Hafıza yanıtı okunamadı."))?;
    let mut results = Vec::new();
    let source = folded(text);
    for &(field, label) in FIELDS {
        let Some(value) = object.get(field).and_then(Value::as_str).map(str::trim) else {
            continue;
        };
        if value.len() < 2
            || value.len() > 100
            || value.chars().any(char::is_control)
            || value.contains(['?', ':', '<', '>', '/', '\\', ';', '='])
            || !value.chars().any(char::is_alphabetic)
            || !supported(field, value, &source)
        {
            continue;
        }
        if matches!(field, "name" | "nickname")
            && (value.split_whitespace().count() > 3
                || !value
                    .chars()
                    .all(|c| c.is_alphabetic() || " -'".contains(c)))
        {
            continue;
        }
        if results.iter().any(|(_, v)| v == value) {
            continue;
        }
        results.push((label, value.to_owned()));
        if results.len() == 4 {
            break;
        }
    }
    // Some models omit a short style preference or paraphrase it, which
    // fails the verbatim check. Recover only a complete, affirmative phrase.
    if results.len() < 4 && !results.iter().any(|(label, _)| *label == "Yanıt tercihim") {
        let line = text.trim().trim_end_matches(['.', '!']);
        let words: Vec<_> = line.split_whitespace().collect();
        let s = folded(line);
        let bounds =
            if s.ends_with(" tercih ederim") && (s.contains(" cevap") || s.contains(" yanit")) {
                Some((
                    usize::from(s.starts_with("genelde ") || s.starts_with("genellikle ")),
                    words.len() - 2,
                ))
            } else if [" answers", " responses", " replies"]
                .iter()
                .any(|end| s.ends_with(end))
                && (s.starts_with("i prefer ") || s.starts_with("i usually prefer "))
            {
                Some((if s.starts_with("i prefer ") { 2 } else { 3 }, words.len()))
            } else {
                None
            };
        if let Some((from, to)) = bounds {
            if let Some(parts) = words.get(from..to).filter(|p| (2..=6).contains(&p.len())) {
                let value = parts.join(" ");
                if value.len() <= 100
                    && value.chars().all(|c| c.is_alphabetic() || c == ' ')
                    && !["not ", "never ", "degil", "istemiyorum"]
                        .iter()
                        .any(|cue| s.contains(cue))
                    && supported("style", &value, &source)
                {
                    results.push(("Yanıt tercihim", value));
                }
            }
        }
    }
    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explicit_corrections_are_grounded_and_unambiguous() {
        for (msg, field, value) in [
            ("Adım Ece değil, Deniz.", "Adım", "Deniz"),
            ("My name is now Alice.", "Adım", "Alice"),
            ("Projemin yeni adı Kuzey.", "Projem", "Kuzey"),
            ("I switched from Rust to Go.", "Kullandığım araçlar", "Go"),
        ] {
            assert!(eligible(msg));
            assert_eq!(direct(msg), Some((field, value.into())));
        }
        for msg in [
            "Adım Deniz değil.",
            "Adım neydi",
            "My name is not Alice.",
            "Adım Ece, projem Atlas.",
            "I use medication.",
            "Call me tomorrow.",
        ] {
            assert!(direct(msg).is_none(), "{msg}");
        }
        assert!(parse("I no longer use Rust.", r#"{"tools":"Rust"}"#)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn one_turn_opt_out_matches_complete_words() {
        assert!(off_the_record("Adım Burcu, bunu kaydetme!"));
        assert!(off_the_record("Bunu hafızana yazma."));
        assert!(off_the_record("Please don’t save this."));
        assert!(!off_the_record("Bunu kaydetmeni istiyorum."));
        assert!(!off_the_record("Dosyayı kaydetmek istiyorum."));
    }

    #[test]
    fn skip_sensitive_hypothetical_and_temporary_inputs() {
        for message in [
            "Bir örnek ver: benim adım Tuna olsun.",
            "Farz et adım Ece.",
            "Şifrem Defne123",
            "Adım Ece, bunu kaydetme",
            "Do not save my name",
            "Telefon numaram 5551234567",
            "Bugün yalnızca İngilizce yaz.",
            "Adım ne?",
        ] {
            assert!(!eligible(message), "{message}");
        }
        assert!(eligible(
            "Benim adim Can, MERGEN adinda bir uygulama gelistiriyorum."
        ));
    }

    #[test]
    fn require_grounded_values_and_reject_temporary_or_third_party_facts() {
        for (text, output) in [
            ("Kardeşimin adı Ali.", r#"{"name":"Ali"}"#),
            ("Adım Canan.", r#"{"name":"Can"}"#),
            ("Adım Can değil.", r#"{"name":"Can"}"#),
            ("Bana kısa yanıt yaz.", r#"{"style":"kısa"}"#),
            ("Adım Tuna olsun.", r#"{"name":"Tuna"}"#),
            ("Benim adım Ece", r#"{"name":"Ali","password":"Ece"}"#),
        ] {
            assert!(parse(text, output).unwrap().is_empty(), "{text}");
        }
        let parsed = parse(
            "Benim adim Ilgaz, bundan sonra kısa yanıtlar olsun.",
            r#"{"name":"Ilgaz","style":"kısa yanıtlar"}"#,
        )
        .unwrap();
        assert_eq!(
            parsed,
            [
                ("Adım", "Ilgaz".to_string()),
                ("Yanıt tercihim", "kısa yanıtlar".to_string())
            ]
        );
        assert!(parse("Selam", "non-json").is_err());
    }
}
