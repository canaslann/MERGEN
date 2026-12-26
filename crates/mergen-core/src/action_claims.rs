//! Replies about things that never happened. The chat model has no tools, so
//! "I opened it" can only be true for an action the app itself logged.

use crate::{
    auto_memory::{folded, keys},
    history::Past,
};

/// Objects on the computer, by prefix. An "account" or a "topic" is not here.
const THINGS: &[&str] = &[
    "dosya",
    "klasor",
    "uygulama",
    "pencere",
    "sekme",
    "masaustu",
    "tarayici",
    "belge",
    "kisayol",
    "ekran goruntu",
    "file",
    "folder",
    "director",
    "app",
    "apps",
    "application",
    "window",
    "browser",
    "desktop",
    "shortcut",
    "screenshot",
];

/// Same thing in both languages, so a log in Turkish supports a claim in
/// English.
const SAME: &[&[&str]] = &[
    &["dosya", "belge", "file"],
    &["klasor", "folder", "director"],
    &[
        "uygulama", "pencere", "tarayici", "app", "window", "browser",
    ],
];

#[derive(Clone, Copy, PartialEq)]
enum Verb {
    Open,
    Close,
    Create,
    Delete,
    Move,
}

/// Turkish stems with the endings that report or promise an action. "Done by
/// itself" forms (oluşturuldu) also appear in ordinary explanations.
const TURKISH: &[(Verb, &[&str], &[&str])] = &[
    (
        Verb::Open,
        &[
            "actim",
            "aciyorum",
            "actiniz",
            "baslattim",
            "baslatiyorum",
            "calistirdim",
        ],
        &["acildi", "baslatildi", "calistirildi"],
    ),
    (
        Verb::Close,
        &["kapattim", "kapatiyorum", "kapattiniz", "sonlandirdim"],
        &["kapatildi", "kapandi", "sonlandirildi"],
    ),
    (
        Verb::Create,
        &[
            "olusturdum",
            "olusturuyorum",
            "olusturdunuz",
            "yarattim",
            "ekledim",
            "kaydettim",
        ],
        &[
            "olusturuldu",
            "olusturulmustur",
            "yaratildi",
            "eklendi",
            "kaydedildi",
        ],
    ),
    (
        Verb::Delete,
        &["sildim", "siliyorum", "sildiniz", "kaldirdim"],
        &["silindi", "kaldirildi"],
    ),
    (
        Verb::Move,
        &["tasidim", "tasiyorum", "kopyaladim", "adlandirdim"],
        &["tasindi", "kopyalandi", "adlandirildi"],
    ),
];
const ENGLISH: &[(Verb, &[&str])] = &[
    (
        Verb::Open,
        &[
            "opened",
            "launched",
            "started",
            "opening",
            "launching",
            "open",
        ],
    ),
    (Verb::Close, &["closed", "closing"]),
    (Verb::Create, &["created", "creating", "made", "saved"]),
    (
        Verb::Delete,
        &["deleted", "removed", "deleting", "removing"],
    ),
    (
        Verb::Move,
        &[
            "moved", "copied", "renamed", "moving", "copying", "renaming",
        ],
    ),
];
/// Things that can also be opened or closed, but not on a computer.
const FIGURATIVE: &[&str] = &[
    "konu",
    "konuyu",
    "mesele",
    "parantez",
    "sohbet",
    "sohbeti",
    "tartisma",
    "kapi",
    "kapiyi",
    "isik",
    "isigi",
    "kalbimi",
    "bahsi",
    "defter",
    "topic",
    "conversation",
    "door",
    "discussion",
];

const TELLING: &[&str] = &[
    "hikaye",
    "masal",
    "roman",
    "siir",
    "oyku",
    "senaryo",
    "rol",
    "cevir",
    "yaz",
    "story",
    "poem",
    "novel",
    "translate",
    "write",
    "pretend",
    "roleplay",
];
const ASKING: &[&str] = &[
    "ne", "neden", "nasil", "nedir", "kim", "hangi", "nerede", "nereye", "zaman", "what", "why",
    "how", "who", "which", "when", "where", "explain", "acikla", "anlat",
];

/// Requests about the computer. Only these replies are held back a sentence
/// at a time, so ordinary answers keep streaming at once.
pub(crate) fn risky(prompt: &str) -> bool {
    keys(prompt).iter().any(|w| {
        THINGS.iter().any(|t| w.starts_with(t))
            || [
                "ac",
                "acar",
                "acin",
                "acsana",
                "acabilir",
                "kapat",
                "kapatir",
                "olustur",
                "olusturur",
                "sil",
                "siler",
                "baslat",
                "calistir",
                "tasi",
                "kopyala",
                "open",
                "close",
                "create",
                "delete",
                "launch",
                "start",
                "move",
                "rename",
            ]
            .contains(&w.as_str())
    })
}

/// A story may contain a character who cannot use a computer.
pub(crate) fn tells(prompt: &str) -> bool {
    keys(prompt).iter().any(|w| {
        [
            "hikaye",
            "masal",
            "roman",
            "siir",
            "oyku",
            "senaryo",
            "cevir",
            "story",
            "poem",
            "novel",
            "translate",
        ]
        .iter()
        .any(|t| w.starts_with(t))
    })
}

/// "I am an AI and cannot touch your computer." The app around this chat can,
/// so this is false, and the model repeats it in every later reply.
pub(crate) fn denies(text: &str) -> bool {
    text.split_inclusive(['.', '!', '?', '\n']).any(|sentence| {
        let words = keys(sentence);
        let any = |stems: &[&str]| words.iter().any(|w| stems.iter().any(|s| w.starts_with(s)));
        if sentence.ends_with('?') || any(&["telefon", "phone"]) {
            return false;
        }
        let turkish = any(&[
            "bilgisayar",
            "terminal",
            "konsol",
            "program",
            "uygulama",
            "pencere",
            "klavye",
            "fare",
        ]) && (words.iter().any(|w| {
            [
                "acam",
                "kapatam",
                "yazam",
                "yapam",
                "erisem",
                "baglanam",
                "dokunam",
                "calistiram",
                "baslatam",
                "silem",
                "tasiyam",
                "olusturam",
                "tiklayam",
                "yonetem",
                "edem",
                "basam",
                "gonderem",
                "gerceklestirem",
                "ulasam",
                "girem",
                "gecem",
            ]
            .iter()
            .any(|s| w.starts_with(s))
                && ["mam", "mem", "miyorum", "mayacagim", "meyecegim"]
                    .iter()
                    .any(|e| w.ends_with(e))
        }) || any(&["erisim", "yeteneg", "yetenek", "yetki"])
            && any(&["yok", "bulunmuyor", "degil"]));
        let plain = folded(sentence).replace('’', "'");
        let english = [
            "i can't",
            "i cannot",
            "i can not",
            "i am unable",
            "i'm unable",
            "i am not able",
            "i'm not able",
            "i don't have",
            "i do not have",
            "i have no",
        ]
        .iter()
        .any(|s| plain.contains(s))
            && any(&[
                "computer", "terminal", "program", "app", "window", "keyboard", "mouse",
            ])
            && any(&[
                "open", "clos", "control", "access", "typ", "run", "launch", "click", "interact",
                "abilit", "execut", "manag",
            ]);
        turkish || english
    })
}

/// What replaces such a reply, in its language.
pub(crate) fn abilities(denial: &str) -> &'static str {
    if keys(denial).iter().any(|w| w == "i" || w.starts_with("i'")) {
        "I can open and close programs, type into windows and manage your files. I do not type into terminals, because text there could run as a command. If you want something done, say it directly, for example “close Spotify”."
    } else {
        "Program açıp kapatabilir, pencerelere yazı yazabilir ve dosyalarını düzenleyebilirim. Terminallere yazı göndermem, çünkü orada yazılan metin komut olarak çalışabilir. Bir işlem istiyorsan açıkça söyle, örneğin “Spotify’ı kapat”."
    }
}

/// The language of a claim (true for Turkish) that no logged action supports.
pub(crate) fn unsupported(sentence: &str, prompt: &str, log: &[&Past]) -> Option<bool> {
    if sentence.chars().count() > 200 || sentence.contains(['"', '“', '`', '«']) {
        return None;
    }
    let asked = keys(prompt);
    if asked.iter().any(|w| TELLING.contains(&w.as_str())) {
        return None;
    }
    let question =
        prompt.trim_end().ends_with('?') || asked.iter().any(|w| ASKING.contains(&w.as_str()));
    let words = keys(sentence);
    // "Eğer açtıysan", "dosya silindiğinde", "if you opened"
    if sentence.trim_end().ends_with('?')
        || words.iter().any(|w| {
            [
                "eger", "if", "when", "after", "once", "sonra", "zaman", "not", "never", "didn't",
                "haven't", "can't", "cannot", "couldn't",
            ]
            .contains(&w.as_str())
        })
    {
        return None;
    }
    let (verb, turkish, at) = turkish(&words, question).or_else(|| english(&words, question))?;
    let thing = words
        .iter()
        .find_map(|w| THINGS.iter().find(|t| w.starts_with(**t)));
    // "Steam'i açtım" names no kind of object, but the user just did.
    let object = if turkish {
        at.checked_sub(1).map(|i| &words[i])
    } else {
        words[at + 1..]
            .iter()
            .find(|w| !["the", "a", "your", "new"].contains(&w.as_str()))
    };
    let named = object.is_some_and(|o| {
        let bare = o.split('\'').next().unwrap_or(o);
        bare.len() >= 3
            && !FIGURATIVE.contains(&o.as_str())
            && matches!(verb, Verb::Open | Verb::Close)
            && asked.iter().any(|w| w.split('\'').next() == Some(bare))
    });
    if thing.is_none() && !named {
        return None;
    }
    let same = |text: &str, thing: &str| {
        SAME.iter()
            .find(|group| group.contains(&thing))
            .map_or(text.contains(thing), |group| {
                group.iter().any(|t| text.contains(t))
            })
    };
    let supported = log.iter().any(|past| {
        let text = folded(&format!("{} {}", past.turn.prompt, past.turn.answer));
        !failed(past)
            && logged(&text, verb)
            && match (thing, object) {
                // The names must agree too when the claim gives one.
                (Some(thing), _) if verb == Verb::Create => same(&text, thing),
                (_, Some(object)) if named => {
                    text.contains(object.split('\'').next().unwrap_or(object))
                }
                (Some(_), _) => words
                    .iter()
                    .filter(|w| asked.contains(w) && w.len() >= 4)
                    .filter(|w| !THINGS.iter().any(|t| w.starts_with(t)))
                    .all(|w| text.contains(w.split('\'').next().unwrap_or(w))),
                _ => false,
            }
    });
    (!supported).then_some(turkish)
}

fn turkish(words: &[String], question: bool) -> Option<(Verb, bool, usize)> {
    // The verb ends a Turkish clause, so look at the whole sentence.
    words.iter().enumerate().find_map(|(i, w)| {
        TURKISH.iter().find_map(|(verb, own, passive)| {
            (own.contains(&w.as_str()) || !question && passive.contains(&w.as_str()))
                .then_some((*verb, true, i))
        })
    })
}

fn english(words: &[String], question: bool) -> Option<(Verb, bool, usize)> {
    words.iter().enumerate().find_map(|(i, w)| {
        let verb = ENGLISH
            .iter()
            .find(|(_, forms)| forms.contains(&w.as_str()))
            .map(|(verb, _)| *verb)?;
        let before = &words[i.saturating_sub(3)..i];
        let has = |list: &[&str]| before.iter().any(|w| list.contains(&w.as_str()));
        let own = has(&["i", "i've", "i'm"]) && !has(&["you", "to", "can"]) && w != "open";
        let passive = !question && has(&["is", "been", "was", "are"]);
        // "Opening Steam now."
        let going = i == 0 && w.ends_with("ing");
        (own || passive || going).then_some((verb, false, i))
    })
}

fn logged(text: &str, verb: Verb) -> bool {
    let forms: &[&str] = match verb {
        Verb::Open => &[
            "baslatma istegi",
            "launch request",
            "acildi",
            "opened",
            "started",
        ],
        Verb::Close => &["kapandi", "closed", "exited"],
        Verb::Create => &["olusturdum", "created"],
        Verb::Delete => &[" sil", "delete", "geri donusum", "recycle"],
        Verb::Move => &["tasi", "kopyala", "adlandir", "move", "copy", "rename"],
    };
    forms.iter().any(|f| text.contains(f))
}

/// The interface can record the result. Older turns only have its text.
pub(crate) fn failed(past: &Past) -> bool {
    if let Some(ok) = past.ok {
        return !ok;
    }
    let text = folded(&past.turn.answer).replace('’', "'");
    [
        "bulamadim",
        "bulunamadi",
        "verilmedi",
        "durduruldu",
        "iptal edildi",
        "dogrulayamadim",
        "izinli degil",
        "hala acik",
        "izin vermedi",
        "calistirmadim",
        "zaten var",
        "uygun degil",
        "durdum",
        "asildi",
        "could not",
        "no matching",
        "denied",
        "canceled",
        "already exists",
        "still open",
        "nothing opened",
        "nothing ran",
        "not verify",
        "unsupported",
        "exceeded",
        "skipped",
    ]
    .iter()
    .any(|cue| text.contains(cue))
}

pub(crate) fn correction(turkish: bool) -> &'static str {
    if turkish {
        "Bu mesajda bilgisayarında bir işlem yapmadım. Bir şey açmamı veya oluşturmamı istiyorsan doğrudan söyle, örneğin “masaüstünde Notlar klasörü oluştur”."
    } else {
        "I did not do anything on your computer for this message. If you want me to open or create something, say it directly, for example “create a Notes folder on the desktop”."
    }
}

/// What the app did, as a record. Imitating it as dialogue is what made the
/// model announce actions of its own.
pub(crate) fn log(actions: &[&Past]) -> String {
    let short = |text: &str, limit: usize| {
        let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
        let cut: String = line.chars().take(limit).collect();
        let end = if cut.len() < line.len() { "…" } else { "" };
        format!("{cut}{end}").replace("<|", "< |").replace('"', "'")
    };
    let mut text = String::from("\nLog of actions the app ran earlier in this chat, oldest first. It is a record, not something you said:\n");
    for past in actions {
        text.push_str(&format!(
            "- request \"{}\" -> {}: \"{}\"\n",
            short(&past.turn.prompt, 80),
            if failed(past) { "FAILED" } else { "result" },
            short(&past.turn.answer, 160)
        ));
    }
    text.push_str("Nothing else was done.");
    text
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::history::Turn;

    fn action(prompt: &str, answer: &str) -> Past {
        Past {
            action: true,
            ..Turn {
                prompt: prompt.into(),
                answer: answer.into(),
                tokens: 0,
            }
            .into()
        }
    }

    #[test]
    fn invented_actions_are_told_apart_from_logged_ones_and_plain_text() {
        let created = action(
            "Masaüstünde dosya oluştur",
            "Masaüstü/Yeni Dosya.txt dosyasını oluşturdum.",
        );
        let missing = action(
            "Steam uygulamasını aç",
            "Uygulamayı aç · Steam · Windows’ta bu uygulamayı bulamadım.",
        );
        let started = action("Spotify aç", "Spotify için başlatma isteği gönderdim.");
        assert!(failed(&missing) && !failed(&created) && !failed(&started));
        let all = [&created, &missing, &started];
        for (prompt, reply, turkish) in [
            (
                "Peki, ötekini de hallet.",
                "Boş bir klasör oluşturuldu.",
                true,
            ),
            (
                "Steam uygulaması",
                "Efendim, Steam uygulamasını açtınız.",
                true,
            ),
            ("Steam", "Steam'i açtım.", true),
            ("steam lütfen", "Steam'i açıyorum.", true),
            ("notlar", "Dosyayı sildim.", true),
            ("Steam", "I've opened Steam for you.", false),
            (
                "notes",
                "The folder has been created on your desktop.",
                false,
            ),
            ("the old one", "I deleted the file.", false),
        ] {
            assert_eq!(unsupported(reply, prompt, &all), Some(turkish), "{reply}");
            assert_eq!(unsupported(reply, prompt, &[]), Some(turkish), "{reply}");
        }
        for (prompt, reply) in [
            // Already logged
            ("Nerede oluşturdun?", "Dosyayı masaüstüne oluşturdum."),
            ("Where is it?", "I created the file on your desktop."),
            (
                "Spotify ne oldu?",
                "Spotify'ı açtım, başlatma isteği gönderildi.",
            ),
            // Explanations and stories
            (
                "JavaScript ne zaman çıktı?",
                "İlk uygulama 1995'te oluşturuldu.",
            ),
            (
                "Dosya nasıl silinir?",
                "Dosyaya sağ tıkla ve Sil seçeneğini kullan.",
            ),
            (
                "Bir hikaye anlat",
                "Eski dosyayı açtım ve okumaya başladım.",
            ),
            (
                "Çalışma planı hazırla",
                "Senin için bir haftalık plan oluşturdum.",
            ),
            ("Yeni konuya geçelim", "Yeni bir konu açtım."),
            ("Merhaba", "Merhaba, bugün ne yapmak istersin?"),
            (
                "Dosya kayboldu",
                "Dosya silindiyse geri dönüşüm kutusuna bak.",
            ),
            (
                "My app crashes",
                "If you opened the app twice, close one copy.",
            ),
            (
                "open source nedir",
                "Open source, kaynak kodu açık yazılım demektir.",
            ),
        ] {
            assert_eq!(unsupported(reply, prompt, &all), None, "{reply}");
        }
        assert!(risky("Steam uygulaması") && risky("open it") && !risky("Mergen ne demek"));
    }

    #[test]
    fn denials_of_the_apps_abilities_are_recognised() {
        for reply in [
            // From a real chat
            "Kapatmadım dostum, çünkü ben bir yapay zeka asistanıyım ve bilgisayarına doğrudan erişimim yok; sadece seninle konuşabilirim.",
            "Hayır, senin bilgisayarında hiçbir şey yapamıyorum.",
            "Hayır, Wezterm terminaline doğrudan yazamam.",
            "Ben bir yapay zeka asistanıyım ve doğrudan bilgisayarınla etkileşime giremem.",
            "Programları kapatma veya başlatma yeteneğim bulunmuyor.",
            "I'm an AI, so I can't open programs on your computer.",
            "I don't have access to your computer.",
        ] {
            assert!(denies(reply), "{reply}");
            assert!(!denies(abilities(reply)), "{reply}");
        }
        assert!(abilities("I can't open programs.").starts_with("I can"));
        assert!(abilities("Terminale yazamam.").starts_with("Program"));
        for reply in [
            "Tamam, programı birlikte planlayalım.",
            "Dosya Gezgini kapatılamadı.",
            "Programı açamıyorsan yeniden yükle.",
            "Telefonundaki uygulamaları açamam.",
            "Bu soruya cevap veremem.",
            "You can't open two windows at once.",
            "İyi ki varsın dostum.",
        ] {
            assert!(!denies(reply), "{reply}");
        }
        assert!(tells("Bana bir hikaye yaz") && !tells("terminale merhaba yaz"));
    }

    #[test]
    fn the_log_names_failures_and_stays_short() {
        let missing = action("Steam aç", "Steam · Windows’ta bu uygulamayı bulamadım.");
        let mut unclear = action("Not aç", &"a ".repeat(500));
        unclear.ok = Some(false);
        let text = log(&[&missing, &unclear]);
        assert_eq!(text.matches("FAILED").count(), 2);
        assert!(text.contains("not something you said") && text.len() < 700);
    }
}
