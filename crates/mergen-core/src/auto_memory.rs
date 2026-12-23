//! Extract profile fields from a single user message. Never replay the
//! transcript, assistant responses or past memories into the extractor.
use crate::off_the_record;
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

pub(crate) const STUDY: &str = "Eğitimim";
pub(crate) const DATES: &str = "Önemli tarihlerim";
pub(crate) const FAVORITES: &str = "Sevdiklerim";
pub(crate) const PEOPLE: &str = "Yakınlarım";

/// Fields that collect values instead of replacing them.
pub(crate) fn is_list(label: &str) -> bool {
    matches!(
        label,
        "Kullandığım araçlar" | "İlgi alanım" | DATES | FAVORITES | PEOPLE
    )
}

/// The separate values of an entry. A project field can hold two names.
pub(crate) fn items(label: &str, value: &str) -> Vec<String> {
    if is_list(label) || label == "Projem" {
        value.split(", ").map(str::to_owned).collect()
    } else {
        vec![value.to_owned()]
    }
}

/// Lower-case words with Turkish letters folded. Apostrophes stay, so "Van'da"
/// remains one word.
pub fn keys(text: &str) -> Vec<String> {
    folded(text)
        .replace(['’', '‘'], "'")
        .split(|c: char| !c.is_alphanumeric() && !"'+#.-".contains(c))
        .map(|w| w.trim_matches(|c: char| "'.-".contains(c)))
        .filter(|w| !w.is_empty())
        .map(str::to_owned)
        .collect()
}

/// The value as whole words. "Go" is not in "Google", and "can" in "can you"
/// is not a name.
pub(crate) fn mentions(text: &str, value: &str) -> bool {
    let words = keys(text);
    let value = keys(value);
    !value.is_empty()
        && words.windows(value.len()).enumerate().any(|(i, part)| {
            let last = value.len() - 1;
            part[..last] == value[..last]
                && (part[last] == value[last]
                    || part[last].split('\'').next() == Some(value[last].as_str()))
                && !(value == ["can"]
                    && words.get(i + 1).is_some_and(|next| {
                        ["you", "we", "i", "they", "this", "it"].contains(&next.as_str())
                    }))
        })
}

fn cues(label: &str) -> &'static [&'static str] {
    match label {
        "Adım" => &[" adim ", " ismim ", " my name ", " i am ", " i'm ", " ben "],
        "Hitap tercihim" => &[" bana ", " hitap", " call me ", " nickname ", " lakabim "],
        "Projem" => &[" proje", " my project", " gelistiriyorum ", " working on "],
        "İşverenim" => &[
            " calisiyorum ",
            " calisirim ",
            " ise basladim ",
            " i work ",
            " i now work ",
            " i joined ",
            " i'm working at ",
        ],
        "Mesleğim" => &[
            " meslegim ",
            " calisiyorum ",
            " i am ",
            " i'm ",
            " my job ",
            " ben ",
        ],
        "Kullandığım araçlar" => &[
            " kullaniyorum ",
            " kullanirim ",
            " kullandigim ",
            " yaziyorum ",
            " i use ",
            " i also use ",
            " i now use ",
            " i only use ",
            " i'm using ",
            " i switched ",
        ],
        "İlgi alanım" => &[
            // "Suyla ilgili" is about a topic, not about the user.
            " ilgi alan",
            " ilgi duy",
            " ilgim",
            " ilgilen",
            " ilgiler",
            " seviyorum ",
            " severim ",
            " hobi",
            " interest",
            " i like ",
            " i love ",
            " i enjoy ",
        ],
        "Uzun vadeli hedefim" => &[" hedef", " istiyorum ", " amacim ", " my goal ", " i want "],
        "Yanıt dilim" | "Yanıt tercihim" => &[
            " tercih",
            " bundan sonra ",
            " her zaman ",
            " prefer ",
            " from now on ",
            " always ",
        ],
        STUDY => &[
            " okuyorum ",
            " ogrencisiyim ",
            " i study ",
            " student ",
            " studying ",
        ],
        DATES => &[
            " sinav",
            " vize",
            " final",
            " my ",
            " teslim",
            " mulakat",
            " deadline ",
        ],
        FAVORITES => &[" en sevdigim ", " favorite ", " favourite "],
        PEOPLE => &[" adi ", " name is ", " called "],
        _ => &[],
    }
}

fn clauses(text: &str) -> impl Iterator<Item = &str> {
    text.split_inclusive(['.', '!', '?', ';', '\n'])
}

fn about(label: &str, words: &[String]) -> bool {
    let cues = cues(label);
    if cues.is_empty() {
        // A field the user named, such as "Şehrim".
        return keys(label)
            .iter()
            .filter(|l| l.len() >= 3)
            .any(|l| words.contains(l));
    }
    let line = format!(" {} ", words.join(" "));
    cues.iter().any(|cue| line.contains(cue))
}

/// The user stated this very fact: the value as whole words, next to wording
/// that belongs to the field. "Where should we go" says nothing about Go.
pub(crate) fn states(label: &str, value: &str, text: &str) -> bool {
    let whole = keys(value).len() >= 4;
    clauses(text)
        .filter(|clause| !clause.ends_with('?'))
        .any(|clause| mentions(clause, value) && (whole || about(label, &keys(clause))))
}

/// A question about the field itself, like "Projemin adı neydi?".
pub(crate) fn asks_about(label: &str, text: &str) -> bool {
    clauses(text).any(|clause| {
        let words = keys(clause);
        words.len() <= 8
            && (clause.ends_with('?')
                || words.iter().any(|w| {
                    ["ne", "neydi", "nedir", "hangi", "what", "what's", "which"]
                        .contains(&w.as_str())
                }))
            && about(label, &words)
    })
}

/// Any profile field, with an unknown value. Used only for turns that an
/// older version hid without a reason.
pub(crate) fn states_any<'a>(mut labels: impl Iterator<Item = &'a str>, text: &str) -> bool {
    let line = format!(" {} ", keys(text).join(" ")).replace(" adim adim ", " ");
    [
        " adim ",
        " ismim ",
        " my name ",
        " hitap ",
        " call me ",
        " projem",
        " my project",
        " gelistiriyorum ",
        " working on ",
        " calisiyorum ",
        " i work ",
        " i joined ",
        " meslegim ",
        " my job ",
        " kullaniyorum ",
        " i use ",
        " i also use ",
        " i now use ",
        " i switched ",
        " ilgi alan",
        " my interest",
        " hedefim ",
        " my goal ",
        " tercih ederim ",
        " i prefer ",
    ]
    .iter()
    .any(|cue| line.contains(cue))
        || labels.any(|label| {
            cues(label).is_empty() && clauses(text).any(|clause| about(label, &keys(clause)))
        })
}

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
    // "Docker da kullanıyorum" and "Artık Docker da kullanıyorum"
    let also = words.len() >= 3
        && line.ends_with(" kullaniyorum")
        && matches!(
            folded(words[words.len() - 2]).as_str(),
            "da" | "de" | "ta" | "te"
        )
        && (words.len() == 3 || words.len() == 4 && line.starts_with("artik "));
    let tools = if also {
        Some(words[words.len() - 3])
    } else if line.starts_with("i use ") && words.len() == 3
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
        if label == "Adım" && not_a_name(candidate) {
            return None;
        }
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
    if !is_list(label) {
        return value.to_owned();
    }
    if matches!(label, DATES | FAVORITES | PEOPLE) {
        return collect(label, previous, value);
    }
    let words = folded(prompt)
        .replace('’', "'")
        .split(|c: char| c.is_whitespace() || ",.;!?".contains(c))
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let text = format!(" {words} ");
    let old: Vec<_> = previous.split(", ").collect();
    // Forget only what the user names. "Artık" alone means "now", not "only".
    let dropped = |item: &str| {
        let t = folded(item);
        [
            format!(" {t} yerine "),
            format!(" switched from {t} "),
            format!(" instead of {t} "),
            format!(" no longer use {t} "),
            format!(" don't use {t} "),
            format!(" do not use {t} "),
            format!(" stopped using {t} "),
            format!(" {t} kullanmiyorum "),
            format!(" {t} artik kullanmiyorum "),
        ]
        .iter()
        .any(|cue| text.contains(cue))
            || ["", "i", "u", "yi", "yu", "'i", "'u", "'yi", "'yu"]
                .iter()
                .any(|end| text.contains(&format!(" {t}{end} biraktim ")))
    };
    let exclusive = [" only ", " sadece ", " yalnizca "]
        .iter()
        .any(|cue| text.contains(cue));
    // "I use Go instead" does not say of what. Clear only with one candidate.
    let unnamed = old.len() == 1
        && [" onun yerine ", " bunun yerine ", " instead "]
            .iter()
            .any(|cue| text.contains(cue))
        && !text.contains(" instead of ");
    if exclusive || unnamed {
        return value.to_owned();
    }
    let mut items: Vec<String> = Vec::new();
    for item in old
        .into_iter()
        .filter(|item| !dropped(item))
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

/// What an entry is about: "fizik sınavım" in "fizik sınavım 12 Ocak'ta".
fn topic(label: &str, item: &str) -> String {
    let words = keys(item);
    let end = match label {
        DATES => words
            .iter()
            .position(|w| w.starts_with(|c: char| c.is_ascii_digit()) || month(w)),
        FAVORITES => Some(3.min(words.len())),
        // Only one of these per person. There can be several brothers.
        PEOPLE => {
            let one = [
                "annem", "babam", "esim", "karim", "kocam", "sevgilim", "nisanlim", "mother",
                "father", "wife", "husband",
            ];
            one.contains(&words[0].as_str()).then_some(1)
        }
        _ => None,
    };
    words[..end.unwrap_or(words.len())].join(" ")
}

/// Add to a list, replacing an older value about the same thing.
fn collect(label: &str, previous: &str, value: &str) -> String {
    let mut items: Vec<&str> = previous.split(", ").collect();
    for new in value.split(", ") {
        items.retain(|old| topic(label, old) != topic(label, new));
        items.push(new);
    }
    // The oldest dates are the first to become useless.
    while items.len() > 1 && items.iter().map(|i| i.len() + 2).sum::<usize>() > 400 {
        items.remove(0);
    }
    items.join(", ")
}

/// "Adım" also means "step": "adım adım", "adım at", "adım sayar".
pub(crate) fn not_a_name(folded: &str) -> bool {
    matches!(
        folded,
        "adim"
            | "at"
            | "attim"
            | "atma"
            | "atmak"
            | "atla"
            | "say"
            | "sayar"
            | "sayisi"
            | "sayaci"
            | "bir"
            | "iki"
            | "uc"
            | "ilk"
            | "son"
            | "sonraki"
            | "nedir"
            | "neydi"
            | "ne"
            | "ismim"
            | "burada"
            | "yaz"
            | "yazsin"
            | "anlat"
            | "degisti"
            | "degil"
            | "yanlis"
            | "step"
            | "here"
            | "wrong"
            | "changed"
    )
}

/// Wording that corrects a known name, so no question is needed.
pub(crate) fn corrects_name(text: &str) -> bool {
    let s = format!(" {} ", folded(text).replace(['.', ',', '!'], " "));
    [
        " degil ",
        " aslinda ",
        " actually ",
        " is now ",
        " yeni adim ",
        " degistirdim ",
        " degisti ",
        " changed my name ",
        " not ",
    ]
    .iter()
    .any(|cue| s.contains(cue))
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
            !not_a_name(&needle)
                && !source[index + needle.len()..]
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
        _ => stated(field, value, source),
    }
}

/// The extractor model copies words out of requests: "Oluşturduğun ... sil"
/// became a job and "metin dosyası" a tool. The sentence with the value has to
/// say that it is one.
fn stated(field: &str, value: &str, source: &str) -> bool {
    let (label, more): (&str, &[&str]) = match field {
        "project" => (
            "Projem",
            &[
                " yapiyorum ",
                " yaziyorum ",
                " kuruyorum ",
                " tasarliyorum ",
                " calisiyorum ",
                " building ",
                " developing ",
                " writing ",
                " making ",
            ],
        ),
        "job" => (
            "Mesleğim",
            &[" isim ", " calistim ", " i work ", " working as "],
        ),
        "tools" => (
            "Kullandığım araçlar",
            &[
                " kullanir",
                " calisiyorum ",
                " gelistiriyorum ",
                " kodluyorum ",
                " gectim ",
                " using ",
                " i work with ",
                " i code ",
                " i write ",
                " i develop ",
                " i program ",
                " my editor ",
            ],
        ),
        "interest" => (
            "İlgi alanım",
            &[
                " merak",
                " bayilirim ",
                " bayiliyorum ",
                " hoslan",
                " tutku",
                " into ",
                " fan of ",
                " enjoy ",
                " love ",
                " passion",
                " caliyorum ",
                " oynuyorum ",
                " yapiyorum ",
            ],
        ),
        "goal" => (
            "Uzun vadeli hedefim",
            &[
                " isterim ",
                " hayalim ",
                " planliyorum ",
                " goal ",
                " i'd like to ",
                " i plan to ",
                " i hope to ",
                " dream ",
                " aiming ",
            ],
        ),
        _ => return true,
    };
    let last = keys(value).pop().unwrap_or_default();
    clauses(source)
        .filter(|clause| !clause.ends_with('?') && mentions(clause, value))
        .any(|clause| {
            let words = keys(clause);
            let line = format!(" {} ", words.join(" "));
            about(label, &words)
                || more.iter().any(|cue| line.contains(cue))
                // "Öğretmenim." and "Yazılımcıyım." are whole statements.
                || field == "job"
                    && words.len() <= 5
                    && words.last() == Some(&last)
                    && ["im", "um"].iter().any(|end| last.ends_with(end))
        })
}

fn month(word: &str) -> bool {
    [
        "ocak",
        "subat",
        "mart",
        "nisan",
        "mayis",
        "haziran",
        "temmuz",
        "agustos",
        "eylul",
        "ekim",
        "kasim",
        "aralik",
        "january",
        "february",
        "march",
        "april",
        "may",
        "june",
        "july",
        "august",
        "september",
        "october",
        "november",
        "december",
    ]
    .contains(&word.split('\'').next().unwrap_or(word))
}

/// "12 Ocak", "January 12", "12.01" or "12.01.2027"
fn has_date(words: &[String]) -> bool {
    let day = |w: &str| {
        let digits: String = w.chars().take_while(char::is_ascii_digit).collect();
        let rest = &w[digits.len()..];
        matches!(digits.parse(), Ok(1..=31))
            && (rest.is_empty()
                || ["'", "st", "nd", "rd", "th"]
                    .iter()
                    .any(|r| rest.starts_with(r)))
    };
    words
        .windows(2)
        .any(|w| day(&w[0]) && month(&w[1]) || month(&w[0]) && day(&w[1]))
        || words.iter().any(|w| {
            let date = w.split('\'').next().unwrap_or(w);
            let parts: Vec<_> = date.split('.').map(str::parse::<u32>).collect();
            matches!(
                parts[..],
                [Ok(1..=31), Ok(1..=12)] | [Ok(1..=31), Ok(1..=12), Ok(2000..=2100)]
            )
        })
}

pub(crate) fn dated(text: &str) -> bool {
    has_date(&keys(text))
}

/// Things people have dates for, with the user as the owner.
const EVENTS: &[&str] = &[
    "sinavim",
    "vizem",
    "vizelerim",
    "finalim",
    "finallerim",
    "butum",
    "mulakatim",
    "sunumum",
    "savunmam",
    "teslimim",
    "mezuniyetim",
    "ucusum",
    "dugunum",
    "stajim",
    "toplantim",
];
const EVENTS_EN: &[&str] = &[
    "exam",
    "exams",
    "midterm",
    "midterms",
    "final",
    "finals",
    "interview",
    "deadline",
    "presentation",
    "defense",
    "defence",
    "graduation",
    "flight",
    "wedding",
    "internship",
];
const FIELDS_OF_STUDY: &[&str] = &[
    "muhendis",
    "universite",
    "bolum",
    "fakulte",
    "lisans",
    "doktora",
    "hukuk",
    "isletme",
    "iktisat",
    "matematik",
    "fizik",
    "kimya",
    "biyoloji",
    "psikoloji",
    "mimarlik",
    "ogretmenli",
    "tip",
    "sinif",
    "lise",
    "engineering",
    "science",
    "law",
    "medicine",
    "math",
    "physics",
    "chemistry",
    "biology",
    "psychology",
    "economics",
    "architecture",
    "business",
    "university",
];
/// "Annemin adı ..." with the ending removed later.
const RELATIONS: &[&str] = &[
    "annemin",
    "babamin",
    "kardesimin",
    "ablamin",
    "abimin",
    "agabeyimin",
    "esimin",
    "karimin",
    "kocamin",
    "oglumun",
    "kizimin",
    "sevgilimin",
    "nisanlimin",
    "arkadasimin",
    "kuzenimin",
    "hocamin",
    "danismanimin",
    "kedimin",
    "kopegimin",
];
const RELATIONS_EN: &[&str] = &[
    "mother",
    "father",
    "sister",
    "brother",
    "wife",
    "husband",
    "son",
    "daughter",
    "girlfriend",
    "boyfriend",
    "friend",
    "cousin",
    "cat",
    "dog",
    "advisor",
];

/// The statements of a message that may be learned from at all.
pub fn plain_facts(text: &str) -> Vec<(&'static str, String)> {
    if eligible(text) {
        statements(text)
    } else {
        Vec::new()
    }
}

/// Durable facts in plain, complete statements. The extractor model misses
/// these fields, and it is not needed for them. Values are the user's words.
pub(crate) fn statements(text: &str) -> Vec<(&'static str, String)> {
    let mut found: Vec<(&'static str, String)> = Vec::new();
    if folded(text).contains("degil mi") {
        return found;
    }
    // A full stop inside "12.01.2027" does not end a sentence.
    let mut parts = vec![String::new()];
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        // "3. sınıf" continues, "12 Ocak'ta. Sonra" does not.
        let ordinal = parts
            .last()
            .unwrap()
            .ends_with(|p: char| p.is_ascii_digit())
            && chars.clone().nth(1).is_some_and(char::is_lowercase);
        let end = "!?;\n,".contains(c)
            || c == '.' && !ordinal && chars.peek().is_none_or(|next| next.is_whitespace());
        if c == '?' {
            parts.last_mut().unwrap().push(c);
        }
        if end {
            parts.push(String::new());
        } else if c != '?' {
            parts.last_mut().unwrap().push(c);
        }
    }
    for part in parts.iter().filter(|p| !p.ends_with('?')) {
        let mut words: Vec<&str> = part.split_whitespace().collect();
        let fold = |words: &[&str]| -> Vec<String> {
            words.iter().map(|w| folded(w).replace('’', "'")).collect()
        };
        while words.first().is_some_and(|w| {
            [
                "ve", "ayrica", "benim", "bu", "arada", "ama", "ben", "and", "also", "but", "so",
            ]
            .contains(&folded(w).as_str())
        }) {
            words.remove(0);
        }
        let low = fold(&words);
        if !(3..=12).contains(&words.len())
            || low.iter().any(|w| {
                [
                    "sanirim", "galiba", "belki", "keske", "herhalde", "gibi", "dedi", "diyor",
                    "soyledi", "mi", "mu", "degil", "yok", "eski", "ne", "hangi", "kim", "nasil",
                    "neden", "said", "says", "think", "maybe", "probably", "not", "no", "was",
                    "were", "if", "what", "who", "wish", "would",
                ]
                .contains(&w.as_str())
            })
        {
            continue;
        }
        let is = |i: usize, list: &[&str]| low.get(i).is_some_and(|w| list.contains(&w.as_str()));
        let from = |i: usize| words[i..].join(" ");
        let last = low.len() - 1;
        let handing_in = low.iter().any(|w| w.starts_with("teslim"))
            && low.iter().any(|w| {
                [
                    "projem", "projemin", "odevim", "odevimin", "tezim", "tezimin",
                ]
                .contains(&w.as_str())
            });
        let fact = if low[..last.min(4)]
            .iter()
            .any(|w| EVENTS.contains(&w.as_str()))
            || handing_in
            || low[0] == "my"
                && low[1..]
                    .iter()
                    .take(4)
                    .any(|w| EVENTS_EN.contains(&w.as_str()))
        {
            // "Sınavım 12 Ocak'taydı" is already over.
            let past = low[last].ends_with("ydi") || low[last].ends_with("ydu");
            (has_date(&keys(part)) && !past).then(|| (DATES, from(usize::from(low[0] == "my"))))
        } else if low[last] == "okuyorum" || low[last] == "ogrencisiyim" {
            let field = |w: &String| FIELDS_OF_STUDY.iter().any(|f| w.starts_with(f));
            let reading = low.iter().any(|w| {
                [
                    "kitab", "kitap", "roman", "makale", "haber", "yazi", "hakkinda",
                ]
                .iter()
                .any(|r| w.starts_with(r))
            });
            (!reading && low[..last].iter().any(field)).then(|| (STUDY, words[..last].join(" ")))
        } else if is(0, &["i"]) && is(1, &["study"])
            || is(0, &["i'm"]) && is(1, &["studying"])
            || is(0, &["i"]) && is(1, &["am"]) && is(2, &["studying"])
        {
            let start = if is(1, &["am"]) { 3 } else { 2 };
            low.get(start)
                .is_some_and(|w| {
                    FIELDS_OF_STUDY.iter().any(|f| w.starts_with(f))
                        || low.len() > start + 1
                            && FIELDS_OF_STUDY
                                .iter()
                                .any(|f| low[start + 1].starts_with(f))
                })
                .then(|| (STUDY, from(start)))
        } else if is(0, &["hedefim"])
            || is(0, &["uzun"]) && is(1, &["vadeli"]) && is(2, &["hedefim"])
            || is(0, &["en"]) && is(1, &["buyuk"]) && is(2, &["hedefim"])
        {
            let start = if low[0] == "hedefim" { 1 } else { 3 };
            (words.len() > start).then(|| ("Uzun vadeli hedefim", from(start)))
        } else if low[last] == "istiyorum" && is(last - 1, &["olmak"]) {
            let vague = [
                "emin", "yardimci", "yalniz", "tek", "rahat", "hazir", "haberdar", "uye", "sahibi",
                "burada", "orada", "seninle", "onunla", "mutlu", "net", "acik", "adil", "kisa",
            ];
            (last >= 2 && !vague.contains(&low[last - 2].as_str()) && last <= 7)
                .then(|| ("Uzun vadeli hedefim", words[..last].join(" ")))
        } else if low.join(" ").starts_with("my goal is ") {
            Some((
                "Uzun vadeli hedefim",
                from(if is(3, &["to"]) { 4 } else { 3 }),
            ))
        } else if low.join(" ").starts_with("i want to become ") {
            Some(("Uzun vadeli hedefim", from(3)))
        } else if is(0, &["en"]) && is(1, &["sevdigim"]) && words.len() >= 4 {
            Some((FAVORITES, from(0)))
        } else if is(0, &["my"])
            && is(1, &["favorite", "favourite"])
            && low.iter().any(|w| w == "is")
        {
            Some((FAVORITES, from(1)))
        } else {
            person(&words, &low)
        };
        if let Some((label, value)) = fact {
            let clean = !value.contains(['?', ':', '<', '>', '/', '\\', '=']);
            if clean && (2..=120).contains(&value.len()) && !found.iter().any(|(l, _)| *l == label)
            {
                found.push((label, value));
            }
        }
    }
    found
}

fn person(words: &[&str], low: &[String]) -> Option<(&'static str, String)> {
    let name = |parts: &[&str]| {
        ((1..=2).contains(&parts.len())
            && parts.iter().all(|p| {
                p.chars().count() >= 2
                    && !["Prof", "Dr", "Doç", "Mr", "Mrs", "Ms"].contains(p)
                    && p.starts_with(char::is_uppercase)
                    && p.chars().all(|c| c.is_alphabetic() || c == '-')
            }))
        .then(|| parts.join(" "))
    };
    if let Some(i) = low[..low.len().min(3)]
        .iter()
        .position(|w| RELATIONS.contains(&w.as_str()))
    {
        if low.get(i + 1).is_some_and(|w| w == "adi" || w == "ismi") {
            let name = name(&words[i + 2..])?;
            let mut relation = words[i].to_owned();
            // "kardeşimin" without its two-letter ending
            relation.pop();
            relation.pop();
            let relation = [&words[..i], &[relation.as_str()]].concat().join(" ");
            return Some((PEOPLE, format!("{relation} {name}")));
        }
        return None;
    }
    let relation = low.get(1)?.trim_end_matches("'s");
    if low[0] != "my" || !RELATIONS_EN.contains(&relation) {
        return None;
    }
    let rest = low[2..].join(" ");
    let skip = if low[1].ends_with("'s") && rest.starts_with("name is ")
        || !low[1].ends_with("'s") && rest.starts_with("is called ")
    {
        4
    } else {
        return None;
    };
    Some((PEOPLE, format!("{relation} {}", name(&words[skip..])?)))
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
        // Requests of 24 December that ended up in the profile.
        for (text, output) in [
            ("Oluşturduğun kıma söyle sil.", r#"{"job":"Oluşturduğun"}"#),
            (
                "Masaüstünde bir metin dosyası oluştur, adı notlar olsun",
                r#"{"tools":"metin dosyası"}"#,
            ),
            (
                "Şunu tek dosya şekle getir",
                r#"{"interest":"tek dosya şekle"}"#,
            ),
            ("Suyla ilgili bilgi ver", r#"{"interest":"Suyla"}"#),
            (
                "Docker kullanıyor musun? Rapor hazırla.",
                r#"{"tools":"Docker"}"#,
            ),
        ] {
            assert!(parse(text, output).unwrap().is_empty(), "{text}");
        }
        for (text, output) in [
            ("Öğretmenim.", r#"{"job":"Öğretmenim"}"#),
            ("Hemşire olarak çalışıyorum.", r#"{"job":"Hemşire"}"#),
            (
                "I'm really into chess and photography.",
                r#"{"interest":"chess"}"#,
            ),
            (
                "Genelde Python ve Docker kullanıyorum.",
                r#"{"tools":"Python"}"#,
            ),
            (
                "Benim adim Can, MERGEN adinda bir uygulama gelistiriyorum.",
                r#"{"project":"MERGEN"}"#,
            ),
            (
                "Arkadaşım Berk Go öğreniyor, ben ise projelerimde Rust kullanıyorum.",
                r#"{"tools":"Rust"}"#,
            ),
            (
                "Satranç oynamayı çok seviyorum",
                r#"{"interest":"Satranç oynamayı"}"#,
            ),
        ] {
            assert_eq!(parse(text, output).unwrap().len(), 1, "{text}");
        }
    }

    #[test]
    fn plain_durable_facts_are_taken_word_for_word() {
        const GOAL: &str = "Uzun vadeli hedefim";
        for (text, label, value) in [
            ("Sınavım 12 Ocak'ta.", DATES, "Sınavım 12 Ocak'ta"),
            ("fizik sinavim 3 nisanda", DATES, ""),
            (
                "Fizik sinavim 3 Nisan'da, cok heyecanliyim",
                DATES,
                "Fizik sinavim 3 Nisan'da",
            ),
            (
                "My chemistry exam is on March 4.",
                DATES,
                "chemistry exam is on March 4",
            ),
            (
                "Vizelerim 14.04 tarihinde başlıyor",
                DATES,
                "Vizelerim 14.04 tarihinde başlıyor",
            ),
            (
                "Ben makine mühendisliği okuyorum, bana kaynak öner.",
                STUDY,
                "makine mühendisliği",
            ),
            (
                "Bilgisayar mühendisliği 3. sınıf öğrencisiyim",
                STUDY,
                "Bilgisayar mühendisliği 3. sınıf",
            ),
            (
                "Projemin teslimi 5 Mayıs",
                DATES,
                "Projemin teslimi 5 Mayıs",
            ),
            ("I study computer science.", STUDY, "computer science"),
            (
                "Hedefim kendi atölyemi açmak.",
                GOAL,
                "kendi atölyemi açmak",
            ),
            ("Veri bilimci olmak istiyorum", GOAL, "Veri bilimci olmak"),
            ("My goal is to run a marathon.", GOAL, "run a marathon"),
            ("I want to become a pilot", GOAL, "become a pilot"),
            ("En sevdiğim renk mavi.", FAVORITES, "En sevdiğim renk mavi"),
            (
                "My favorite color is blue",
                FAVORITES,
                "favorite color is blue",
            ),
            ("Kardeşimin adı Ali.", PEOPLE, "Kardeşim Ali"),
            ("My sister's name is Ece.", PEOPLE, "sister Ece"),
        ] {
            let expected: &[_] = if value.is_empty() {
                &[]
            } else {
                &[(label, value.to_owned())]
            };
            assert!(eligible(text), "{text}");
            assert_eq!(statements(text), expected, "{text}");
        }
    }

    #[test]
    fn questions_guesses_and_noise_are_not_facts() {
        for text in [
            "Sınavım 12 Ocak'ta mı?",
            "Sınavım 12 Ocak'ta, değil mi?",
            "Sanırım sınavım 12 Ocak'ta",
            "Arkadaşım sınavım 12 Ocak'ta dedi",
            "Sınavım 12 Ocak'taydı",
            "Sınavım çok kötü geçti",
            "Kitap okuyorum şu an",
            "Fizik kitabı okuyorum evde",
            "Emin olmak istiyorum bundan",
            "Bundan emin olmak istiyorum",
            "Yardımcı olmak istiyorum",
            "En sevdiğim renk ne",
            "Kardeşimin adı neydi",
            "Hocamın adı Prof. Kaya",
            "Arkadaşımın adı bile yok",
            "My sister's name is a secret I think",
            "What is my favorite color",
            "I study at night",
            "Üç mavi dönmüş hep ters kalem",
            "Bardak camın yanında duruyormuş",
            "Bir iki üç",
        ] {
            assert!(
                statements(text).is_empty(),
                "{text}: {:?}",
                statements(text)
            );
        }
        assert!(!eligible("“Sınavım 12 Ocak'ta” cümlesini düzelt"));
        assert!(!eligible("Farz et sınavım 12 Ocak'ta"));
    }

    #[test]
    fn collected_facts_replace_only_the_same_subject() {
        for (label, old, new, expected) in [
            (
                DATES,
                "fizik sınavım 12 Ocak'ta, vizelerim 3 Nisan'da",
                "Fizik sınavım 15 Ocak'ta",
                "vizelerim 3 Nisan'da, Fizik sınavım 15 Ocak'ta",
            ),
            (
                PEOPLE,
                "kardeşim Ali",
                "kardeşim Ece",
                "kardeşim Ali, kardeşim Ece",
            ),
            (PEOPLE, "eşim Ali", "eşim Can", "eşim Can"),
            (
                FAVORITES,
                "en sevdiğim renk mavi",
                "en sevdiğim renk yeşil",
                "en sevdiğim renk yeşil",
            ),
        ] {
            assert_eq!(reconcile(label, old, new, ""), expected);
        }
        let mut dates = "olay0 1 Ocak'ta".to_owned();
        for i in 1..40 {
            dates = reconcile(DATES, &dates, &format!("olay{i} 1 Ocak'ta"), "");
        }
        assert!(dates.len() < 420 && dates.contains("olay39") && !dates.contains("olay0 "));
    }

    #[test]
    fn new_tools_are_added_unless_the_user_names_what_goes() {
        let tools = "Rust, Python";
        for (prompt, value, expected) in [
            (
                "Artık Docker da kullanıyorum.",
                "Docker",
                "Rust, Python, Docker",
            ),
            (
                "Artık Docker kullanıyorum.",
                "Docker",
                "Rust, Python, Docker",
            ),
            ("Docker da kullanıyorum", "Docker", "Rust, Python, Docker"),
            (
                "I now use Docker as well.",
                "Docker",
                "Rust, Python, Docker",
            ),
            ("Rust yerine Go kullanıyorum.", "Go", "Python, Go"),
            ("I switched from Rust to Go.", "Go", "Python, Go"),
            ("I use Go instead of Python.", "Go", "Rust, Go"),
            ("Python'ı bıraktım, Go kullanıyorum.", "Go", "Rust, Go"),
            ("I no longer use Rust, I use Go.", "Go", "Python, Go"),
            ("Artık sadece Go kullanıyorum.", "Go", "Go"),
            ("I only use Go.", "Go", "Go"),
        ] {
            assert_eq!(
                reconcile("Kullandığım araçlar", tools, value, prompt),
                expected,
                "{prompt}"
            );
        }
        assert_eq!(
            reconcile("Kullandığım araçlar", "Rust", "Go", "I use Go instead."),
            "Go"
        );
        assert_eq!(
            direct("Artık Docker da kullanıyorum."),
            Some(("Kullandığım araçlar", "Docker".into()))
        );
        assert!(direct("Adım adım.").is_none());
        assert!(parse("Adım adım anlat, sonra özetle", r#"{"name":"adım"}"#)
            .unwrap()
            .is_empty());
    }
}
