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
        Some("auto") => {
            let words: Vec<_> = q.split(|c: char| !c.is_alphanumeric()).collect();
            let personal = [
                "my", "mine", "benim", "hatırla", "remember", "adım", "projem", "dosyam", "sohbet",
                "hafıza", "we", "our", "bizim",
            ];
            if words.iter().any(|w| personal.contains(w)) {
                return false;
            }
            let cues = [
                "nedir",
                "kimdir",
                "nerededir",
                "nerede",
                "hangi",
                "nasıl",
                "kim",
                "nelerdir",
                "sürümü",
                "hakkında",
                "kaç",
                "neden",
                "tarihi",
                "haber",
                "haberleri",
                "fiyatı",
                "güncel",
                "bugün",
                "bugun",
                "dun",
                "sonuc",
                "arastir",
                "araştırır",
                "arastirir",
                "guncel",
                "simdi",
                "şimdi",
                "deprem",
                "depremi",
                "depremler",
                "sarsıntı",
                "earthquake",
                "earthquakes",
                "afad",
                "olmuş",
                "olmus",
                "araştırabilir",
                "arastirabilir",
                "canlı",
                "headlines",
                "now",
                "live",
                "son",
                "dün",
                "ara",
                "araştır",
                "kaynak",
                "internet",
                "web",
                "latest",
                "current",
                "news",
                "price",
                "weather",
                "headlines",
                "forecast",
                "hava",
                "döviz",
                "kuru",
                "sonuçları",
                "compare",
                "karşılaştır",
                "açıkla",
                "explain",
                "today",
                "yesterday",
                "search",
                "sources",
                "research",
                "when",
                "where",
                "why",
            ];
            q.contains("ne zaman")
                || q.contains("az önce")
                || q.contains("az once")
                || words.iter().any(|w| {
                    w.starts_with("bugün") || w.starts_with("bugun") || w.starts_with("deprem")
                })
                || words.iter().any(|w| cues.contains(w))
                || [
                    "what is ",
                    "what are ",
                    "who is ",
                    "who was ",
                    "how does ",
                    "how many ",
                    "how much ",
                    "how to ",
                    "how do ",
                    "what was ",
                    "tell me about ",
                ]
                .iter()
                .any(|w| q.starts_with(w))
        }
        _ => false,
    }
}

impl App {
    pub(super) fn web_turn(&mut self, req: &Value, prompt: &str) -> Result<Value> {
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
            let direct = web["direct"].as_str();
            let msg = if req["lang"] == "tr" {
                "Bu soruyu güvenilir bir web kaynağından doğrulayamadım. Güncel bilgi eksik."
            } else {
                "I could not verify this with a relevant web source."
            };
            chunk(direct.unwrap_or(msg))?;
            return Ok(
                json!({"web":web,"unsaved":true,"tokens":0,"context":0,"ms":start.elapsed().as_millis()}),
            );
        }
        emit(json!({"progress":{"phase":"write","percent":70}}))?;
        let search_ms = start.elapsed().as_millis();
        let mut model = "web";
        let tokens = if let Some(direct) = web["direct"].as_str() {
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
            let session = self.load(model)?.conversation()?;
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
                    first.get_or_insert(start.elapsed().as_millis());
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
        Ok(result)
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
}
