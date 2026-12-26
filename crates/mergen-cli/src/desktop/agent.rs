//! Turns a request in everyday words into steps for this computer. The local
//! model proposes them, and only checked steps leave this file. A step whose
//! target the user did not name is offered as a question instead of run.
use super::{
    json,
    windows::{self, Entry},
    Permissions, Result, Value,
};
use crate::web::plain;

const RULES: &str = r#"You turn one message to a Windows assistant into computer steps. Reply with JSON only.
kind: "act" = the user wants something done on this computer now. "ask" = something should be done but the target is unclear, put one short question in the user's language into question. "chat" = everything else: questions, explanations, advice, news, weather, writing an answer, coding help, memory, things for a later time.
Steps, by "do":
open_app, close_app, focus_app, minimize_app, maximize_app: name=app as the user wrote it, without suffix
open, delete, read: name=file or folder, place
create_folder: name, place. create_file: name with extension, place, text=content. When the user wants you to write the content, text="WRITE: what to write"
rename: name, place, to=new name. move, copy: name, place, to=target place or folder. append: name, place, text
list: place. website: name=site or address, text=search words. type: name=app, text
volume, brightness: value 0-100, or text up, down, mute, unmute. music: text play, pause, next, previous. play_song: text=song, artist or playlist name
dark_mode: text on or off. settings: name=wifi, bluetooth, display, sound, update, apps, power, battery...
screenshot, lock, sleep, shutdown, restart, cancel_shutdown, empty_bin, open_bin, show_desktop, close_all, undo, battery, computer_name, user_name
place: desktop, documents, downloads, pictures, music or videos.
Rules: Copy file names exactly from Recent and Files. Text may lack Turkish letters or have typos, match it to the closest name. "olusturdugun, onu, bunu, az once, it, that" mean the newest fitting line in Recent. For several files use one step each, or name "*.pdf" for a type and "*" for all. A file inside a folder is "Folder/file.txt". Keep the order. Never add steps the user did not ask for.
Examples:
"masaustunde olusturdugun dosyayi sil" with Recent: created file "Yeni Dosya.txt" in desktop -> {"kind":"act","steps":[{"do":"delete","name":"Yeni Dosya.txt","place":"desktop"}]}
"masaustune odev klasoru ac icine notlar.txt koy" -> {"kind":"act","steps":[{"do":"create_folder","name":"odev","place":"desktop"},{"do":"create_file","name":"odev/notlar.txt","place":"desktop","text":""}]}
"masaüstüne haftalık spor programı yazıp kaydet" -> {"kind":"act","steps":[{"do":"create_file","name":"Spor Programı.txt","place":"desktop","text":"WRITE: haftalık spor programı"}]}
"indirilenlerdeki pdfleri belgelere tasi" -> {"kind":"act","steps":[{"do":"move","name":"*.pdf","place":"downloads","to":"documents"}]}
"youtubeda lofi ac sesi de 30 yap" -> {"kind":"act","steps":[{"do":"website","name":"youtube","text":"lofi"},{"do":"volume","value":30}]}
"hesap makinesi lazim" -> {"kind":"act","steps":[{"do":"open_app","name":"hesap makinesi"}]}
"bana kısa bir şiir yaz" -> {"kind":"chat","steps":[]}
"windowsta klasör nasıl silinir" -> {"kind":"chat","steps":[]}"#;

const PLACES: [&str; 6] = [
    "desktop",
    "documents",
    "downloads",
    "pictures",
    "music",
    "videos",
];
const MOST: usize = 50;

fn schema() -> Value {
    json!({"type":"object","required":["kind","steps"],"properties":{
        "kind":{"type":"string","enum":["act","ask","chat"]},
        "question":{"type":"string"},
        "steps":{"type":"array","maxItems":8,"items":{"type":"object","required":["do"],"properties":{
            "do":{"type":"string","enum":["open_app","close_app","focus_app","minimize_app","maximize_app",
                "open","delete","read","create_folder","create_file","rename","move","copy","append","list",
                "website","type","play_song","volume","brightness","music","dark_mode","settings","screenshot","lock","sleep",
                "shutdown","restart","cancel_shutdown","empty_bin","open_bin","show_desktop","close_all","undo","battery","computer_name","user_name"]},
            "name":{"type":"string"},"place":{"type":"string","enum":PLACES},
            "to":{"type":"string"},"text":{"type":"string"},"value":{"type":"integer"}}}}}})
}

/// What the user's folders hold. `None` when file access is off.
pub(super) type Files = Vec<(&'static str, Vec<Entry>)>;

fn has(text: &str, words: &[&str]) -> bool {
    words.iter().any(|w| text.contains(w))
}

/// "masaustu" for "masaüstündeki", so a folder can be named in any form.
fn place_in(text: &str) -> Vec<&'static str> {
    let words: [&[&str]; 6] = [
        &["masaustu", "masa ustu", "desktop"],
        &["belge", "dokuman", "documents"],
        &["indir", "download"],
        &["resim", "fotograf", "pictures", "photo"],
        &["muzik", "music"],
        &["video"],
    ];
    PLACES
        .iter()
        .zip(words)
        .filter(|(_, w)| has(text, w))
        .map(|(p, _)| *p)
        .collect()
}

fn alike(a: &str, b: &str) -> bool {
    if a == b || a.len() >= 4 && b.starts_with(a) {
        return true;
    }
    // One wrong, missing or extra letter in a longer word, before its suffix.
    let a: Vec<_> = a.chars().collect();
    let b: Vec<_> = b.chars().take(a.len() + 1).collect();
    if a.len() < 5 || b.len() + 1 < a.len() {
        return false;
    }
    let same = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let rest = |i: usize, j: usize| {
        let (x, y) = (&a[i.min(a.len())..], &b[j.min(b.len())..]);
        y.starts_with(x)
    };
    same >= 2 && (rest(same + 1, same + 1) || rest(same + 1, same) || rest(same, same + 1))
}

fn tokens(text: &str) -> Vec<String> {
    plain(text)
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(str::to_owned)
        .collect()
}

/// Did the user say this name? Every longer word of it has to be there.
fn said(name: &str, prompt: &[String]) -> bool {
    let last = name.rsplit('/').next().unwrap_or(name);
    let stem = last.rsplit_once('.').map_or(last, |(s, _)| s);
    let words = tokens(stem);
    !words.is_empty()
        && words
            .iter()
            .filter(|w| w.len() > 1 || words.len() == 1)
            .all(|w| prompt.iter().any(|p| alike(w, p) || w.len() < 4 && p.starts_with(w.as_str())))
}

/// The file kinds a word such as "resimleri" stands for.
fn kind_said(ext: &str, text: &str) -> bool {
    text.contains(ext)
        || match ext {
            "png" | "jpg" | "jpeg" | "webp" | "bmp" | "gif" => {
                has(text, &["resim", "foto", "gorsel", "image", "picture", "photo"])
            }
            "mp4" | "mkv" | "avi" | "mov" => has(text, &["video", "film", "movie"]),
            "mp3" | "wav" | "m4a" | "flac" => has(text, &["muzik", "sarki", "ses", "music", "song"]),
            "doc" | "docx" => text.contains("word"),
            "xls" | "xlsx" => text.contains("excel"),
            "ppt" | "pptx" => has(text, &["sunum", "powerpoint", "slide"]),
            "zip" | "rar" | "7z" => has(text, &["arsiv", "sikistir", "archive"]),
            "txt" => has(text, &["metin", "text"]),
            "exe" | "msi" => has(text, &["kurulum", "installer"]),
            _ => false,
        }
}

const POINTING: &[&str] = &[
    "olusturdug", "actigin", "yaptigin", "kaydettig", "yazdigin", "indirdig", "tasidig", "onu", "bunu", "sunu",
    "bu ", "o dosya", "o klasor", "su dosya", "su klasor", "onlari", "bunlari", "az once", "demin", "son ", "yeni",
    "it", "that", "this", "them", "you created", "you made", "just", "last", "ikisini", "hepsini",
];

/// The model calls it an app. Windows has no app of that name.
fn is_bin(name: &str) -> bool {
    let name = plain(name);
    has(&name, &["recycle bin", "geri donusum", "cop kutusu", "trash"])
}

/// The lines about files that go to the model. Small models get fewer.
fn overview(files: &Files, recent: &[Value], text: &str, words: &[String], room: usize) -> String {
    let mut out = String::from("Recent:");
    for item in recent.iter().rev().take(6) {
        let kind = if item["folder"] == true { "folder" } else { "file" };
        out += &format!(
            "\n{} {kind} \"{}\" in {}",
            item["did"].as_str().unwrap_or("created"),
            item["path"].as_str().unwrap_or_default(),
            item["place"].as_str().unwrap_or("desktop"),
        );
    }
    if recent.is_empty() {
        out += " nothing";
    }
    let named = place_in(text);
    out += "\nFiles, newest first, folders end with /:";
    let mut order: Vec<_> = files.iter().collect();
    order.sort_by_key(|(place, _)| !named.contains(place));
    for (place, entries) in order {
        let wanted = named.contains(place) || named.is_empty() && *place == "desktop";
        let mut shown: Vec<_> = entries.iter().filter(|e| said(&e.name, words)).collect();
        let limit = if wanted { 40 } else { 3 };
        for entry in entries {
            if shown.len() >= limit {
                break;
            }
            if !shown.iter().any(|e| e.name == entry.name) {
                shown.push(entry);
            }
        }
        if shown.is_empty() {
            continue;
        }
        let mut line = format!("\n{place}: ");
        for entry in shown {
            let next = format!("{}{}; ", entry.name, if entry.folder { "/" } else { "" });
            if out.len() + line.len() + next.len() > room {
                break;
            }
            line += &next;
        }
        out += line.trim_end_matches("; ");
        if out.len() + 60 > room {
            break;
        }
    }
    out
}

/// Files with their folder flag, and whether the user meant them.
type Found = (Vec<(Value, bool)>, bool);

struct Reader<'a> {
    text: String,
    words: Vec<String>,
    files: &'a Files,
    recent: &'a [Value],
    app: &'a str,
}

enum Read {
    /// The user named it. `false` asks first.
    Steps(Vec<Value>, bool),
    /// Not something the user asked for.
    Nothing,
    Fail(&'static str),
}

impl Reader<'_> {
    fn points(&self) -> bool {
        let padded = format!(" {} ", self.text);
        POINTING.iter().any(|w| {
            if w.len() < 5 {
                padded.contains(&format!(" {} ", w.trim()))
            } else {
                padded.contains(w)
            }
        })
    }

    fn entries(&self, place: &str) -> &[Entry] {
        self.files
            .iter()
            .find(|(p, _)| *p == place)
            .map_or(&[], |(_, e)| e)
    }

    /// Existing files for a name from the model, and whether the user meant them.
    fn find(&self, step: &Value) -> std::result::Result<Found, &'static str> {
        let name = step["name"].as_str().unwrap_or_default().trim().trim_end_matches('/');
        let place = step["place"].as_str().unwrap_or_default();
        if name.is_empty() {
            return Err("item");
        }
        let at = |place: &str, path: &str| json!({"path":path,"place":place});
        if let Some(kind) = name.strip_prefix('*') {
            let kind = plain(kind.trim_start_matches('.'));
            let place = if place.is_empty() {
                place_in(&self.text).first().copied().ok_or("item")?
            } else {
                place
            };
            let hits: Vec<_> = self
                .entries(place)
                .iter()
                .filter(|e| {
                    let ext = plain(e.name.rsplit_once('.').map_or("", |(_, x)| x));
                    kind.is_empty() || !e.folder && (ext == kind || ext == "jpeg" && kind == "jpg")
                })
                .map(|e| (at(place, &e.name), e.folder))
                .collect();
            if hits.is_empty() {
                return Err("nothing");
            }
            if hits.len() > MOST {
                return Err("tooMany");
            }
            return Ok((hits, !kind.is_empty() && kind_said(&kind, &self.text)));
        }
        let key = plain(name);
        let stem = |s: &str| {
            let s = plain(s);
            s.rsplit_once('.').map_or(s.clone(), |(a, _)| a.to_owned())
        };
        let mut places: Vec<&str> = PLACES.to_vec();
        places.sort_by_key(|p| *p != place);
        for exact in [true, false] {
            for (i, p) in places.iter().enumerate() {
                // The place the user named wins, others only for a full name.
                if !exact && i > 0 && !place.is_empty() {
                    break;
                }
                let Some((index, entry)) = self.entries(p).iter().enumerate().find(|(_, e)| {
                    if exact {
                        plain(&e.name) == key
                    } else {
                        stem(&e.name) == stem(name)
                    }
                }) else {
                    continue;
                };
                let made = self.recent.iter().any(|r| {
                    r["path"].as_str() == Some(&entry.name) && r["place"].as_str() == Some(*p)
                });
                let newest = index == 0 && has(&self.text, &["son ", "en yeni", "latest", "newest", "last"]);
                let meant = said(&entry.name, &self.words) || self.points() && (made || newest);
                return Ok((vec![(at(p, &entry.name), entry.folder)], meant));
            }
        }
        // Inside a folder, or somewhere the listing does not reach. The search
        // by name decides, and it reports honestly when there is nothing.
        let made = self
            .recent
            .iter()
            .any(|r| r["path"].as_str() == Some(name));
        let folder = step["name"].as_str().is_some_and(|n| n.ends_with('/'));
        let mut target = json!({"path":name});
        if !place.is_empty() && name.contains('/') {
            target["place"] = json!(place);
        }
        Ok((
            vec![(target, folder)],
            said(name, &self.words) || made && self.points(),
        ))
    }

    /// Where a new item goes.
    fn new_item(&self, step: &Value) -> std::result::Result<(String, String), &'static str> {
        let place = step["place"].as_str().unwrap_or("desktop").to_owned();
        let name = step["name"].as_str().unwrap_or_default().trim().trim_matches('/');
        // "Desktop/a.txt" repeats the place.
        let name = name
            .split_once('/')
            .filter(|(first, _)| place_in(&plain(first)).contains(&place.as_str()))
            .map_or(name, |(_, rest)| rest);
        if name.is_empty() || name.contains('*') {
            return Err("item");
        }
        Ok((place, name.to_owned()))
    }

    fn app_step(&self, step: &Value) -> Option<(String, bool)> {
        let name = step["name"].as_str()?.trim();
        if name.is_empty() || name.chars().count() > 100 {
            return None;
        }
        let known = !self.app.is_empty() && plain(self.app) == plain(name);
        Some((
            name.to_owned(),
            said(name, &self.words) || known && self.points(),
        ))
    }

    /// A song or playlist the user named. "Müzik çal" names none.
    fn song(&self, name: &str) -> Read {
        let words = tokens(name);
        let general = ["muzik", "muzigi", "sarki", "sarkiyi", "spotify", "music", "song", "playlist"];
        if name.chars().count() > 200 || words.iter().all(|w| general.contains(&w.as_str())) {
            return Read::Nothing;
        }
        let mut step = json!({"op":"musicSearch","command":"play","app":"Spotify","content":name});
        // The top result is usually a song, so a list is left to the user.
        if has(&self.text, &["playlist", "liste", "album"]) {
            step["command"] = json!("search");
            step["label"] = json!("list");
        }
        Read::Steps(
            vec![step],
            said(name, &self.words),
        )
    }

    fn step(&self, step: &Value) -> Read {
        let t = &self.text;
        let text = step["text"].as_str().unwrap_or_default().trim();
        let run = |ok: bool, step: Value| {
            if ok {
                Read::Steps(vec![step], true)
            } else {
                Read::Nothing
            }
        };
        let making = has(
            t,
            &["dosya", "klasor", "kaydet", "masaustu", "masa ustu", "belge", " not", "txt", "file", "folder",
              "save", "desktop", "document", "indirilen"],
        ) || t.contains('.');
        match step["do"].as_str().unwrap_or_default() {
            kind @ ("open_app" | "close_app" | "focus_app" | "minimize_app" | "maximize_app") => {
                if kind == "open_app" && is_bin(step["name"].as_str().unwrap_or_default()) {
                    return Read::Steps(vec![json!({"op":"openBin"})], true);
                }
                let Some((app, meant)) = self.app_step(step) else {
                    return Read::Nothing;
                };
                let step = match kind {
                    "open_app" => json!({"op":"openApp","app":app}),
                    "close_app" => json!({"op":"closeApp","app":app}),
                    other => json!({"op":"windowAction","command":other.trim_end_matches("_app"),"app":app}),
                };
                Read::Steps(vec![step], meant)
            }
            "type" => {
                let Some((app, meant)) = self.app_step(step) else {
                    return Read::Nothing;
                };
                let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
                if line.is_empty() || line.starts_with("WRITE:") {
                    return Read::Nothing;
                }
                // Keys sent to Spotify land wherever its cursor is. "Şarkısını
                // aç" is a search there, only "yaz" asks for typing.
                if plain(&app).starts_with("spotif") && !has(t, &["yaz", "type", "write"]) {
                    return self.song(&line);
                }
                Read::Steps(vec![json!({"op":"typeText","app":app,"content":line})], meant)
            }
            kind @ ("open" | "read" | "delete" | "rename" | "move" | "copy" | "append") => {
                let (hits, meant) = match self.find(step) {
                    Ok(found) => found,
                    Err("nothing") => return Read::Fail("nothing"),
                    Err(reason) => return Read::Fail(reason),
                };
                let to = step["to"].as_str().unwrap_or_default().trim().trim_matches('/');
                if matches!(kind, "rename" | "move" | "copy") && to.is_empty()
                    || matches!(kind, "rename" | "append") && hits.len() > 1
                {
                    return Read::Fail("item");
                }
                let mut steps = Vec::new();
                for (mut item, folder) in hits {
                    let path = item["path"].as_str().unwrap_or_default().to_owned();
                    let leaf = path.rsplit('/').next().unwrap_or(&path).to_owned();
                    let parent = &path[..path.len() - leaf.len()];
                    if folder {
                        item["folder"] = json!(true);
                    }
                    let op = match kind {
                        "delete" => "recycleDocument",
                        "append" => "editText",
                        "copy" => "copyDocument",
                        "rename" | "move" => "moveDocument",
                        _ if folder => "openFolder",
                        "read" => "readText",
                        _ => "openDocument",
                    };
                    item["op"] = json!(op);
                    match kind {
                        "append" => {
                            if text.is_empty() {
                                return Read::Fail("item");
                            }
                            fill(&mut item, text);
                            item["append"] = json!(true);
                        }
                        "rename" => {
                            let ext = leaf.rsplit_once('.').filter(|_| !folder).map(|(_, e)| e);
                            let to = to.rsplit('/').next().unwrap_or(to);
                            item["to"] = json!(match ext {
                                Some(e) if !to.contains('.') => format!("{parent}{to}.{e}"),
                                _ => format!("{parent}{to}"),
                            });
                        }
                        "move" | "copy" => {
                            let (first, rest) = to.split_once('/').unwrap_or((to, ""));
                            let known = PLACES
                                .iter()
                                .find(|p| plain(first) == **p)
                                .copied()
                                .or_else(|| place_in(&plain(first)).first().copied());
                            match known {
                                Some(p) => {
                                    item["toPlace"] = json!(p);
                                    item["to"] = json!(if rest.is_empty() {
                                        leaf.clone()
                                    } else {
                                        format!("{rest}/{leaf}")
                                    });
                                }
                                None => item["to"] = json!(format!("{to}/{leaf}")),
                            }
                            // Moving a folder into itself or onto its own place.
                            if item["to"] == item["path"]
                                && (item["toPlace"].is_null() || item["toPlace"] == item["place"])
                                || format!("{}/", item["to"].as_str().unwrap_or_default())
                                    .starts_with(&format!("{path}/{leaf}/"))
                            {
                                continue;
                            }
                        }
                        _ => {}
                    }
                    steps.push(item);
                }
                if steps.is_empty() {
                    return Read::Fail("item");
                }
                // Opening the wrong file is harmless, changing it is not.
                let free = matches!(kind, "open" | "read") && self.points();
                Read::Steps(steps, meant || free)
            }
            "create_folder" => match self.new_item(step) {
                Ok((place, path)) if making => {
                    run(true, json!({"op":"createFolder","path":path,"place":place}))
                }
                Ok(_) => Read::Nothing,
                Err(reason) => Read::Fail(reason),
            },
            "create_file" => match self.new_item(step) {
                Ok((place, mut path)) if making => {
                    if !path.rsplit('/').next().unwrap_or_default().contains('.') {
                        path += ".txt";
                    }
                    let mut made = json!({"op":"createText","path":path,"place":place,"content":""});
                    fill(&mut made, text);
                    run(true, made)
                }
                Ok(_) => Read::Nothing,
                Err(reason) => Read::Fail(reason),
            },
            "list" => {
                let place = step["place"].as_str().unwrap_or("desktop");
                run(making, json!({"op":"listFolder","path":"","place":place}))
            }
            "website" => {
                let name = step["name"].as_str().unwrap_or_default().trim();
                let site = tokens(name).into_iter().find(|w| w.len() > 1 && w != "www" && w != "https");
                let meant = site.is_some_and(|w| self.words.iter().any(|p| alike(&w, p) || p.starts_with(&w)))
                    || has(t, &["site", "tarayici", "browser", "internet", "sayfa"]);
                run(
                    meant && name.len() < 200 && text.len() < 300,
                    json!({"op":"webLink","app":name,"label":text}),
                )
            }
            kind @ ("volume" | "brightness") => {
                let meant = if kind == "volume" {
                    has(t, &["ses", "sound", "volume", "muzi", "duyam", "gurultu", "loud", "quiet", "mute", "sus"])
                } else {
                    has(t, &["parlak", "ekran", "isik", "karanl", "bright", "screen", "dim"])
                };
                let mut out = json!({"op":kind});
                let way = ["up", "down", "mute", "unmute"].into_iter().find(|w| *w == text);
                match (step["value"].as_u64(), way) {
                    (Some(v), None) if v <= 100 => {
                        out["command"] = json!("set");
                        out["value"] = json!(v);
                    }
                    (v, Some(way)) if kind == "volume" || way.len() < 5 && way != "mute" => {
                        out["command"] = json!(way);
                        if let Some(v) = v.filter(|v| (1..=100).contains(v)) {
                            out["value"] = json!(v);
                        }
                    }
                    _ => return Read::Nothing,
                }
                run(meant, out)
            }
            "play_song" => self.song(text),
            "open_bin" => Read::Steps(vec![json!({"op":"openBin"})], true),
            "music" => run(
                ["play", "pause", "next", "previous"].contains(&text)
                    && has(t, &["muzi", "sarki", "parca", "cal", "video", "music", "song", "track", "play", "pause",
                        "durdur", "duraklat", "devam", "gec", "atla", "skip", "next"]),
                json!({"op":"media","command":text}),
            ),
            "dark_mode" => run(
                matches!(text, "on" | "off")
                    && has(t, &["karanlik", "koyu", "dark", "acik", "aydinlik", "light", "tema", "theme"]),
                json!({"op":"darkMode","command":text}),
            ),
            "settings" => {
                let page = plain(step["name"].as_str().unwrap_or("home"));
                let page = super::SETTINGS.iter().find(|s| **s == page);
                match page {
                    Some(page) => run(
                        has(t, &["ayar", "setting", "wifi", "wi-fi", "bluetooth", "guncelle", "update", "internet",
                            "kablosuz", "ucak modu", "vpn", "bildirim"]) || t.contains(*page),
                        json!({"op":"openSettings","command":page}),
                    ),
                    None => Read::Nothing,
                }
            }
            "screenshot" => run(
                has(t, &["ekran", "screen", "goruntu"]) || self.words.iter().any(|w| w == "ss"),
                json!({"op":"screenshot"}),
            ),
            "lock" => run(has(t, &["kilit", "lock"]), json!({"op":"lockScreen"})),
            "show_desktop" => run(
                has(t, &["masaustu", "masa ustu", "desktop", "kucult", "minimi", "pencere", "window"]),
                json!({"op":"windowAction","command":"desktop"}),
            ),
            "close_all" => Read::Steps(
                vec![json!({"op":"windowAction","command":"closeAll"})],
                has(t, &["tum", "butun", "hepsi", "her sey", "all", "every", "acik ol"]),
            ),
            kind @ ("sleep" | "shutdown" | "restart" | "cancel_shutdown") => {
                let command = if kind == "cancel_shutdown" { "cancel" } else { kind };
                Read::Steps(
                    vec![json!({"op":"power","command":command})],
                    command == "cancel"
                        || has(t, &["bilgisayar", "pc", "laptop", "computer", "sistem", "windows", "makine"]),
                )
            }
            // Nothing brings these files back, so this one always asks.
            "empty_bin" => Read::Steps(vec![json!({"op":"emptyBin"})], false),
            "battery" => run(
                has(t, &["sarj", "pil", "batarya", "battery"]),
                json!({"op":"systemInfo","command":"battery"}),
            ),
            kind @ ("computer_name" | "user_name") => run(
                has(t, &["ad", "isim", "ismi", "name", "hostname", "whoami"]),
                json!({"op":"terminalInfo",
                    "command":if kind == "user_name" { "whoami" } else { "hostname" }}),
            ),
            "undo" => run(true, json!({"op":"undo"})),
            _ => Read::Nothing,
        }
    }

    fn read(&self, raw: &Value) -> Value {
        let question = raw["question"].as_str().unwrap_or_default().trim();
        match raw["kind"].as_str() {
            Some("act") => {}
            Some("ask") if !question.is_empty() && question.chars().count() < 300 => {
                return json!({"kind":"ask","question":question})
            }
            _ => return json!({"kind":"chat"}),
        }
        let (mut steps, mut sure) = (Vec::<Value>::new(), true);
        for item in raw["steps"].as_array().into_iter().flatten().take(8) {
            match self.step(item) {
                Read::Steps(next, meant) => {
                    sure &= meant;
                    for step in next {
                        // A file in a new folder needs that folder first.
                        if step["op"] == "createText" {
                            if let Some((parent, _)) =
                                step["path"].as_str().and_then(|p| p.rsplit_once('/'))
                            {
                                let there = steps.iter().any(|s| {
                                    s["op"] == "createFolder" && s["path"] == parent
                                }) || self
                                    .entries(step["place"].as_str().unwrap_or_default())
                                    .iter()
                                    .any(|e| e.folder && plain(&e.name) == plain(parent));
                                if !there && !parent.contains('/') {
                                    steps.push(json!({"op":"createFolder","path":parent,"place":step["place"]}));
                                }
                            }
                        }
                        if !steps.contains(&step) {
                            steps.push(step);
                        }
                    }
                }
                Read::Nothing => {}
                Read::Fail(reason) => return json!({"kind":"fail","reason":reason}),
            }
        }
        // The search brings Spotify up by itself.
        if steps.iter().any(|s| s["op"] == "musicSearch") {
            steps.retain(|s| {
                !(matches!(s["op"].as_str(), Some("openApp" | "windowAction"))
                    && plain(s["app"].as_str().unwrap_or_default()).starts_with("spotif"))
            });
        }
        if steps.is_empty() {
            return json!({"kind":"chat"});
        }
        if steps.len() > MOST {
            return json!({"kind":"fail","reason":"tooMany"});
        }
        // Emptying the bin is the only step that cannot be taken back.
        json!({"kind":if sure {"act"} else {"offer"},"steps":steps})
    }
}

/// Exact words go into the file, a wish for a text is written later.
fn fill(step: &mut Value, text: &str) {
    match text.strip_prefix("WRITE:").map(str::trim) {
        Some(wish) if !wish.is_empty() => step["write"] = json!(wish),
        _ => step["content"] = json!(text),
    }
}

pub(super) fn plan(app: &mut super::App, req: &Value, policy: &Permissions) -> Result<Value> {
    let prompt = req["prompt"].as_str().ok_or("length")?.trim();
    if prompt.is_empty() || prompt.len() > 1600 {
        return Err("length".into());
    }
    let policies = policy.snapshot()?;
    if policies["paused"] == true {
        return Err("permission".into());
    }
    let files = if policies["files"] == "block" {
        Vec::new()
    } else {
        PLACES
            .iter()
            .filter_map(|p| Some((*p, windows::entries(policy, p).ok()?)))
            .collect()
    };
    let recent = req["recent"].as_array().cloned().unwrap_or_default();
    let words = tokens(prompt);
    let text = plain(prompt);
    let runtime = app.load("qwen-fast")?;
    // The older model has half the context. It gets fewer files and examples.
    let wide = runtime.context_size() > 3000;
    let room = if wide { 3200 } else { 700 };
    let rules = if wide {
        RULES.to_owned()
    } else {
        let lines: Vec<_> = RULES.lines().collect();
        let examples = lines.iter().position(|l| *l == "Examples:").unwrap_or(0);
        [&lines[..examples + 3], &lines[lines.len() - 2..]].concat().join("\n")
    };
    let mut question = overview(&files, &recent, &text, &words, room);
    if let Some(name) = req["app"].as_str().filter(|a| !a.is_empty() && a.len() < 200) {
        question += &format!("\nLast app: {name}");
    }
    question += &format!("\nMessage: {prompt}");
    let raw = runtime.ask_once(
        &rules,
        &question.replace("<|", "< |"),
        Some(schema()),
        if wide { 420 } else { 260 },
    )?;
    let raw: Value = serde_json::from_str(raw.trim()).unwrap_or(Value::Null);
    Ok(Reader {
        text,
        words,
        files: &files,
        recent: &recent,
        app: req["app"].as_str().unwrap_or_default(),
    }
    .read(&raw))
}

/// The text for a file the user wants written.
pub(super) fn compose(app: &mut super::App, req: &Value) -> Result<Value> {
    let wish = req["wish"].as_str().filter(|w| w.len() <= 1600).ok_or("length")?;
    let prompt = req["prompt"].as_str().filter(|w| w.len() <= 1600).unwrap_or_default();
    let file = req["file"].as_str().unwrap_or_default();
    let rules = "Write the content of a file for the user. Output only that content: no greeting, no comment about it, no code fence. Use the user's language. Follow the file type: plain text for txt, Markdown for md, rows for csv, working code for code files.";
    let runtime = app.load("qwen-fast")?;
    let limit = runtime.context_size() / 3;
    let text = runtime.ask_once(
        rules,
        &format!("User's message: {prompt}\nFile: {file}\nWrite: {wish}").replace("<|", "< |"),
        None,
        limit,
    )?;
    // A cut text is still useful in a file, the notice about it is not.
    let mut text = text.trim().trim_end_matches(mergen_core::ollama_engine::LIMIT_NOTICE).trim();
    // Small models like to fence code anyway.
    if let Some(inner) = text.strip_prefix("```").and_then(|t| t.strip_suffix("```")) {
        text = inner.split_once('\n').map_or(inner, |(_, body)| body).trim_end();
    }
    if text.is_empty() {
        return Err("operation".into());
    }
    Ok(json!({"content":text}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(name: &str) -> Entry {
        Entry {
            name: name.trim_end_matches('/').into(),
            folder: name.ends_with('/'),
        }
    }

    fn read(prompt: &str, recent: Value, raw: Value) -> Value {
        let files: Files = vec![
            (
                "desktop",
                ["Yeni Dosya.txt", "Yeni Klasör/", "Ödev.docx", "a.txt", "b.txt", "resim.jpg"]
                    .map(entry)
                    .into(),
            ),
            ("downloads", ["film.zip", "setup.exe", "fiş.pdf"].map(entry).into()),
        ];
        let recent = recent.as_array().cloned().unwrap_or_default();
        Reader {
            text: plain(prompt),
            words: tokens(prompt),
            files: &files,
            recent: &recent,
            app: "Spotify",
        }
        .read(&raw)
    }
    fn act(steps: Value) -> Value {
        json!({"kind":"act","steps":steps})
    }

    #[test]
    fn what_the_user_named_runs_and_a_guess_asks() {
        let made = json!([{"path":"Yeni Dosya.txt","place":"desktop","did":"created"}]);
        let delete = act(json!([{"do":"delete","name":"Yeni Dosya.txt","place":"desktop"}]));
        let gone = json!([{"op":"recycleDocument","path":"Yeni Dosya.txt","place":"desktop"}]);
        for prompt in ["masaustunde olusturdugun dosyayi sil", "onu sil", "delete it", "yeni dosyayi sil"] {
            let plan = read(prompt, made.clone(), delete.clone());
            assert_eq!(plan, json!({"kind":"act","steps":gone}), "{prompt}");
        }
        // Nothing in the message points at this file.
        assert_eq!(read("masaustunu toparla", made, delete)["kind"], "offer");
        let odev = act(json!([{"do":"delete","name":"odev","place":"desktop"}]));
        assert_eq!(read("masaustundeki odevi sil", json!([]), odev.clone())["steps"][0]["path"], "Ödev.docx");
        assert_eq!(read("ödvei sil", json!([]), odev)["kind"], "offer");
        let newest = act(json!([{"do":"open","name":"film.zip","place":"downloads"}]));
        assert_eq!(read("son indirdigim dosyayi ac", json!([]), newest)["kind"], "act");
        let folder = act(json!([{"do":"delete","name":"Yeni Klasör/","place":"desktop"}]));
        let plan = read("yeni klasoru icindekilerle sil", json!([]), folder);
        assert_eq!((&plan["kind"], &plan["steps"][0]["folder"]), (&json!("act"), &json!(true)));
        // Not in the listing: the search by name decides.
        let far = act(json!([{"do":"delete","name":"tez.pdf","place":"desktop"}]));
        assert_eq!(read("tez.pdf dosyasini sil", json!([]), far)["steps"], json!([{"op":"recycleDocument","path":"tez.pdf"}]));
    }

    #[test]
    fn groups_need_a_kind_or_an_answer() {
        let txt = act(json!([{"do":"delete","name":"*.txt","place":"desktop"}]));
        let plan = read("masaustundeki tum txt dosyalarini sil", json!([]), txt.clone());
        assert_eq!((plan["kind"].as_str(), plan["steps"].as_array().unwrap().len()), (Some("act"), 3));
        assert_eq!(read("masaustundeki copleri sil", json!([]), txt)["kind"], "offer");
        let all = act(json!([{"do":"delete","name":"*","place":"desktop"}]));
        assert_eq!(read("masaustundeki her seyi sil", json!([]), all)["kind"], "offer");
        let photos = act(json!([{"do":"move","name":"*.jpg","place":"desktop","to":"pictures"}]));
        assert_eq!(
            read("masaüstündeki resimleri resimler klasörüne taşı", json!([]), photos)["steps"],
            json!([{"op":"moveDocument","path":"resim.jpg","place":"desktop","to":"resim.jpg","toPlace":"pictures"}])
        );
        let none = act(json!([{"do":"delete","name":"*.mp4","place":"desktop"}]));
        assert_eq!(read("masaustundeki videolari sil", json!([]), none)["reason"], "nothing");
    }

    #[test]
    fn new_files_apps_and_the_computer() {
        let plan = read(
            "masaustune odev klasoru ac icine notlar koy",
            json!([]),
            act(json!([{"do":"create_file","name":"Ödevler/notlar","place":"desktop","text":"WRITE: ders notu"}])),
        );
        assert_eq!(plan["steps"], json!([
            {"op":"createFolder","path":"Ödevler","place":"desktop"},
            {"op":"createText","path":"Ödevler/notlar.txt","place":"desktop","content":"","write":"ders notu"}]));
        // An answer in the chat was wanted, not a file.
        let poem = act(json!([{"do":"create_file","name":"siir.txt","text":"WRITE: siir"}]));
        assert_eq!(read("bana bir siir yaz", json!([]), poem)["kind"], "chat");
        for (prompt, step, kind) in [
            ("steam i kapat arkada da calismasin", json!({"do":"close_app","name":"steam"}), "act"),
            ("onu kapat", json!({"do":"close_app","name":"Spotify"}), "act"),
            ("muzik dinlemek istiyorum", json!({"do":"open_app","name":"Spotify"}), "offer"),
            ("sesi yariya indir", json!({"do":"volume","value":50}), "act"),
            ("bugun cok yoruldum", json!({"do":"lock"}), "chat"),
            ("ekran parlakligini 50 yap", json!({"do":"brightness","value":50}), "act"),
            ("ekran parlakligini 50 yap", json!({"do":"brightness","value":500}), "chat"),
            ("bilgisayari kapat", json!({"do":"shutdown"}), "act"),
            ("iyi geceler", json!({"do":"shutdown"}), "offer"),
            ("cop kutusunu bosalt", json!({"do":"empty_bin"}), "offer"),
            ("acik olan tum uygulamalari kapat", json!({"do":"close_all"}), "act"),
            ("youtubedan lofi ac", json!({"do":"website","name":"youtube","text":"lofi"}), "act"),
            ("hava nasil", json!({"do":"website","name":"google","text":"hava"}), "chat"),
        ] {
            assert_eq!(read(prompt, json!([]), act(json!([step])))["kind"], kind, "{prompt}");
        }
        // The two requests of 24 December that only typed into Spotify.
        for (prompt, name) in [
            ("Spotifydan Motive Exorcist sarkisini ac", "Motive Exorcist"),
            ("spotify ekranindaki EXORCIST sarkisini baslat", "EXORCIST"),
        ] {
            let typed = act(json!([{"do":"open_app","name":"Spotify"},{"do":"type","name":"Spotify","text":name}]));
            let song = act(json!([{"do":"play_song","text":name}]));
            let wanted = json!({"kind":"act","steps":[{"op":"musicSearch","command":"play","app":"Spotify","content":name}]});
            assert_eq!(read(prompt, json!([]), typed), wanted, "{prompt}");
            assert_eq!(read(prompt, json!([]), song), wanted, "{prompt}");
        }
        let typed = act(json!([{"do":"type","name":"Spotify","text":"lofi"}]));
        assert_eq!(read("spotifya lofi yaz", json!([]), typed)["steps"][0]["op"], "typeText");
        assert_eq!(read("muzik cal", json!([]), act(json!([{"do":"play_song","text":"müzik"}])))["kind"], "chat");
        let bin = act(json!([{"do":"open_app","name":"Recycle Bin"}]));
        assert_eq!(read("ac", json!([]), bin), json!({"kind":"act","steps":[{"op":"openBin"}]}));
        let renamed = act(json!([{"do":"rename","name":"Ödev.docx","place":"desktop","to":"Final"}]));
        assert_eq!(read("odevin adini final yap", json!([]), renamed)["steps"][0]["to"], "Final.docx");
        // Broken or hostile output does nothing.
        for raw in [json!(null), json!("x"), act(json!([])), act(json!([{"do":"format"}])), act(json!([{"do":"lock"},7]))] {
            assert_eq!(read("merhaba", json!([]), raw)["kind"], "chat");
        }
        assert_eq!(read("sil", json!([]), json!({"kind":"ask","question":"Neyi sileyim?"}))["question"], "Neyi sileyim?");
    }

    #[test]
    fn the_overview_fits_and_starts_with_the_named_folder() {
        let files: Files = vec![
            ("desktop", (0..400).map(|i| entry(&format!("dosya {i}.txt"))).collect()),
            ("downloads", vec![entry("setup.exe")]),
        ];
        let text = plain("indirilenlerdeki dosya 399 u sil");
        let shown = overview(&files, &[], &text, &tokens(&text), 900);
        assert!(shown.len() <= 960 && shown.find("downloads").unwrap() < shown.find("desktop").unwrap());
        assert!(shown.contains("dosya 399.txt"));
        assert!(RULES.len() < 5200, "{}", RULES.len());
    }
}
