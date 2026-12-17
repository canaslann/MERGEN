//! Cheap decisions before inference. Only explicit first-person statements
//! can change a field without going through the isolated extractor.
use crate::{
    auto_memory::{direct, eligible, folded, identity},
    history::Memory,
};

#[derive(Debug, Default, PartialEq)]
pub enum Action {
    #[default]
    Skip,
    Analyze,
    Set(&'static str, String),
    Inactivate(String, String),
    Clarify {
        old: String,
        new: String,
        english: bool,
    },
}

fn name(text: &str) -> Option<String> {
    let word = text.split_whitespace().last()?;
    (word.len() <= 64
        && word.starts_with(char::is_alphabetic)
        && word.chars().all(|c| c.is_alphanumeric() || c == '-')
        && !matches!(
            folded(word).as_str(),
            "home" | "work" | "evde" | "here" | "there" | "school" | "now" | "today"
        ))
    .then(|| word.to_owned())
}

pub fn plan(text: &str, memories: &[Memory], pending: Option<&Action>) -> Action {
    let text = text.trim().trim_end_matches(['.', '!']);
    let s = folded(text).replace('’', "'");
    if let Some(Action::Clarify { old, new, .. }) = pending {
        if memories
            .iter()
            .any(|m| m.automatic && m.label == "Projem" && &m.value == old)
        {
            match s.as_str() {
                "both"
                | "both projects"
                | "keep both"
                | "ikisi de"
                | "ikisini de"
                | "ikisini de gelistiriyorum"
                | "ikisi birlikte" => return Action::Set("Projem", format!("{old}, {new}")),
                "replace"
                | "replace it"
                | "it replaces it"
                | "yerine"
                | "yerini aliyor"
                | "eskisinin yerini aliyor" => return Action::Set("Projem", new.clone()),
                _ => {}
            }
        }
    }
    if !eligible(text)
        || s.starts_with("sadece ") && s.ends_with(" yaz")
        || s.starts_with("just say ")
        || s.starts_with("reply only ")
    {
        return Action::Skip;
    }
    if let Some((label, value)) = direct(text) {
        return Action::Set(label, value);
    }
    for m in memories.iter().filter(|m| m.automatic) {
        for item in m.value.split(", ") {
            let v = folded(item).replace('’', "'");
            let removed = match m.label.as_str() {
                "İşverenim" => {
                    s == format!("i left {v}")
                        || s == format!("i left {v} last month")
                        || s == format!("i no longer work at {v}")
                        || s == format!("i don't work at {v} anymore")
                        || ["dan", "den", "tan", "ten"].iter().any(|suffix| {
                            let rest = s.strip_prefix("gecen ay ").unwrap_or(&s);
                            rest == format!("{v}'{suffix} ayrildim")
                                || rest == format!("{v}{suffix} ayrildim")
                        })
                }
                "Kullandığım araçlar" => {
                    s == format!("artik {v} kullanmiyorum")
                        || s == format!("i no longer use {v}")
                        || s == format!("i don't use {v} anymore")
                }
                "Projem" => {
                    s == format!("i stopped working on {v}")
                        || s == format!("{v} projesini biraktim")
                }
                "Adım" => s == format!("adim {v} degil") || s == format!("my name is not {v}"),
                "Mesleğim" => {
                    s == format!("i am no longer a {v}") || s == format!("i'm no longer a {v}")
                }
                _ => false,
            };
            if removed {
                let remaining = m
                    .value
                    .split(", ")
                    .filter(|other| *other != item)
                    .collect::<Vec<_>>();
                if !remaining.is_empty() {
                    return Action::Set(
                        if m.label == "Projem" {
                            "Projem"
                        } else {
                            "Kullandığım araçlar"
                        },
                        remaining.join(", "),
                    );
                }
                return Action::Inactivate(m.label.clone(), m.value.clone());
            }
        }
    }
    if let Some(employer) = name(text) {
        if s == format!("i work at {}", folded(&employer))
            || s == format!("i work for {}", folded(&employer))
        {
            return Action::Set("İşverenim", employer);
        }
    }
    if let Some((place, _)) = text.split_once(['\'', '’']) {
        if !place.contains(' ')
            && name(place).is_some()
            && ["da", "de", "ta", "te"]
                .iter()
                .any(|suffix| s == format!("{}'{suffix} calisiyorum", folded(place)))
        {
            return Action::Set("İşverenim", place.into());
        }
    }
    let english = [
        "i'm working on a new project called ",
        "i am working on a new project called ",
        "my new project is called ",
    ]
    .iter()
    .any(|p| s.starts_with(p) && !s[p.len()..].contains(' '));
    let turkish = [
        " adinda yeni bir proje gelistiriyorum",
        " adli yeni bir proje gelistiriyorum",
    ]
    .iter()
    .any(|p| {
        s.strip_suffix(p)
            .is_some_and(|before| !before.contains(' '))
    });
    let candidate = if english {
        name(text)
    } else if turkish {
        text.split_whitespace().next().and_then(name)
    } else {
        None
    };
    if let Some(new) = candidate {
        if let Some(current) = memories.iter().find(|m| m.label == "Projem") {
            if !current.automatic
                || current
                    .value
                    .split(", ")
                    .any(|v| identity("Projem", v) == identity("Projem", &new))
            {
                return Action::Skip;
            }
            return Action::Clarify {
                old: current.value.clone(),
                new,
                english,
            };
        }
        return Action::Set("Projem", new);
    }
    Action::Analyze
}

#[cfg(test)]
mod tests {
    use super::*;
    fn profile(label: &str, value: &str) -> [Memory; 1] {
        [Memory {
            id: 1,
            label: label.into(),
            value: value.into(),
            automatic: true,
            strength: 0,
        }]
    }

    #[test]
    fn a_second_project_requires_an_explicit_choice() {
        let current = profile("Projem", "Kuzey");
        let question = plan("I'm working on a new project called Orion.", &current, None);
        assert!(matches!(question, Action::Clarify { english: true, .. }));
        assert_eq!(
            plan("İkisi de.", &current, Some(&question)),
            Action::Set("Projem", "Kuzey, Orion".into())
        );
        assert_eq!(
            plan("Replace it", &current, Some(&question)),
            Action::Set("Projem", "Orion".into())
        );
        assert_eq!(plan("Both", &current, None), Action::Skip);
        assert_eq!(
            plan("What is 2+2?", &current, Some(&question)),
            Action::Skip
        );
    }
    #[test]
    fn retirement_needs_a_matching_user_statement() {
        let current = profile("İşverenim", "Atlas");
        for msg in ["Geçen ay Atlas'tan ayrıldım.", "I left Atlas last month."] {
            assert_eq!(
                plan(msg, &current, None),
                Action::Inactivate("İşverenim".into(), "Atlas".into())
            );
        }
        for msg in [
            "I left Atlas, don't save this.",
            "I left Mars.",
            "Did I leave Atlas?",
            "My friend left Atlas.",
        ] {
            assert!(!matches!(plan(msg, &current, None), Action::Inactivate(..)));
        }
        assert_eq!(
            plan(
                "I no longer use Rust.",
                &profile("Kullandığım araçlar", "Rust, Go"),
                None
            ),
            Action::Set("Kullandığım araçlar", "Go".into())
        );
    }
}
