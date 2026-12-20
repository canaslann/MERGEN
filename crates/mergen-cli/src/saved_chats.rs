use crate::recall::{self, Worker};
use crate::session_input::Command;
use mergen_core::{
    history::{History, Memory, MEMORY_LIMIT},
    lifecycle::{self, Action},
    model_manager::ModelManager,
    ollama_engine::{Conversation, IdleTask},
};
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::mpsc,
    thread,
    time::Duration,
};

// No open database or active ID in private mode, even on startup.
pub struct Chats {
    path: PathBuf,
    pub(crate) store: Option<History>,
    worker: Option<Worker>,
    search_ms: Option<u128>,
    pub(crate) choice: Option<Action>,
}

pub struct Context {
    pub memories: Vec<Memory>,
    pub excerpt: Option<String>,
    pub source: Option<i64>,
    pub action: Action,
    pub local: Option<String>,
}

fn open(path: &Path) -> io::Result<History> {
    fs::create_dir_all(path)?;
    History::open(&path.join("history.sqlite3")).map_err(|err| {
        io::Error::other(format!(
            "Sohbet geçmişi açılamadı. Gizli başlatmak için --gizli kullan. {err}"
        ))
    })
}

fn ask(label: &str) -> io::Result<String> {
    print!("{label}");
    io::stdout().flush()?;
    let mut line = String::new();
    io::stdin().read_line(&mut line)?;
    Ok(line.trim().to_owned())
}

fn show_memories(db: &History) -> io::Result<Vec<Memory>> {
    let mut memories = db.memories().map_err(io::Error::other)?;
    let active = memories.len();
    memories.extend(db.inactive().map_err(io::Error::other)?);
    if memories.is_empty() {
        println!("Henüz kişisel bilgi yok.");
        return Ok(memories);
    }
    let used: usize = memories.iter().map(Memory::size).sum();
    println!("Kişisel hafıza · {used}/{MEMORY_LIMIT} bayt");
    for (i, item) in memories.iter().enumerate() {
        let source = if i >= active {
            "pasif"
        } else if item.automatic {
            "otomatik"
        } else {
            "elle"
        };
        println!(
            "  #{}  {} — {}  ({source})",
            item.id, item.label, item.value
        );
    }
    println!("Otomatik bilgileri konuşarak güncelleyebilirsin. Elle düzenlemek veya silmek için / menüsünü aç.");
    Ok(memories)
}

fn restore_current(db: &mut History, session: &mut Conversation<'_>) -> io::Result<()> {
    if let Some(id) = db.active() {
        session.restore(db.select(id).map_err(io::Error::other)?.unwrap_or_default());
    }
    Ok(())
}

fn analyze(
    db: &mut History,
    session: &Conversation<'_>,
    idle: &IdleTask,
    changed: &mut Vec<String>,
) -> io::Result<()> {
    while !idle.interrupted() {
        let Some((turn, text)) = db.pending().map_err(io::Error::other)? else {
            break;
        };
        let result = session.extract_memories(&text, idle);
        if idle.interrupted() {
            break;
        }
        // Discard malformed replies without blocking every later job.
        let facts = match result {
            Ok(facts) => facts,
            Err(error) => {
                db.complete(turn).map_err(io::Error::other)?;
                return Err(error);
            }
        };
        // A queued multi-clause statement can retract one field and add
        // another. Only retire an exact active value, never a model guess.
        let profile = db.memories().map_err(io::Error::other)?;
        for clause in text.split([',', '.', ';']) {
            if let Action::Inactivate(label, value) = lifecycle::plan(clause.trim(), &profile, None)
            {
                if !facts.iter().any(|(field, _)| *field == label)
                    && db
                        .deactivate_from(&label, &value, Some(turn))
                        .map_err(io::Error::other)?
                {
                    changed.push(label);
                }
            }
        }
        for (label, value) in facts {
            match db.learn_pending(turn, label, &value) {
                Ok(true) => changed.push(label.to_owned()),
                Ok(false) => (),
                Err(error) => {
                    if error.kind() == io::ErrorKind::InvalidInput {
                        db.complete(turn).map_err(io::Error::other)?;
                    }
                    return Err(error);
                }
            }
        }
        db.complete(turn).map_err(io::Error::other)?;
    }
    Ok(())
}

fn memory_status(db: &History) -> io::Result<()> {
    let mode = if db.automatic_enabled().map_err(io::Error::other)? {
        "açık"
    } else {
        "kapalı"
    };
    println!("Otomatik hafıza {mode}.");
    Ok(())
}

fn remember(db: &mut History) -> io::Result<()> {
    println!("Bu bilgi tüm normal sohbetlerde kullanılacak. Kayıtlar şifresizdir. Parola veya gizli anahtar yazma.");
    let label = ask("Başlık (ör. Adım, Yanıt tercihim, Projem) · İptal için Enter > ")?;
    if label.is_empty() {
        return Ok(());
    }
    let mut existing = db.memories().map_err(io::Error::other)?;
    existing.extend(db.inactive().map_err(io::Error::other)?);
    let previous = existing.iter().find(|item| item.matches(&label));
    if let Some(item) = previous {
        println!("Mevcut değer: {}", item.value);
    }
    let value = ask("Hatırlanacak bilgi · İptal için Enter > ")?;
    if value.is_empty() {
        return Ok(());
    }
    if previous.is_some() && ask("Değişikliği onaylamak için evet yaz > ")? != "evet" {
        println!("Bilgi değiştirilmedi.");
        return Ok(());
    }
    match db.remember(&label, &value) {
        Ok(()) => println!("Kişisel hafızaya kaydedildi. /hafıza ile inceleyebilirsin."),
        Err(e) => eprintln!("Bilgi kaydedilemedi. {e}"),
    }
    Ok(())
}

fn forget(db: &mut History) -> io::Result<()> {
    let memories = show_memories(db)?;
    if memories.is_empty() {
        return Ok(());
    }
    let id = ask("Silinecek bilgi numarası · İptal için Enter > ")?
        .trim_start_matches('#')
        .parse::<i64>()
        .ok();
    let Some(item) = memories.iter().find(|item| Some(item.id) == id) else {
        println!("Bilgi seçilmedi.");
        return Ok(());
    };
    if ask(&format!(
        "“{}” kaydını hafızadan kaldırmak için sil yaz > ",
        item.label
    ))? != "sil"
    {
        println!("Silme iptal edildi.");
    } else if db.forget(item.id).map_err(io::Error::other)? {
        println!("Bilgi hafızadan silindi. Önceki mesajlar sohbet dökümünde kaldı.");
    }
    Ok(())
}

fn list(store: &History) -> io::Result<Vec<i64>> {
    let chats = store.list().map_err(io::Error::other)?;
    if chats.is_empty() {
        println!("Henüz kayıtlı sohbet yok.");
    }
    let mut ids = Vec::new();
    for chat in chats {
        let marker = if Some(chat.id) == store.active() {
            ">"
        } else {
            " "
        };
        println!(
            "{marker} #{:<4} {}   {:>3} tur   {}",
            chat.id, chat.updated, chat.count, chat.title
        );
        ids.push(chat.id);
    }
    Ok(ids)
}

fn choose(store: &History) -> io::Result<Option<i64>> {
    let ids = list(store)?;
    if ids.is_empty() {
        return Ok(None);
    }
    let input = ask("Sohbet numarası (vazgeçmek için Enter) > ")?;
    let id = input
        .trim_start_matches('#')
        .parse::<i64>()
        .ok()
        .filter(|id| ids.contains(id));
    if id.is_none() {
        println!("Sohbet seçilmedi.");
    }
    Ok(id)
}

impl Chats {
    pub fn documents(&mut self) -> Option<(&Path, &mut Option<Worker>)> {
        self.store.as_ref()?;
        Some((&self.path, &mut self.worker))
    }

    pub fn prepare(manager: &ModelManager, private: bool) -> io::Result<Self> {
        let path = env::var_os("MERGEN_CHAT_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| manager.registry_path().with_file_name("sohbetler"));
        let store = if private { None } else { Some(open(&path)?) };
        let worker = if private {
            None
        } else {
            Worker::start().and_then(|mut w| w.attach(&path).ok().map(|_| w))
        };
        Ok(Self {
            path,
            store,
            worker,
            search_ms: None,
            choice: None,
        })
    }

    pub fn resume(&mut self, session: &mut Conversation<'_>) -> io::Result<()> {
        if let Some(db) = &mut self.store {
            if let Some(id) = db.active() {
                let turns = db
                    .select(id)
                    .map_err(io::Error::other)?
                    .ok_or_else(|| io::Error::other("Son sohbet bulunamadı."))?;
                session.restore(turns);
                println!(
                    "Sohbet #{id} açıldı. Son {} tur bağlamda. Mesajlar için /oku.",
                    session.turns()
                );
            }
        }
        self.status();
        Ok(())
    }

    pub fn is_private(&self) -> bool {
        self.store.is_none()
    }

    // Lend the connection to the worker only while waiting at the prompt.
    // No concurrent SQLite writers, model calls or printing over user input.
    pub fn read(&mut self, session: &mut Conversation<'_>, line: &mut String) -> io::Result<bool> {
        if let Some(worker) = &mut self.worker {
            let _ = worker.idle(true);
        }
        let result = self.read_with_capture(session, line);
        if let Some(worker) = &mut self.worker {
            let _ = worker.idle(false);
        }
        result
    }

    fn read_with_capture(
        &mut self,
        session: &mut Conversation<'_>,
        line: &mut String,
    ) -> io::Result<bool> {
        let Some(db) = &mut self.store else {
            return crate::session_input::read_line(line);
        };
        if db.pending().map_err(io::Error::other)?.is_none() {
            return crate::session_input::read_line(line);
        }
        let idle = IdleTask::default();
        let (stop, wait) = mpsc::channel();
        let mut changed = Vec::new();
        let (input, outcome) = thread::scope(|scope| {
            let work = scope.spawn({
                let (db, session, idle, changed) = (&mut *db, &*session, &idle, &mut changed);
                move || {
                    if wait.recv_timeout(Duration::from_millis(400)).is_ok() {
                        return Ok(());
                    }
                    analyze(db, session, idle, changed)
                }
            });
            let input = crate::session_input::read_line(line);
            idle.interrupt();
            let _ = stop.send(());
            (input, work.join().unwrap())
        });
        if let Err(err) = outcome {
            eprintln!("Arka planda hafıza işlemi tamamlanamadı. {err}");
        }
        if !changed.is_empty() {
            restore_current(db, session)?;
            if !matches!(
                crate::session_input::parse(line.trim()),
                Some(Command::Private | Command::Exit)
            ) {
                changed.sort();
                changed.dedup();
                println!("  Hafıza güncellendi · {}", changed.join(", "));
            }
        }
        input
    }

    pub fn finish(&mut self, session: &Conversation<'_>) {
        let Some(db) = &mut self.store else { return };
        if !matches!(db.pending(), Ok(Some(_))) {
            return;
        }
        // Briefly drain fast piped sessions. Leftovers survive in SQLite.
        let idle = IdleTask::default();
        let (done, wait) = mpsc::channel();
        thread::scope(|scope| {
            scope.spawn(|| {
                if let Err(err) = analyze(db, session, &idle, &mut Vec::new()) {
                    eprintln!("Hafıza işlemi tamamlanamadı. {err}");
                }
                let _ = done.send(());
            });
            if wait.recv_timeout(Duration::from_secs(3)).is_err() {
                idle.interrupt();
            }
        });
    }

    // Resolve each turn afresh so edits, deletion and private mode take effect
    // before the next model request without retaining a separate profile cache.
    fn query(&mut self, request: Value) -> Value {
        if let Some(worker) = &mut self.worker {
            let start = std::time::Instant::now();
            match worker.query(request) {
                Ok(response) => {
                    self.search_ms = Some(start.elapsed().as_millis());
                    return response;
                }
                Err(err) => {
                    eprintln!("Arama kullanılamıyor. Sohbet devam ediyor. {err}");
                    self.worker = None;
                }
            }
        }
        Value::Null
    }

    pub fn context(&mut self, text: &str, recent: usize, retain: bool) -> io::Result<Context> {
        self.search_ms = None;
        let choice = self.choice.take();
        let empty = Context {
            memories: Vec::new(),
            excerpt: None,
            source: None,
            action: Action::Skip,
            local: None,
        };
        let Some(db) = self.store.as_ref().filter(|_| retain) else {
            return Ok(empty);
        };
        let mut memories = db.memories().map_err(io::Error::other)?;
        let action = if db.automatic_enabled().map_err(io::Error::other)? {
            lifecycle::plan(text, &memories, choice.as_ref())
        } else {
            Action::Skip
        };
        if let Action::Clarify { old, new, english } = &action {
            let question = if *english {
                format!("Does {new} replace {old}, or are you working on both?")
            } else {
                format!("{new}, {old} projesinin yerini mi alıyor, yoksa ikisi de devam mı ediyor?")
            };
            return Ok(Context {
                local: Some(question),
                action,
                ..empty
            });
        }
        if let Action::Set(label, _) = &action {
            memories.retain(|m| !m.automatic || !m.matches(label));
        }
        if let Action::Inactivate(label, _) = &action {
            memories.retain(|m| !m.matches(label));
        }
        let budget = 1504usize.saturating_sub(text.len() + 190).min(512);
        let large = memories
            .iter()
            .map(|m| m.profile_label().len() + m.value.len() + 5)
            .sum::<usize>()
            > budget;
        let active = db.active();
        let summary = recall::summary_requested(text);
        let explicit = recall::archive_question(text);
        let archive = matches!(action, Action::Skip | Action::Analyze)
            && text.len() < 900
            && (summary || explicit || recall::may_recall(text));
        let mut result = Value::Null;
        if archive || large {
            let profile: Vec<_> = memories
                .iter()
                .filter(|_| large)
                .map(|m| json!([m.id, format!("{}: {}", m.label, m.value)]))
                .collect();
            result = self.query(json!({"query":text,"archive":archive,"summary":summary,
                "explicit":explicit,"active":active,"recent":recent,"profile":profile}));
        }
        let mut excerpt = String::new();
        let mut source = None;
        let space = 1504usize
            .saturating_sub(text.len() + 360)
            .min(if summary { 700 } else { 380 });
        if let Some(hits) = result["hits"].as_array() {
            for hit in hits {
                if let Some(part) = hit["text"].as_str() {
                    let role = if hit["role"] == 0 {
                        "User"
                    } else {
                        "Assistant"
                    };
                    let limit = if summary { 125 } else { space };
                    let part = part.replace("<|", "< |");
                    let end = part
                        .char_indices()
                        .map(|(i, _)| i)
                        .find(|i| *i >= limit)
                        .unwrap_or(part.len());
                    // Mark likely proper nouns in summaries so the model can
                    // copy their spelling even when changing languages.
                    let mut quoted = String::new();
                    for (i, word) in part[..end].split_whitespace().enumerate() {
                        if i > 0 {
                            quoted.push(' ');
                        }
                        if summary
                            && i > 0
                            && word.starts_with(char::is_uppercase)
                            && word.chars().skip(1).any(char::is_lowercase)
                        {
                            quoted.push_str(&format!("`{word}`"));
                        } else {
                            quoted.push_str(word);
                        }
                    }
                    let piece = format!("{role}: {quoted}\n");
                    if piece.len() + excerpt.len() <= space + 16 {
                        excerpt.push_str(&piece);
                        source = hit["chat"].as_i64();
                    }
                }
            }
        }
        let available = if excerpt.is_empty() {
            budget
        } else {
            budget.min(1504usize.saturating_sub(text.len() + excerpt.len() + 360))
        };
        Ok(Context {
            memories: recall::select(memories, &result["profile"], available),
            excerpt: (!excerpt.is_empty()).then_some(excerpt),
            source,
            action,
            local: None,
        })
    }

    pub fn status(&self) {
        match &self.store {
            None => {
                println!("Gizli sohbet · Kişisel hafıza kapalı. Mesajlar kaydedilmiyor. Dönmek için “Gizli moddan çık” yaz.")
            }
            Some(db) => {
                let name = db
                    .active()
                    .map(|id| format!("Sohbet #{id}"))
                    .unwrap_or_else(|| "Yeni sohbet".into());
                println!("{name} · Bu bilgisayara kaydediliyor.");
                if self.worker.is_some() {
                    println!("TR/EN · Geçmişten ilgili bilgileri otomatik bulurum.");
                    if let Some(ms) = self.search_ms {
                        println!("Son arama: {ms} ms");
                    }
                } else {
                    println!("Anlam araması kapalı. Yerel sohbet devam ediyor.");
                }
                if let Err(err) = memory_status(db) {
                    eprintln!("Hafıza ayarı okunamadı. {err}");
                }
            }
        }
    }

    pub fn save(&mut self, session: &mut Conversation<'_>, action: Action) -> io::Result<()> {
        self.save_with_metrics(session, action, None)
    }

    pub fn save_with_metrics(
        &mut self,
        session: &mut Conversation<'_>,
        action: Action,
        metrics: Option<&str>,
    ) -> io::Result<()> {
        if let Some(db) = &mut self.store {
            let turn = session
                .last_turn()
                .ok_or_else(|| io::Error::other("Yanıt bulunamadı."))?;
            if let Err(error) = db.append_chat(turn, matches!(action, Action::Analyze), metrics) {
                eprintln!("Son tur kaydedilemedi. Boş bir gizli sohbete geçildi. {error}");
                self.store = None;
                self.worker = None;
                session.clear();
            } else {
                if let Some(worker) = &mut self.worker {
                    if worker.index().is_err() {
                        self.worker = None;
                        eprintln!("Arama devre dışı. Python ve ONNX kurulumunu kontrol et.");
                    }
                }
                match action {
                    Action::Clarify { .. } => self.choice = Some(action),
                    Action::Set(label, value) => match db.learn_from_last(label, &value) {
                        Ok(true) => {
                            restore_current(db, session)?;
                            println!("  Hafıza güncellendi · {label}");
                        }
                        Ok(false) => (),
                        Err(err) => eprintln!("Otomatik hafıza bu turda tamamlanamadı. {err}"),
                    },
                    Action::Inactivate(label, value)
                        if db.deactivate(&label, &value).map_err(io::Error::other)? =>
                    {
                        restore_current(db, session)?;
                        println!("  Bilgi pasife alındı · {label}");
                    }
                    _ => (),
                }
            }
        }
        Ok(())
    }

    // True means the active conversation changed, so timing data must reset.
    pub fn handle(&mut self, command: Command, session: &mut Conversation<'_>) -> io::Result<bool> {
        self.choice = None;
        match command {
            Command::Private => {
                if self.is_private() {
                    println!("Zaten gizli moddasın. Yeni gizli sohbet için /temizle.");
                    return Ok(false);
                }
                self.store = None;
                self.worker = None;
                self.search_ms = None;
                session.clear();
                self.status();
                return Ok(true);
            }
            Command::LeavePrivate if !self.is_private() => {
                println!("Zaten kayıtlı moddasın.");
                return Ok(false);
            }
            Command::New | Command::LeavePrivate => {
                let mut db = open(&self.path)?;
                db.new_chat().map_err(io::Error::other)?;
                self.store = Some(db);
                self.search_ms = None;
                if self.worker.is_none() {
                    self.worker = Worker::start();
                    if let Some(w) = &mut self.worker {
                        if w.attach(&self.path).is_err() {
                            self.worker = None;
                        }
                    }
                }
                session.clear();
                self.status();
                return Ok(true);
            }
            Command::Clear if self.is_private() => {
                session.clear();
                println!("Gizli sohbet temizlendi.");
                return Ok(true);
            }
            _ => {}
        }
        let Some(db) = &mut self.store else {
            println!("Gizli modda kayıtlı sohbetler ve kişisel hafıza kapalı. Dönmek için “Gizli moddan çık” yaz.");
            return Ok(false);
        };
        match command {
            Command::Automatic => {
                let enable = !db.automatic_enabled().map_err(io::Error::other)?;
                db.set_automatic(enable).map_err(io::Error::other)?;
                memory_status(db)?;
                if !enable {
                    println!("Yeni bilgiler otomatik eklenmeyecek. Mevcut kayıtlar ve sohbet geçmişi korunur.");
                }
            }
            Command::Remember => {
                remember(db)?;
                restore_current(db, session)?;
            }
            Command::Memories => {
                show_memories(db)?;
            }
            Command::Forget => {
                forget(db)?;
                restore_current(db, session)?;
            }
            Command::List => {
                list(db)?;
            }
            Command::Transcript => {
                if db.active().is_none() {
                    println!("Bu sohbette henüz mesaj yok.");
                }
                db.transcript(|user, answer| println!("Sen     > {user}\nMERGEN  > {answer}\n"))
                    .map_err(io::Error::other)?;
            }
            Command::Open => {
                if let Some(id) = choose(db)? {
                    if let Some(turns) = db.select(id).map_err(io::Error::other)? {
                        session.restore(turns);
                        println!("Sohbet #{id} açıldı. Mesajlar için /oku.");
                        return Ok(true);
                    }
                }
            }
            Command::Clear | Command::Delete => {
                let selection = if command == Command::Clear {
                    db.active()
                } else {
                    choose(db)?
                };
                let Some(id) = selection else {
                    if command == Command::Clear {
                        println!("Bu sohbet zaten boş.");
                    }
                    return Ok(false);
                };
                let confirmation = ask(&format!(
                    "Sohbet #{id} ve tüm mesajları kalıcı olarak silinsin mi? Onay için sil yaz > "
                ))?;
                if confirmation != "sil" {
                    println!("Silme iptal edildi.");
                    return Ok(false);
                }
                let current = db.active() == Some(id);
                if db.delete(id).map_err(io::Error::other)? {
                    println!("Sohbet #{id} silindi.");
                    if current {
                        session.clear();
                        return Ok(true);
                    }
                }
            }
            _ => unreachable!("command already handled"),
        }
        Ok(false)
    }
}
