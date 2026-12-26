use super::{chunk, emit, json, media, App, Instant, Result, Value};
use mergen_core::history::Turn;

pub(super) fn enabled(req: &Value, prompt: &str) -> bool {
    if req["private"] == true
        || req["files"].as_array().is_some_and(|a| !a.is_empty())
        || mergen_core::off_the_record(prompt)
        || prompt.len() > 480
        || prompt.contains(['\n', '\r', '@', '\\'])
        || prompt
            .split(|c: char| !c.is_ascii_digit())
            .any(|s| s.len() >= 7)
    {
        return false;
    }
    let q = prompt.replace('İ', "i").to_lowercase();
    if [
        "password",
        "şifre",
        "sifre",
        "parola",
        "token=",
        "api key",
        "api_key",
        "secret",
        "http://",
        "https://",
        "localhost",
        "bearer ",
    ]
    .iter()
    .any(|s| q.contains(s))
    {
        return false;
    }
    match req["web"].as_str() {
        Some("always") => true,
        Some("auto") => needs_web(prompt),
        _ => false,
    }
}

pub(crate) fn plain(text: &str) -> String {
    text.replace('İ', "i")
        .to_lowercase()
        .chars()
        .filter_map(|c| match c {
            'ı' | 'î' => Some('i'),
            'ş' => Some('s'),
            'ğ' => Some('g'),
            'ü' | 'û' => Some('u'),
            'ö' => Some('o'),
            'ç' => Some('c'),
            'â' => Some('a'),
            '\u{307}' => None,
            other => Some(other),
        })
        .collect()
}

/// "Nereye oluşturdun?" asks what MERGEN did. No page can know that.
fn own_action(words: &[&str]) -> bool {
    let done = |w: &&str| {
        [
            "olusturdun",
            "actin",
            "kapattin",
            "kaydettin",
            "koydun",
            "tasidin",
            "kopyaladin",
            "sildin",
            "yaptin",
            "yazdin",
            "indirdin",
            "baslattin",
        ]
        .iter()
        .any(|v| {
            w.strip_prefix(v)
                .is_some_and(|rest| ["", "iz", "uz", "mi", "mu"].contains(&rest))
        })
    };
    words.iter().any(done)
        || words
            .windows(2)
            .any(|w| matches!(w, ["did" | "have", "you"]))
}

fn list(text: &str) -> Vec<&str> {
    text.split_whitespace().collect()
}

/// Time-sensitive facts. A local answer would be a guess, so a failed
/// search must say so instead of falling back to the model.
pub(super) fn fresh(prompt: &str) -> bool {
    let q = plain(prompt);
    let words: Vec<_> = q
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    let any = |set: &str| words.iter().any(|w| list(set).contains(w));
    let stem = |set: &str| {
        words
            .iter()
            .any(|w| list(set).iter().any(|s| w.starts_with(s)))
    };
    let phrase = |set: &[&str]| set.iter().any(|p| q.contains(p));
    let time =
        stem("bugun") || any("dun simdi today yesterday now tonight") || phrase(&["az once"]);
    stem("haber guncel gundem doviz deprem sarsinti surumu surum earthquake headline")
        || any("fiyat fiyati fiyatlari afad news latest current price prices weather forecast score euro dolar sterlin")
        || phrase(&["son dakika", "hava durumu", "puan durumu", "kim kazandi", "who won"])
        || any("hava") && (time || any("nasil yagmur yagmurlu derece yarin"))
        || time
            && (any("oldu olmus happened happening mac maci skor sonuc sonucu sonuclari")
                || phrase(&["neler oluyor"]))
}

/// Decide locally and without the model. Follow-ups, personal questions and
/// text work need the conversation, which a search never sees.
fn needs_web(prompt: &str) -> bool {
    let q = plain(prompt);
    let words: Vec<_> = q
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    let any = |set: &str| words.iter().any(|w| list(set).contains(w));
    let stem = |set: &str| {
        words
            .iter()
            .any(|w| list(set).iter().any(|s| w.starts_with(s)))
    };
    let phrase = |set: &[&str]| set.iter().any(|p| q.contains(p));

    if own_action(&words) {
        return false;
    }
    let asks = words.iter().any(|w| {
        w.starts_with("arastir")
            && !["arastirma", "arastirmam", "arastirmasi", "arastirmaci"].contains(w)
    }) || any("internette internetten webde webden webten")
        || phrase(&[
            "web'de",
            "web’de",
            "web'den",
            "web’den",
            "web'ten",
            "web’ten",
            "kaynak goster",
            "kaynak bul",
            "search the web",
            "search online",
            "search for",
            "look up",
        ]);
    let filler = "arastir arastirir arastirabilir arastirmani istiyorum misin musun webde web de den \
        internette internetten bunu sunu onu bu konuyu bana benim icin lutfen bir bi peki kaynak goster \
        bul search the online for look up it that this please";
    if asks && words.iter().any(|w| !list(filler).contains(w)) {
        return true;
    }

    let refers = any(
        "bunu bunun buna bundan bunlar bunlari onu onun ona ondan onlar onlari sunu sunun peki \
         yukaridaki onceki cevabini cevabin yanitini yanitin it that those them again above previous",
    );
    // "Neden?" and "Nasıl yani" are only meaningful after another message.
    let bare = words.iter().all(|w| {
        list("neden nicin niye nasil yani ne kim kac hangi hangisi nerede why how so what when where who which and ve e")
            .contains(w)
    });
    if refers || bare {
        return false;
    }

    // First-person verbs and possessives describe the user, not the world.
    let own = any(
        "my mine our benim bizim adim projem projemin dosyam odevim ailem annem babam kardesim sevgilim esim",
    ) || stem("arkadasim kendim")
        || words.iter().any(|w| {
            w.len() > 6
                && !["yardim"].contains(w)
                && [
                    "yorum", "meliyim", "maliyim", "bilirim", "ndayim", "ndeyim", "ttim", "ptim",
                    "stim", "ldim", "ldum", "ndim", "rdim", "rdum", "gdim", "cagim", "cegim",
                ]
                .iter()
                .any(|end| w.ends_with(end))
        });
    if own {
        return false;
    }
    if fresh(prompt) || q.starts_with("tell me about ") {
        return true;
    }
    if any(
        "i me we us you your ben bana beni bende biz bize sen sana seni senin sence hatirla remember sohbet hafiza",
    ) || words.iter().any(|w| {
        w.len() > 6 && ["bilirsin", "yorsun", "misin", "musun"].iter().any(|end| w.ends_with(end))
    }) {
        return false;
    }

    let writing =
        stem("cevir kisalt ozetle duzelt hesapla translat rewrit summar shorten proofread")
            || any("yaz yazar siir hikaye fikra masal write draft poem story joke calculate");
    let code = any(
        "kod kodu kodda kodla python javascript typescript java rust sql html css fonksiyon function code script debug",
    ) || prompt.contains(['=', '{', ';']);
    if writing || code {
        return false;
    }

    any(
        "nedir kimdir nerededir nerede nereye hangi nasil neden kim kac nelerdir tarihi hakkinda \
         karsilastir acikla explain compare when where why",
    ) || phrase(&["ne zaman", "ne kadar"])
        || [
            "what is ",
            "what are ",
            "what was ",
            "who is ",
            "who was ",
            "which ",
            "how does ",
            "how do ",
            "how many ",
            "how much ",
            "how to ",
        ]
        .iter()
        .any(|p| q.starts_with(p))
}

impl App {
    /// `None` means the web had no evidence and the local model should answer.
    pub(super) fn web_turn(&mut self, req: &Value, prompt: &str) -> Result<Option<Value>> {
        let start = Instant::now();
        emit(json!({"progress":{"phase":"web","percent":10}}))?;
        let cached = self.web_cache.as_ref().filter(|(key, time, _)| {
            key == prompt && req["regenerate"] != true && time.elapsed().as_secs() < 180
        });
        let web = if let Some((_, _, value)) = cached {
            let mut hit = value.clone();
            hit["cached"] = json!(true);
            hit
        } else {
            let value = media::process(&json!({"op":"web","query":prompt}))
                .unwrap_or_else(|_| json!({"items":[]}));
            if super::canceled() {
                return Err("canceled".into());
            }
            self.web_cache = (value["fresh"] == false
                && value["items"]
                    .as_array()
                    .is_some_and(|items| items.iter().any(|row| row["page"] == true)))
            .then(|| (prompt.to_owned(), Instant::now(), value.clone()));
            value
        };
        let rows = web["items"].as_array().ok_or("web")?;
        let mut answer = String::new();
        let mut first = None;
        if rows.is_empty() {
            if let Some(direct) = web["direct"].as_str() {
                chunk(direct)?;
                return Ok(Some(
                    json!({"web":web,"unsaved":true,"tokens":0,"context":0,"ms":start.elapsed().as_millis()}),
                ));
            }
            if !fresh(prompt) {
                return Ok(None);
            }
        }
        emit(json!({"progress":{"phase":"write","percent":70}}))?;
        let search_ms = start.elapsed().as_millis();
        let mut model = "web";
        let tokens = if rows.is_empty() {
            answer.push_str(if req["lang"] == "tr" {
                "Bu soruyu güvenilir bir web kaynağından doğrulayamadım. Güncel bilgi gerektirdiği için tahmin yürütmüyorum."
            } else {
                "I could not verify this with a relevant web source. It needs current information, so I will not guess."
            });
            chunk(&answer)?;
            0
        } else if let Some(direct) = web["direct"].as_str() {
            answer.push_str(direct);
            first = Some(start.elapsed().as_millis());
            chunk(&answer)?;
            0
        } else if web["headlines"] == true && rows.iter().all(|row| row["page"] != true) {
            answer.push_str(if web["lang"] == "tr" {
                "Yalnızca tarihli başlıklara ulaşabildim. Ayrıntıları doğrulayamadım."
            } else {
                "Only headlines were available from the search results:"
            });
            for (i, row) in rows.iter().enumerate() {
                answer.push_str(&format!(
                    "\n\n{} {} [{}]",
                    row["date"].as_str().unwrap_or(""),
                    row["title"].as_str().unwrap_or(""),
                    i + 1
                ));
            }
            first = Some(start.elapsed().as_millis());
            chunk(&answer)?;
            0
        } else {
            model = self.routed(req)?;
            let mut session = self.load(model)?.conversation()?;
            session.speak_replies(req["voice"] == true);
            let budget = (2050 - prompt.len()) / rows.len();
            let excerpts: Vec<_> = rows
                .iter()
                .map(|row| {
                    let mut text = format!(
                        "{} {} {} {} | {}",
                        if row["page"] == true {
                            "Page"
                        } else {
                            "Snippet"
                        },
                        row["host"].as_str().unwrap_or(""),
                        row["date"].as_str().unwrap_or(""),
                        row["title"].as_str().unwrap_or(""),
                        row["text"].as_str().unwrap_or("")
                    )
                    .replace("<|", "< |");
                    let mut n = budget.min(text.len());
                    while !text.is_char_boundary(n) {
                        n -= 1
                    }
                    text.truncate(n);
                    text
                })
                .collect();
            session.answer_web(
                prompt,
                web["day"].as_str().unwrap_or(""),
                &excerpts,
                |part| {
                    if !part.is_empty() {
                        first.get_or_insert(start.elapsed().as_millis());
                    }
                    answer.push_str(part);
                    chunk(part)
                },
            )?
        };
        let mut result = json!({"model":model,"searchMs":search_ms,"web":web,"tokens":tokens,"ms":start.elapsed().as_millis(),"first":first,"context":0});
        let chats = self.normal()?;
        chats.choice = None;
        let db = chats.store.as_mut().ok_or("history")?;
        if let Some(id) = req["id"].as_i64() {
            db.select(id)?.ok_or("history")?;
        } else {
            db.new_chat()?;
        }
        let turn = Turn {
            prompt: prompt.into(),
            answer,
            tokens: tokens.min(512) as usize,
        };
        // Keep web excerpts out of automatic memory and cross-chat recall.
        result["id"] = json!(db.append_document(&turn, &result.to_string(), &[])?);
        Ok(Some(result))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn modes_and_local_boundaries() {
        let auto = json!({"web":"auto"});
        assert!(enabled(
            &auto,
            "Vanda deprem olmus bugun bir sey olmus mu arastir"
        ));
        assert!(enabled(&auto, "Van’da sarsıntı olmuş"));
        assert!(!enabled(&auto, "bugun sifre nedir?"));
        assert!(enabled(&auto, "Fotosentez nedir?"));
        assert!(enabled(&auto, "Fotosentez nasıl gerçekleşir?"));
        assert!(enabled(&auto, "Tell me about photosynthesis"));
        assert!(enabled(&auto, "What is photosynthesis?"));
        assert!(!enabled(&auto, "Tell me a story"));
        assert!(!enabled(&auto, "What is my name?"));
        assert!(!enabled(&json!({}), "Latest news"));
        assert!(!enabled(
            &json!({"web":"always","private":true}),
            "Güncel haberler"
        ));
        assert!(!enabled(
            &json!({"web":"always","files":[{}]}),
            "Güncel haberler"
        ));
        assert!(!enabled(&auto, "latest password for user@example.org"));
    }
    #[test]
    fn shared_routing_examples() {
        let cases: Value =
            serde_json::from_str(include_str!("../../../../tests/routing.json")).unwrap();
        let wrong: Vec<_> = cases
            .as_array()
            .unwrap()
            .iter()
            .filter(|c| c["web"].is_boolean())
            .filter(|c| enabled(&json!({"web":"auto"}), c["text"].as_str().unwrap()) != c["web"])
            .map(|c| c["text"].as_str().unwrap())
            .collect();
        assert!(wrong.is_empty(), "{wrong:#?}");
    }
    #[test]
    fn only_current_facts_refuse_a_local_answer() {
        for text in [
            "Ankara hava durumu",
            "dolar kaç TL",
            "son dakika haberleri",
            "latest iPhone price",
        ] {
            assert!(fresh(text), "{text}");
        }
        for text in [
            "Fotosentez nedir?",
            "Who is Alan Turing?",
            "Osmanlı ne zaman kuruldu?",
        ] {
            assert!(!fresh(text), "{text}");
        }
    }
}
