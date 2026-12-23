//! Local transcripts. A row always contains a complete user/assistant pair.
use crate::auto_memory::{
    asks_about, corrects_name, identity, items, mentions, reconcile, states, states_any,
};
use rusqlite::{params, Connection, ErrorCode, OptionalExtension, Result};
use std::{
    collections::VecDeque,
    path::{Path, PathBuf},
    time::Duration,
};

#[derive(Clone, Debug, PartialEq)]
pub struct Turn {
    pub prompt: String,
    pub answer: String,
    pub tokens: usize,
}

/// A saved turn on its way back into the live context.
#[derive(Clone, Debug)]
pub struct Past {
    pub turn: Turn,
    /// Text the app wrote about an action. The model never said it.
    pub action: bool,
    /// Whether the action worked, when the interface recorded it.
    pub ok: Option<bool>,
}

impl From<Turn> for Past {
    fn from(turn: Turn) -> Self {
        Self {
            turn,
            action: false,
            ok: None,
        }
    }
}

impl std::ops::Deref for Past {
    type Target = Turn;
    fn deref(&self) -> &Turn {
        &self.turn
    }
}

impl PartialEq<Turn> for Past {
    fn eq(&self, other: &Turn) -> bool {
        &self.turn == other
    }
}

/// One earlier exchange found by date or topic.
#[derive(Debug, PartialEq)]
pub struct Earlier {
    pub chat: i64,
    pub when: String,
    pub prompt: String,
    pub answer: String,
    pub action: bool,
}

/// Web turns are ordinary history. Actions stay out of semantic search, and
/// attachments out of everything except their own chat. Lists and removals of
/// memories repeat values that may be out of date, so no model sees them again.
fn kind(details: &str) -> &'static str {
    let details: serde_json::Value = serde_json::from_str(details).unwrap_or_default();
    if matches!(details["memory"].as_str(), Some("list" | "forget")) {
        "memory"
    } else if details["windows"] == true {
        "action"
    } else if details["web"].is_object() && !details["files"].is_array() {
        "web"
    } else {
        "file"
    }
}

const VERSION: i64 = 1;
/// Seconds to wait before each further try of a failed extraction.
const BACKOFF: [i64; 4] = [30, 120, 600, 3600];
/// Turns kept in memory while the disk refuses them.
const UNSAVED_LIMIT: usize = 50;
const BUSY: Duration = Duration::from_millis(if cfg!(test) { 40 } else { 5000 });

pub struct Summary {
    pub id: i64,
    pub title: String,
    pub updated: String,
    pub count: i64,
}

pub const MEMORY_LIMIT: usize = 16 * 1024;

// A later correction or deletion must win over any interrupted older job,
// including after a restart. Store only references, never extra prompt text.
fn supersede(db: &Connection, label: &str, before: Option<i64>) -> Result<()> {
    db.execute(
        "INSERT OR IGNORE INTO memory_blocked
        SELECT turn_id,?1 FROM memory_pending WHERE ?2 IS NULL OR turn_id < ?2",
        params![key(label), before],
    )?;
    Ok(())
}

#[derive(Clone, Debug, PartialEq)]
pub struct Memory {
    pub id: i64,
    pub label: String,
    pub value: String,
    pub automatic: bool,
    /// Capped confirmations and recency bonus, derived from surviving turns.
    pub strength: u8,
}

// Keep stale evidence out of the live context and recall: the turns a value
// was learned from, the user's own statements of it, and answers that only
// repeated it. The transcript is never modified, and restore() undoes this.
fn retire(
    db: &Connection,
    id: i64,
    label: &str,
    old: &[String],
    kept: &[String],
    source: Option<i64>,
) -> Result<()> {
    let mut found: Vec<(i64, &String)> = Vec::new();
    {
        let mut query = db.prepare(
            "SELECT id,prompt FROM turns JOIN memory_evidence ON turn_id=id WHERE memory_id=?",
        )?;
        let mut rows = query.query([id])?;
        while let Some(row) = rows.next()? {
            let (turn, prompt): (i64, String) = (row.get(0)?, row.get(1)?);
            // Evidence for a list may belong to an item that stays.
            let item = old.iter().find(|item| mentions(&prompt, item)).or_else(|| {
                old.first()
                    .filter(|_| !kept.iter().any(|item| mentions(&prompt, item)))
            });
            found.extend(item.map(|item| (turn, item)));
        }
        let mut query = db.prepare(
            "SELECT id,prompt,answer FROM turns WHERE NOT EXISTS
            (SELECT 1 FROM turn_kinds WHERE turn_id=turns.id)",
        )?;
        let mut rows = query.query([])?;
        while let Some(row) = rows.next()? {
            let prompt = row.get_ref(1)?.as_str()?;
            let answer = row.get_ref(2)?.as_str()?;
            for item in old {
                if states(label, item, prompt)
                    || asks_about(label, prompt) && mentions(answer, item)
                {
                    found.push((row.get(0)?, item));
                }
            }
        }
    }
    for (turn, item) in found {
        // "Rust yerine Go kullanıyorum" is also the evidence for Go.
        if Some(turn) == source {
            continue;
        }
        db.execute(
            "INSERT OR IGNORE INTO turn_retired VALUES(?,?,?)",
            params![turn, key(label), identity(label, item)],
        )?;
        db.execute("INSERT OR IGNORE INTO recall_hidden VALUES(?)", [turn])?;
        db.execute(
            "DELETE FROM memory_evidence WHERE memory_id=? AND turn_id=?",
            [id, turn],
        )?;
    }
    Ok(())
}

/// A value is true again, so its statements return to context and recall.
fn restore(db: &Connection, label: &str, values: &[String]) -> Result<()> {
    let mut back: Vec<i64> = Vec::new();
    for value in values {
        let found = db
            .prepare(
                "DELETE FROM turn_retired WHERE label_key=? AND value_key=? RETURNING turn_id",
            )?
            .query_map(params![key(label), identity(label, value)], |r| r.get(0))?
            .collect::<Result<Vec<i64>>>()?;
        back.extend(found);
        // Turns hidden by older versions have no recorded reason.
        let unknown = db
            .prepare(
                "SELECT id,prompt FROM turns JOIN turn_retired ON turn_id=id WHERE label_key=''",
            )?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<Vec<(i64, String)>>>()?;
        for (turn, prompt) in unknown {
            if states(label, value, &prompt) {
                db.execute(
                    "DELETE FROM turn_retired WHERE turn_id=? AND label_key=''",
                    [turn],
                )?;
                back.push(turn);
            }
        }
    }
    back.sort_unstable();
    back.dedup();
    for turn in back {
        unhide(db, turn)?;
    }
    Ok(())
}

fn unhide(db: &Connection, turn: i64) -> Result<()> {
    let shown = db.execute(
        "DELETE FROM recall_hidden WHERE turn_id=?1
        AND NOT EXISTS (SELECT 1 FROM turn_retired WHERE turn_id=?1)
        AND NOT EXISTS (SELECT 1 FROM turn_kinds WHERE turn_id=?1 AND kind<>'web')",
        [turn],
    )?;
    // The recall worker owns this table and may never have run.
    if shown != 0 && has_table(db, "recall_dirty")? {
        db.execute(
            "INSERT OR IGNORE INTO recall_dirty SELECT chat_id,id/24 FROM turns WHERE id=?",
            [turn],
        )?;
    }
    Ok(())
}

fn has_table(db: &Connection, name: &str) -> Result<bool> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?)",
        [name],
        |r| r.get(0),
    )
}

/// The one copy made before old hidden turns are reconsidered.
pub fn backup_path(path: &Path) -> PathBuf {
    path.with_extension("backup.sqlite3")
}

fn back_up(db: &Connection, path: &Path) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let target = backup_path(path);
    let part = path.with_extension("backup.part");
    let _ = std::fs::remove_file(&part);
    db.execute("VACUUM INTO ?", [part.to_str().ok_or("path")?])?;
    std::fs::rename(part, target)?;
    Ok(())
}

/// Older versions hid every turn that contained a replaced value and kept no
/// reason. Runs once, inside the caller's transaction.
fn recover(db: &Connection) -> Result<()> {
    let rows = db
        .prepare("SELECT turn_id,details FROM chat_sources")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<Vec<(i64, String)>>>()?;
    for (turn, details) in rows {
        let hidden: bool = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM recall_hidden WHERE turn_id=?)",
            [turn],
            |r| r.get(0),
        )?;
        let kind = kind(&details);
        // Ordinary replies have details too. Attachments were always hidden.
        if kind == "file" && !(hidden && details.contains("\"files\"")) {
            continue;
        }
        db.execute(
            "INSERT OR IGNORE INTO turn_kinds VALUES(?,?)",
            params![turn, kind],
        )?;
        // Before context_turns existed, these also vanished from their own
        // chat. A command or web question never states a personal fact.
        db.execute("INSERT OR IGNORE INTO context_turns VALUES(?)", [turn])?;
        if kind == "web" {
            unhide(db, turn)?;
        } else {
            db.execute("INSERT OR IGNORE INTO recall_hidden VALUES(?)", [turn])?;
        }
    }
    let known = db
        .prepare(
            "SELECT label,value,NOT EXISTS(SELECT 1 FROM memory_inactive WHERE memory_id=id)
            FROM memories",
        )?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<Vec<(String, String, bool)>>>()?;
    let hidden = db
        .prepare(
            "SELECT id,prompt FROM turns JOIN recall_hidden ON turn_id=id WHERE NOT EXISTS
            (SELECT 1 FROM context_turns WHERE turn_id=id)",
        )?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<Vec<(i64, String)>>>()?;
    for (turn, prompt) in hidden {
        // Stale only if the user stated or asked for a fact, and not one that
        // is still true.
        let labels = known.iter().map(|(label, _, _)| label.as_str());
        let current = known.iter().any(|(label, value, active)| {
            *active
                && items(label, value)
                    .iter()
                    .any(|item| states(label, item, &prompt))
        });
        if states_any(labels, &prompt) && !current {
            db.execute("INSERT OR IGNORE INTO turn_retired VALUES(?,'','')", [turn])?;
        } else {
            unhide(db, turn)?;
        }
    }
    Ok(())
}

fn key(label: &str) -> String {
    label
        .trim()
        .replace('İ', "i")
        .replace('I', "ı")
        .to_lowercase()
}

impl Memory {
    pub fn profile_label(&self) -> &str {
        match key(&self.label).as_str() {
            "adım" | "isim" | "ismim" => "Kullanıcının adı",
            "hitap tercihim" => "Kullanıcıya hitap şekli",
            "projem" => "Kullanıcının projesi",
            "işverenim" => "Kullanıcının çalıştığı kurum",
            "mesleğim" => "Kullanıcının mesleği",
            "yanıt dilim" => "Kullanıcının tercih ettiği yanıt dili",
            "yanıt tercihim" => "Kullanıcının tercih ettiği yanıt tarzı",
            "kullandığım araçlar" => "Kullanıcının kullandığı programlama dilleri ve araçlar",
            "ilgi alanım" => "Kullanıcının ilgi alanı",
            "uzun vadeli hedefim" => "Kullanıcının uzun vadeli hedefi",
            "eğitimim" => "Kullanıcının okuduğu bölüm veya okul",
            "önemli tarihlerim" => "Kullanıcının önemli tarihleri",
            "sevdiklerim" => "Kullanıcının sevdiği şeyler",
            "yakınlarım" => "Kullanıcının yakınları",
            _ => &self.label,
        }
    }

    /// How the user wants to be addressed.
    pub fn is_address(&self) -> bool {
        key(&self.label) == "hitap tercihim"
    }

    pub fn matches(&self, label: &str) -> bool {
        key(&self.label) == key(label)
    }

    pub fn size(&self) -> usize {
        self.label.len() + self.value.len() + 4
    }
}

struct Unsaved {
    chat: Option<i64>,
    turn: Turn,
    queue: bool,
    details: Option<String>,
    files: Vec<(String, String)>,
    document: bool,
}

pub struct History {
    db: Connection,
    active: Option<i64>,
    path: PathBuf,
    /// Complete turns the disk refused, oldest first. Saved with the next one.
    unsaved: VecDeque<Unsaved>,
}

impl History {
    pub fn open(path: &Path) -> Result<Self> {
        let mut db = Connection::open(path)?;
        db.busy_timeout(BUSY)?;
        let version =
            |db: &Connection| db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0));
        let old = version(&db)? < VERSION;
        // Copy the file before anything touches it. Without a copy, leave the
        // old marks alone and try again next time.
        let mut safe = true;
        if old && has_table(&db, "turns")? {
            if let Err(error) = back_up(&db, path) {
                eprintln!("Sohbet geçmişi yedeklenemedi, eski kayıtlar düzeltilmedi. {error}");
                safe = false;
            }
        }
        db.execute_batch(
            "PRAGMA foreign_keys = ON;
             PRAGMA secure_delete = ON;
             BEGIN IMMEDIATE;
             CREATE TABLE IF NOT EXISTS memories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                label_key TEXT NOT NULL UNIQUE,
                label TEXT NOT NULL,
                value TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS auto_memories (
                memory_id INTEGER PRIMARY KEY REFERENCES memories(id) ON DELETE CASCADE
             );
             CREATE TABLE IF NOT EXISTS memory_settings (
                singleton INTEGER PRIMARY KEY CHECK(singleton=1),
                enabled INTEGER NOT NULL CHECK(enabled IN (0,1))
             );
             INSERT OR IGNORE INTO memory_settings VALUES(1,1);
             CREATE TABLE IF NOT EXISTS chats (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS turns (
                id INTEGER PRIMARY KEY,
                chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
                prompt TEXT NOT NULL CHECK(length(prompt)>0),
                answer TEXT NOT NULL CHECK(length(answer)>0),
                tokens INTEGER NOT NULL CHECK(tokens BETWEEN 0 AND 512),
                created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
             );
             CREATE INDEX IF NOT EXISTS chat_order ON turns(chat_id,id);
             CREATE TABLE IF NOT EXISTS recall_v1 (
                turn_id INTEGER NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
                role INTEGER NOT NULL, part INTEGER NOT NULL,
                excerpt TEXT NOT NULL, embedding BLOB NOT NULL CHECK(length(embedding)=768),
                PRIMARY KEY(turn_id,role,part)
             ) WITHOUT ROWID;
             CREATE TABLE IF NOT EXISTS recall_hidden (
                turn_id INTEGER PRIMARY KEY REFERENCES turns(id) ON DELETE CASCADE
             );
             -- Web, file and Windows turns stay out of cross-chat recall
             -- but remain part of their own conversation.
             CREATE TABLE IF NOT EXISTS context_turns (
                turn_id INTEGER PRIMARY KEY REFERENCES turns(id) ON DELETE CASCADE
             );
             -- Why a turn is treated differently, and which retired fact hid it.
             CREATE TABLE IF NOT EXISTS turn_kinds (
                turn_id INTEGER PRIMARY KEY REFERENCES turns(id) ON DELETE CASCADE,
                kind TEXT NOT NULL CHECK(kind IN ('web','action','file','memory'))
             );
             CREATE TABLE IF NOT EXISTS turn_retired (
                turn_id INTEGER NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
                label_key TEXT NOT NULL, value_key TEXT NOT NULL,
                PRIMARY KEY(turn_id,label_key,value_key)
             ) WITHOUT ROWID;
             CREATE TABLE IF NOT EXISTS chat_files (
                 chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
                 file_key TEXT NOT NULL, snapshot TEXT NOT NULL,
                 PRIMARY KEY(chat_id,file_key)
             ) WITHOUT ROWID;
             CREATE TABLE IF NOT EXISTS chat_sources (
                 turn_id INTEGER PRIMARY KEY REFERENCES turns(id) ON DELETE CASCADE,
                 details TEXT NOT NULL
             );
             DROP TRIGGER IF EXISTS suppress_old_memory;
             DROP TRIGGER IF EXISTS suppress_deleted_memory;
             CREATE TABLE IF NOT EXISTS memory_evidence (
                memory_id INTEGER NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
                turn_id INTEGER NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
                PRIMARY KEY(memory_id, turn_id)
             ) WITHOUT ROWID;
             CREATE INDEX IF NOT EXISTS evidence_turn ON memory_evidence(turn_id);
             CREATE TABLE IF NOT EXISTS memory_pending(
                turn_id INTEGER PRIMARY KEY REFERENCES turns(id) ON DELETE CASCADE
             );
             CREATE TABLE IF NOT EXISTS memory_retry(
                turn_id INTEGER PRIMARY KEY REFERENCES memory_pending(turn_id) ON DELETE CASCADE,
                tries INTEGER NOT NULL, after INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS memory_blocked(
                turn_id INTEGER NOT NULL REFERENCES memory_pending(turn_id) ON DELETE CASCADE,
                label_key TEXT NOT NULL, PRIMARY KEY(turn_id,label_key)
             ) WITHOUT ROWID;
             CREATE TABLE IF NOT EXISTS memory_inactive(
                memory_id INTEGER PRIMARY KEY REFERENCES memories(id) ON DELETE CASCADE
             );
             CREATE TABLE IF NOT EXISTS selection (
                singleton INTEGER PRIMARY KEY CHECK(singleton=1),
                chat_id INTEGER REFERENCES chats(id) ON DELETE SET NULL
             );
             INSERT OR IGNORE INTO selection(singleton) VALUES(1);
             COMMIT;",
        )?;
        if old && safe {
            let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            // Another session may have finished this in the meantime.
            if version(&tx)? < VERSION {
                recover(&tx)?;
                tx.pragma_update(None, "user_version", VERSION)?;
            }
            tx.commit()?;
        }
        let active = db.query_row("SELECT chat_id FROM selection WHERE singleton=1", [], |r| {
            r.get(0)
        })?;
        Ok(Self {
            db,
            active,
            path: path.to_owned(),
            unsaved: VecDeque::new(),
        })
    }

    pub fn memories(&self) -> Result<Vec<Memory>> {
        let mut stmt = self.db.prepare(
            "SELECT id,label,value,memory_id IS NOT NULL,
                (SELECT min(4,count(*)) + CASE WHEN max(turn_id) >=
                    (SELECT max(id) FROM turns)-32 THEN 2 ELSE 0 END
                 FROM memory_evidence e WHERE e.memory_id=memories.id) FROM memories
                      LEFT JOIN auto_memories ON memory_id=id
                      WHERE NOT EXISTS (SELECT 1 FROM memory_inactive i WHERE i.memory_id=memories.id)
                      ORDER BY id",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(Memory {
                id: r.get(0)?,
                label: r.get(1)?,
                value: r.get(2)?,
                automatic: r.get(3)?,
                strength: r.get(4)?,
            })
        })?;
        rows.collect()
    }

    pub fn remember(&mut self, label: &str, value: &str) -> std::io::Result<()> {
        self.write_memory(label, value, false, None).map(|_| ())
    }

    pub fn automatic_enabled(&self) -> Result<bool> {
        self.db.query_row(
            "SELECT enabled FROM memory_settings WHERE singleton=1",
            [],
            |r| r.get(0),
        )
    }

    pub fn set_automatic(&mut self, enabled: bool) -> Result<()> {
        let tx = self.db.transaction()?;
        tx.execute(
            "UPDATE memory_settings SET enabled=? WHERE singleton=1",
            [enabled],
        )?;
        if !enabled {
            tx.execute("DELETE FROM memory_pending", [])?;
        }
        tx.commit()
    }

    pub fn pending(&self) -> Result<Option<(i64, String)>> {
        self.db.query_row("SELECT p.turn_id,t.prompt FROM memory_pending p
            JOIN turns t ON t.id=p.turn_id WHERE (SELECT enabled FROM memory_settings WHERE singleton=1)
            AND NOT EXISTS (SELECT 1 FROM memory_retry r WHERE r.turn_id=p.turn_id
                AND r.after > CAST(strftime('%s','now') AS INTEGER))
            ORDER BY p.turn_id LIMIT 1",[],|r| Ok((r.get(0)?,r.get(1)?))).optional()
    }

    /// The model could not be reached. Try this job again later, but not
    /// forever. Survives restarts.
    pub fn postpone(&mut self, turn: i64) -> Result<()> {
        let tries: usize = self
            .db
            .query_row(
                "SELECT tries FROM memory_retry WHERE turn_id=?",
                [turn],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or(0);
        let Some(wait) = BACKOFF.get(tries) else {
            return self.complete(turn);
        };
        self.db.execute(
            "INSERT INTO memory_retry SELECT turn_id,?2,CAST(strftime('%s','now') AS INTEGER)+?3
            FROM memory_pending WHERE turn_id=?1
            ON CONFLICT(turn_id) DO UPDATE SET tries=excluded.tries,after=excluded.after",
            params![turn, tries + 1, wait],
        )?;
        Ok(())
    }

    pub fn complete(&mut self, turn: i64) -> Result<()> {
        self.db
            .execute("DELETE FROM memory_pending WHERE turn_id=?", [turn])?;
        Ok(())
    }

    pub fn learn_pending(&mut self, turn: i64, label: &str, value: &str) -> std::io::Result<bool> {
        let prompt = self.db.query_row("SELECT prompt FROM turns JOIN memory_pending p ON p.turn_id=id
            WHERE id=?1 AND NOT EXISTS(SELECT 1 FROM memory_blocked WHERE turn_id=?1 AND label_key=?2)",
            params![turn,key(label)], |r|r.get::<_,String>(0)).optional().map_err(std::io::Error::other)?;
        let Some(prompt) = prompt else {
            return Ok(false);
        };
        // The extractor may misread a sentence. Only a clear correction or an
        // answered question replaces a name that is already known.
        if label == "Adım" && !corrects_name(&prompt) {
            let known = self
                .memories()
                .map_err(std::io::Error::other)?
                .into_iter()
                .find(|m| m.label == label);
            if known.is_some_and(|m| identity(label, &m.value) != identity(label, value)) {
                return Ok(false);
            }
        }
        self.write_memory(label, value, true, Some((turn, prompt)))
    }

    pub fn deactivate(&mut self, label: &str, value: &str) -> Result<bool> {
        self.deactivate_from(label, value, None)
    }

    pub fn deactivate_from(
        &mut self,
        label: &str,
        value: &str,
        source: Option<i64>,
    ) -> Result<bool> {
        let tx = self.db.transaction()?;
        if let Some(turn) = source {
            if !tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM memory_pending p WHERE p.turn_id=?1
                AND NOT EXISTS (SELECT 1 FROM memory_blocked WHERE turn_id=?1 AND label_key=?2))",
                params![turn, key(label)],
                |r| r.get::<_, bool>(0),
            )? {
                return Ok(false);
            }
        }
        let id = tx.query_row("SELECT id FROM memories JOIN auto_memories ON memory_id=id
            WHERE label_key=? AND value=? AND (SELECT enabled FROM memory_settings WHERE singleton=1)",
            params![key(label),value],|r|r.get::<_,i64>(0)).optional()?;
        let Some(id) = id else { return Ok(false) };
        supersede(&tx, label, source)?;
        retire(&tx, id, label, &items(label, value), &[], source)?;
        tx.execute("INSERT OR IGNORE INTO memory_inactive VALUES(?)", [id])?;
        tx.commit()?;
        Ok(true)
    }

    pub fn inactive(&self) -> Result<Vec<Memory>> {
        self.db.prepare("SELECT id,label,value FROM memories JOIN memory_inactive ON memory_id=id ORDER BY id")?
            .query_map([], |r|Ok(Memory{id:r.get(0)?,label:r.get(1)?,value:r.get(2)?,automatic:true,strength:0}))?.collect()
    }

    pub fn remember_automatic(&mut self, label: &str, value: &str) -> std::io::Result<bool> {
        self.write_memory(label, value, true, None)
    }

    pub fn learn_from_last(&mut self, label: &str, value: &str) -> std::io::Result<bool> {
        let source = self
            .db
            .query_row(
                "SELECT id,prompt FROM turns WHERE chat_id=? ORDER BY id DESC LIMIT 1",
                [self.active],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(std::io::Error::other)?;
        self.write_memory(label, value, true, Some(source))
    }

    fn write_memory(
        &mut self,
        label: &str,
        value: &str,
        automatic: bool,
        source: Option<(i64, String)>,
    ) -> std::io::Result<bool> {
        use std::io::{Error, ErrorKind};
        let (label, value) = (label.trim(), value.trim());
        if label.len() + value.len() + 4 > 512 {
            return Err(Error::new(
                ErrorKind::InvalidInput,
                "Tek bir bilgi en fazla 512 bayt olabilir.",
            ));
        }
        if label.chars().count() > 40
            || [label, value]
                .iter()
                .any(|s| s.is_empty() || s.contains("<|") || s.chars().any(char::is_control))
        {
            return Err(Error::new(
                ErrorKind::InvalidInput,
                "Başlık en çok 40 karakter olmalı. Boş alan, kontrol karakteri ve <| kullanma.",
            ));
        }
        let tx = self
            .db
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(Error::other)?;
        let inactive = tx
            .execute(
                "DELETE FROM memory_inactive WHERE memory_id IN
            (SELECT id FROM memories WHERE label_key=?)",
                [key(label)],
            )
            .map_err(Error::other)?
            != 0;
        let existing = tx.query_row(
            "SELECT id,value,memory_id IS NOT NULL FROM memories LEFT JOIN auto_memories ON memory_id=id
             WHERE label_key=?", [key(label)], |r| Ok((r.get::<_,i64>(0)?,r.get::<_,String>(1)?,r.get::<_,bool>(2)?))
        ).optional().map_err(Error::other)?;
        let mut next = value.to_owned();
        if automatic {
            let enabled: bool = tx
                .query_row(
                    "SELECT enabled FROM memory_settings WHERE singleton=1",
                    [],
                    |r| r.get(0),
                )
                .map_err(Error::other)?;
            if !enabled || (label=="Adım" && tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM memories m WHERE label_key IN ('isim','ismim','adim','name','my name')
                AND NOT EXISTS (SELECT 1 FROM auto_memories WHERE memory_id=m.id))", [], |r|r.get::<_,bool>(0)
            ).map_err(Error::other)?) {
                return Ok(false);
            }
            if let Some((id, previous, auto)) = existing.as_ref().filter(|_| !inactive) {
                if !auto {
                    return Ok(false);
                }
                let prompt = source.as_ref().map_or("", |(_, s)| s.as_str());
                next = reconcile(label, previous, value, prompt);
                if &next == previous {
                    if let Some((turn, _)) = source {
                        supersede(&tx, label, Some(turn)).map_err(Error::other)?;
                        tx.execute(
                            "INSERT OR IGNORE INTO memory_evidence VALUES(?,?)",
                            params![id, turn],
                        )
                        .map_err(Error::other)?;
                        tx.commit().map_err(Error::other)?;
                    }
                    return Ok(false);
                }
                if label.len() + next.len() + 4 > 512 {
                    return Err(Error::new(
                        ErrorKind::InvalidInput,
                        "Birleştirilen bilgi 512 baytı aşıyor.",
                    ));
                }
            }
        }
        supersede(&tx, label, source.as_ref().map(|s| s.0)).map_err(Error::other)?;
        let before = existing
            .as_ref()
            .filter(|_| !inactive)
            .map_or_else(Vec::new, |(_, previous, _)| items(label, previous));
        let after = items(label, &next);
        let differ = |from: &[String], than: &[String]| -> Vec<String> {
            from.iter()
                .filter(|a| {
                    !than
                        .iter()
                        .any(|b| identity(label, a) == identity(label, b))
                })
                .cloned()
                .collect()
        };
        if let Some((id, _, _)) = &existing {
            let dropped = differ(&before, &after);
            if !dropped.is_empty() {
                retire(
                    &tx,
                    *id,
                    label,
                    &dropped,
                    &after,
                    source.as_ref().map(|s| s.0),
                )
                .map_err(Error::other)?;
            }
        }
        restore(&tx, label, &differ(&after, &before)).map_err(Error::other)?;
        let id: i64 = tx.query_row(
            "INSERT INTO memories(label_key,label,value) VALUES(?,?,?)
             ON CONFLICT(label_key) DO UPDATE SET label=excluded.label,value=excluded.value RETURNING id",
            params![key(label), label, next],
            |r| r.get(0),
        )
        .map_err(Error::other)?;
        if automatic {
            tx.execute("INSERT OR IGNORE INTO auto_memories VALUES(?)", [id])
                .map_err(Error::other)?;
            if let Some((turn, _)) = source {
                tx.execute(
                    "INSERT OR IGNORE INTO memory_evidence VALUES(?,?)",
                    params![id, turn],
                )
                .map_err(Error::other)?;
            }
        } else {
            tx.execute("DELETE FROM auto_memories WHERE memory_id=?", [id])
                .map_err(Error::other)?;
        }
        let used: usize = tx.query_row(
            "SELECT sum(length(CAST(label AS BLOB))+length(CAST(value AS BLOB))+4) FROM memories",
            [], |r| r.get(0)).map_err(Error::other)?;
        if used > MEMORY_LIMIT {
            return Err(Error::new(ErrorKind::InvalidInput, format!(
                "Hafıza sınırı aşıldı ({used}/{MEMORY_LIMIT} bayt). Bilgiyi kısalt veya /unut ile yer aç.")));
        }
        tx.commit().map_err(Error::other)?;
        Ok(true)
    }

    pub fn forget(&mut self, id: i64) -> Result<bool> {
        let tx = self.db.transaction()?;
        let Some((label, value, inactive)) = tx
            .query_row(
                "SELECT label,value,EXISTS(SELECT 1 FROM memory_inactive WHERE memory_id=id)
                FROM memories WHERE id=?",
                [id],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, bool>(2)?,
                    ))
                },
            )
            .optional()?
        else {
            return Ok(false);
        };
        supersede(&tx, &label, None)?;
        if !inactive {
            retire(&tx, id, &label, &items(&label, &value), &[], None)?;
        }
        tx.execute("DELETE FROM memories WHERE id=?", [id])?;
        tx.commit()?;
        Ok(true)
    }

    /// Take one value out of a list. The entry goes with its last value.
    pub fn forget_item(&mut self, id: i64, item: &str) -> Result<bool> {
        let Some((label, value)) = self
            .db
            .query_row("SELECT label,value FROM memories WHERE id=?", [id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
            .optional()?
        else {
            return Ok(false);
        };
        let (gone, left): (Vec<_>, Vec<_>) = items(&label, &value)
            .into_iter()
            .partition(|v| identity(&label, v) == identity(&label, item));
        if left.is_empty() || gone.is_empty() {
            return if gone.is_empty() {
                Ok(false)
            } else {
                self.forget(id)
            };
        }
        let tx = self.db.transaction()?;
        supersede(&tx, &label, None)?;
        retire(&tx, id, &label, &gone, &left, None)?;
        tx.execute(
            "UPDATE memories SET value=? WHERE id=?",
            params![left.join(", "), id],
        )?;
        tx.commit()?;
        Ok(true)
    }

    /// Link an entry to the message the user stated it in.
    pub fn cite_last(&mut self, label: &str) -> Result<()> {
        self.db.execute(
            "INSERT OR IGNORE INTO memory_evidence SELECT m.id,t.id FROM memories m,turns t
            WHERE m.label_key=? AND t.id=(SELECT max(id) FROM turns WHERE chat_id=?)",
            params![key(label), self.active],
        )?;
        Ok(())
    }

    /// Entries the newest message of the open chat gave rise to.
    pub fn cited_by_last(&self) -> Result<Vec<i64>> {
        self.db
            .prepare(
                "SELECT memory_id FROM memory_evidence WHERE turn_id=
                (SELECT max(id) FROM turns WHERE chat_id=?)",
            )?
            .query_map([self.active], |r| r.get(0))?
            .collect()
    }

    pub fn last_prompt(&self) -> Result<Option<String>> {
        self.db
            .query_row(
                "SELECT prompt FROM turns WHERE chat_id=? AND NOT EXISTS
                (SELECT 1 FROM turn_kinds WHERE turn_id=turns.id) ORDER BY id DESC LIMIT 1",
                [self.active],
                |r| r.get(0),
            )
            .optional()
    }

    pub fn today(&self) -> Result<String> {
        self.db
            .query_row("SELECT strftime('%d.%m.%Y','now','localtime')", [], |r| {
                r.get(0)
            })
    }

    /// Earlier exchanges by age in days and topic, newest first. Works without
    /// the recall worker. Attachments and retired facts stay out.
    pub fn earlier(
        &self,
        days: Option<(i64, i64)>,
        limit: usize,
        mut wanted: impl FnMut(&str, &str) -> bool,
    ) -> Result<Vec<Earlier>> {
        let (from, to) = days.unwrap_or((36500, 0));
        let mut stmt = self.db.prepare(
            "SELECT chat_id,strftime('%Y-%m-%d %H:%M',created,'localtime'),prompt,answer,
                COALESCE(kind='action',0) FROM turns t LEFT JOIN turn_kinds k ON k.turn_id=t.id
            WHERE COALESCE(kind,'') NOT IN ('file','memory')
            AND NOT EXISTS (SELECT 1 FROM turn_retired r WHERE r.turn_id=t.id)
            AND (kind IS NOT NULL OR NOT EXISTS
                (SELECT 1 FROM recall_hidden h WHERE h.turn_id=t.id))
            AND date(created,'localtime') BETWEEN date('now','localtime',?1)
                AND date('now','localtime',?2)
            ORDER BY t.id DESC",
        )?;
        let mut rows = stmt.query([format!("-{from} days"), format!("-{to} days")])?;
        let mut found = Vec::new();
        while let Some(row) = rows.next()? {
            if found.len() == limit {
                break;
            }
            if wanted(row.get_ref(2)?.as_str()?, row.get_ref(3)?.as_str()?) {
                found.push(Earlier {
                    chat: row.get(0)?,
                    when: row.get(1)?,
                    prompt: row.get(2)?,
                    answer: row.get(3)?,
                    action: row.get(4)?,
                });
            }
        }
        Ok(found)
    }

    /// Turns that are still waiting for the disk.
    pub fn unsaved(&self) -> usize {
        self.unsaved.len()
    }

    pub fn active(&self) -> Option<i64> {
        self.active
    }

    pub fn list(&self) -> Result<Vec<Summary>> {
        let mut stmt = self.db.prepare(
            "SELECT c.id, c.title, strftime('%Y-%m-%d %H:%M',max(t.created),'localtime'), count(*)
             FROM chats c JOIN turns t ON c.id=t.chat_id
             GROUP BY c.id ORDER BY max(t.id) DESC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(Summary {
                id: r.get(0)?,
                title: r.get(1)?,
                updated: r.get(2)?,
                count: r.get(3)?,
            })
        })?;
        rows.collect()
    }

    // No empty chats: a new ID, first pair and active selection commit together.
    pub fn append(&mut self, turn: &Turn) -> Result<i64> {
        self.append_with_capture(turn, false)
    }

    pub fn append_with_capture(&mut self, turn: &Turn, queue: bool) -> Result<i64> {
        self.append_details(turn, queue, None, &[], false)
    }

    pub fn append_chat(&mut self, turn: &Turn, queue: bool, metrics: Option<&str>) -> Result<i64> {
        self.append_details(turn, queue, metrics, &[], false)
    }

    pub fn chat_file(&self, chat_id: i64, key: &str) -> Result<String> {
        self.db.query_row(
            "SELECT snapshot FROM chat_files WHERE chat_id=? AND file_key=?",
            params![chat_id, key],
            |row| row.get(0),
        )
    }

    pub fn cache_file_index(
        &self,
        chat_id: i64,
        key: &str,
        snapshot: &str,
        indexed: &str,
    ) -> Result<()> {
        self.db.execute(
            "UPDATE chat_files SET snapshot=? WHERE chat_id=? AND file_key=? AND snapshot=?",
            params![indexed, chat_id, key, snapshot],
        )?;
        Ok(())
    }

    pub fn append_document(
        &mut self,
        turn: &Turn,
        details: &str,
        files: &[(String, String)],
    ) -> Result<i64> {
        self.append_details(turn, false, Some(details), files, true)
    }

    /// Save a turn and anything an earlier failure left behind. A full disk or
    /// a locked file must not cost the user the conversation.
    fn append_details(
        &mut self,
        turn: &Turn,
        queue: bool,
        details: Option<&str>,
        files: &[(String, String)],
        document: bool,
    ) -> Result<i64> {
        let item = Unsaved {
            chat: self.active,
            turn: turn.clone(),
            queue,
            details: details.map(str::to_owned),
            files: files.to_vec(),
            document,
        };
        let result = self.flush().and_then(|_| self.insert(&item));
        let error = match result {
            Err(error) if retryable(&error) => error,
            result => return result,
        };
        let result = match self.reopen() {
            true => self.flush().and_then(|_| self.insert(&item)),
            false => Err(error),
        };
        if matches!(&result, Err(error) if retryable(error)) {
            if self.unsaved.len() == UNSAVED_LIMIT {
                self.unsaved.pop_front();
            }
            // A fact in it could not be learned yet, so analyze it later.
            self.unsaved.push_back(Unsaved {
                queue: item.queue || !item.document,
                ..item
            });
        }
        result
    }

    fn reopen(&mut self) -> bool {
        // An in-memory database would come back empty.
        if self.path == Path::new(":memory:") {
            return false;
        }
        let Ok(fresh) = Self::open(&self.path) else {
            return false;
        };
        self.db = fresh.db;
        true
    }

    /// Put waiting turns where they belong, then return to the open chat.
    fn flush(&mut self) -> Result<()> {
        if self.unsaved.is_empty() {
            return Ok(());
        }
        let open = self.active;
        // Turns of a chat that never got an ID stay together, and the next
        // message of a still nameless chat joins them.
        let mut created = None;
        while let Some(item) = self.unsaved.pop_front() {
            self.active = item.chat;
            let gone = match self.active {
                Some(id) => {
                    let exists = "SELECT EXISTS(SELECT 1 FROM chats WHERE id=?)";
                    match self.db.query_row(exists, [id], |r| r.get::<_, bool>(0)) {
                        Ok(found) => !found,
                        Err(error) => {
                            self.unsaved.push_front(item);
                            self.active = open.or(created);
                            return Err(error);
                        }
                    }
                }
                None => false,
            };
            if gone {
                continue;
            }
            match self.insert(&item) {
                Ok(id) => {
                    if item.chat.is_none() {
                        created = Some(id);
                        for later in self.unsaved.iter_mut().filter(|i| i.chat.is_none()) {
                            later.chat = Some(id);
                        }
                    }
                }
                Err(error) => {
                    self.active = open.or(created);
                    if retryable(&error) {
                        self.unsaved.push_front(item);
                    }
                    return Err(error);
                }
            }
        }
        self.active = open.or(created);
        Ok(())
    }

    fn insert(&mut self, item: &Unsaved) -> Result<i64> {
        let turn = &item.turn;
        let tx = self.db.transaction()?;
        let id = match self.active {
            Some(id) => id,
            None => {
                let title: String = turn.prompt.chars().take(60).collect();
                tx.execute("INSERT INTO chats(title) VALUES(?)", [title])?;
                tx.last_insert_rowid()
            }
        };
        tx.execute(
            "INSERT INTO turns(chat_id,prompt,answer,tokens) VALUES(?,?,?,?)",
            params![id, turn.prompt, turn.answer, turn.tokens],
        )?;
        let turn_id = tx.last_insert_rowid();
        if let Some(details) = &item.details {
            if item.document {
                let kind = kind(details);
                tx.execute("INSERT INTO turn_kinds VALUES(?,?)", params![turn_id, kind])?;
                if kind != "memory" {
                    tx.execute("INSERT INTO context_turns VALUES(?)", [turn_id])?;
                }
                // Attachment answers must never become cross-chat recall
                // material. Actions would only repeat old commands there.
                if kind != "web" {
                    tx.execute("INSERT INTO recall_hidden VALUES(?)", [turn_id])?;
                }
            }
            tx.execute(
                "INSERT INTO chat_sources VALUES(?,?)",
                params![turn_id, details],
            )?;
            for (key, body) in &item.files {
                tx.execute(
                    "INSERT INTO chat_files VALUES(?,?,?)",
                    params![id, key, body],
                )?;
            }
        }
        if item.queue {
            tx.execute("INSERT INTO memory_pending SELECT ? FROM memory_settings WHERE singleton=1 AND enabled",
                [turn_id])?;
        }
        tx.execute("UPDATE selection SET chat_id=? WHERE singleton=1", [id])?;
        tx.commit()?;
        self.active = Some(id);
        Ok(id)
    }

    /// Copy complete turns only. Do not replay memory extraction or expose
    /// attachments first added after the chosen fork point.
    pub fn branch(&mut self, source: i64, count: usize) -> Result<i64> {
        let tx = self.db.transaction()?;
        let ids = tx
            .prepare("SELECT id FROM turns WHERE chat_id=? ORDER BY id LIMIT ?")?
            .query_map(params![source, count], |r| r.get::<_, i64>(0))?
            .collect::<Result<Vec<_>>>()?;
        if count == 0 || ids.len() != count {
            return Err(rusqlite::Error::QueryReturnedNoRows);
        }
        tx.execute(
            "INSERT INTO chats(title) SELECT '↳ ' || substr(title,1,58) FROM chats WHERE id=?",
            [source],
        )?;
        let branch = tx.last_insert_rowid();
        for old in ids {
            tx.execute(
                "INSERT INTO turns(chat_id,prompt,answer,tokens)
                SELECT ?,prompt,answer,tokens FROM turns WHERE id=?",
                params![branch, old],
            )?;
            let new = tx.last_insert_rowid();
            tx.execute(
                "INSERT INTO recall_hidden SELECT ? FROM recall_hidden WHERE turn_id=?",
                params![new, old],
            )?;
            tx.execute(
                "INSERT INTO context_turns SELECT ? FROM context_turns WHERE turn_id=?",
                params![new, old],
            )?;
            tx.execute(
                "INSERT INTO turn_kinds SELECT ?,kind FROM turn_kinds WHERE turn_id=?",
                params![new, old],
            )?;
            tx.execute(
                "INSERT INTO turn_retired SELECT ?,label_key,value_key FROM turn_retired
                WHERE turn_id=?",
                params![new, old],
            )?;
            tx.execute(
                "INSERT INTO chat_sources SELECT ?,details FROM chat_sources WHERE turn_id=?",
                params![new, old],
            )?;
        }
        tx.execute("INSERT INTO chat_files SELECT ?,file_key,snapshot FROM chat_files
             WHERE chat_id=? AND file_key IN (
               SELECT json_extract(f.value,'$.key') FROM turns t JOIN chat_sources s ON t.id=s.turn_id,
               json_each(s.details,'$.files') f WHERE t.chat_id=?)",params![branch,source,branch])?;
        tx.commit()?;
        Ok(branch)
    }

    pub fn new_chat(&mut self) -> Result<()> {
        self.db
            .execute("UPDATE selection SET chat_id=NULL WHERE singleton=1", [])?;
        self.active = None;
        Ok(())
    }

    pub fn select(&mut self, id: i64) -> Result<Option<Vec<Past>>> {
        if self
            .db
            .query_row("SELECT 1 FROM chats WHERE id=?", [id], |_| Ok(()))
            .optional()?
            .is_none()
        {
            return Ok(None);
        }
        // More than a small model can use. The engine keeps what fits.
        let mut stmt = self.db.prepare(
            "SELECT prompt,answer,tokens,COALESCE(kind='action',0),details FROM turns
            LEFT JOIN turn_kinds k ON k.turn_id=turns.id
            LEFT JOIN chat_sources s ON s.turn_id=turns.id AND kind='action'
            WHERE chat_id=? AND NOT EXISTS (SELECT 1 FROM turn_retired WHERE turn_id=turns.id)
            AND (NOT EXISTS (SELECT 1 FROM recall_hidden WHERE turn_id=turns.id)
            OR EXISTS (SELECT 1 FROM context_turns WHERE turn_id=turns.id))
            ORDER BY turns.id DESC LIMIT 64",
        )?;
        let mut turns = stmt
            .query_map([id], |r| {
                Ok(Past {
                    turn: Turn {
                        prompt: r.get(0)?,
                        answer: r.get(1)?,
                        tokens: r.get(2)?,
                    },
                    action: r.get(3)?,
                    ok: r
                        .get::<_, Option<String>>(4)?
                        .and_then(|d| serde_json::from_str::<serde_json::Value>(&d).ok())
                        .and_then(|d| d["ok"].as_bool()),
                })
            })?
            .collect::<Result<Vec<_>>>()?;
        turns.reverse();
        self.db
            .execute("UPDATE selection SET chat_id=? WHERE singleton=1", [id])?;
        self.active = Some(id);
        Ok(Some(turns))
    }

    pub fn transcript(&self, mut show: impl FnMut(&str, &str)) -> Result<()> {
        self.transcript_for(self.active, &mut show)
    }

    /// Read a conversation without changing the CLI's active selection.
    pub fn transcript_for(&self, id: Option<i64>, mut show: impl FnMut(&str, &str)) -> Result<()> {
        self.transcript_with_sources(id, |q, a, _| show(q, a))
    }

    pub fn transcript_with_sources(
        &self,
        id: Option<i64>,
        mut show: impl FnMut(&str, &str, Option<String>),
    ) -> Result<()> {
        let mut stmt = self
            .db
            .prepare("SELECT prompt,answer,details FROM turns LEFT JOIN chat_sources ON turns.id=chat_sources.turn_id WHERE chat_id=? ORDER BY id")?;
        let mut rows = stmt.query([id])?;
        while let Some(row) = rows.next()? {
            show(
                &row.get::<_, String>(0)?,
                &row.get::<_, String>(1)?,
                row.get(2)?,
            );
        }
        Ok(())
    }

    pub fn delete(&mut self, id: i64) -> Result<bool> {
        let deleted = self.db.execute("DELETE FROM chats WHERE id=?", [id])? == 1;
        if self.active == Some(id) {
            self.active = None;
        }
        if deleted {
            self.unsaved.retain(|item| item.chat != Some(id));
            // A deleted conversation must not live on in the old copy.
            let backup = backup_path(&self.path);
            if backup.exists() {
                if let Err(error) = std::fs::remove_file(&backup) {
                    eprintln!("{} silinemedi. {error}", backup.display());
                }
            }
        }
        Ok(deleted)
    }
}

/// Bad content would fail again. A full, locked or detached disk may not.
fn retryable(error: &rusqlite::Error) -> bool {
    !matches!(
        error.sqlite_error_code(),
        None | Some(ErrorCode::ConstraintViolation | ErrorCode::TypeMismatch | ErrorCode::TooBig)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pair(prompt: &str) -> Turn {
        Turn {
            prompt: prompt.to_owned(),
            answer: "İşte cevabın.\nİkinci satır.".into(),
            tokens: 10,
        }
    }

    #[test]
    fn independent_branch_keeps_only_earlier_sources() {
        let mut db = History::open(Path::new(":memory:")).unwrap();
        let id = db.append(&pair("start")).unwrap();
        db.append_document(
            &pair("a"),
            r#"{"files":[{"key":"one"}]}"#,
            &[("one".into(), "A".into())],
        )
        .unwrap();
        db.append_document(
            &pair("b"),
            r#"{"files":[{"key":"two"}]}"#,
            &[("two".into(), "B".into())],
        )
        .unwrap();
        assert!(db.branch(id, 4).is_err());
        let branch = db.branch(id, 2).unwrap();
        db.delete(id).unwrap();
        assert_eq!(db.chat_file(branch, "one").unwrap(), "A");
        assert!(db.chat_file(branch, "two").is_err());
        assert_eq!(
            db.select(branch).unwrap().unwrap(),
            vec![pair("start"), pair("a")]
        );
    }

    #[test]
    fn web_turns_stay_in_their_chat_until_memory_changes() {
        let mut db = History::open(Path::new(":memory:")).unwrap();
        db.remember("Projem", "Atlas").unwrap();
        let id = db
            .append_document(&pair("Fotosentez nedir?"), "{}", &[])
            .unwrap();
        db.append_document(&pair("Atlas nedir?"), "{}", &[])
            .unwrap();
        db.append(&pair("Atlas projesini bitirdim")).unwrap();
        assert_eq!(db.select(id).unwrap().unwrap().len(), 3);
        assert_eq!(hidden(&db), [1, 2]);
        // Only the user's statement about the project is out of date.
        db.remember("Projem", "Orion").unwrap();
        assert_eq!(
            db.select(id).unwrap().unwrap(),
            vec![pair("Fotosentez nedir?"), pair("Atlas nedir?")]
        );
        assert_eq!(hidden(&db), [1, 2, 3]);
        // Taking the change back brings the turn back.
        db.remember("Projem", "Atlas").unwrap();
        assert_eq!(db.select(id).unwrap().unwrap().len(), 3);
        assert_eq!(hidden(&db), [1, 2]);
    }

    #[test]
    fn a_common_word_in_a_removed_value_hides_nothing_else() {
        let mut db = History::open(Path::new(":memory:")).unwrap();
        let id = db.append(&pair("I use Go.")).unwrap();
        db.learn_from_last("Kullandığım araçlar", "Go").unwrap();
        db.append(&pair("I use Rust.")).unwrap();
        db.learn_from_last("Kullandığım araçlar", "Rust").unwrap();
        db.append(&pair("Where should we go")).unwrap();
        db.append(&Turn {
            answer: "You use Go and Rust.".into(),
            ..pair("Which tools do I use?")
        })
        .unwrap();
        db.append(&Turn {
            answer: "Go left, then right.".into(),
            ..pair("How do I get home?")
        })
        .unwrap();
        let memory = db.memories().unwrap().pop().unwrap();
        assert_eq!(memory.value, "Go, Rust");
        assert!(db.forget_item(memory.id, "Go").unwrap());
        assert_eq!(hidden(&db), [1, 4]);
        assert_eq!(db.select(id).unwrap().unwrap().len(), 3);
        // Evidence for the remaining tool still counts.
        assert!(db.memories().unwrap()[0].strength > 0);
        // Even a deleted entry finds its statements again.
        db.forget(memory.id).unwrap();
        assert_eq!(hidden(&db), [1, 2, 4]);
        db.remember("Kullandığım araçlar", "Go, Rust").unwrap();
        assert!(hidden(&db).is_empty());
        assert_eq!(db.select(id).unwrap().unwrap().len(), 5);
    }

    fn hidden(db: &History) -> Vec<i64> {
        db.db
            .prepare("SELECT turn_id FROM recall_hidden ORDER BY 1")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_>>()
            .unwrap()
    }

    fn temporary(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!(
            "mergen-{name}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&folder).unwrap();
        folder.join("history.sqlite3")
    }

    #[test]
    fn old_hidden_turns_are_recovered_once_after_a_backup() {
        let path = temporary("recover");
        let mut db = History::open(&path).unwrap();
        assert!(!backup_path(&path).exists());
        for prompt in [
            "Where should we go",
            "I use Go.",
            "Şehrim Van",
            "Projemin adı Atlas",
            "Fotosentez nedir",
            "Spotify aç",
            "Bu belgede ne yazıyor",
        ] {
            db.append(&pair(prompt)).unwrap();
        }
        db.remember("Projem", "Atlas").unwrap();
        db.remember("Şehrim", "İzmir").unwrap();
        // Rebuild what an older version left behind: marks without a reason.
        db.db
            .execute_batch(
                r#"DROP TABLE turn_kinds; DROP TABLE turn_retired; DROP TABLE memory_retry;
                INSERT OR IGNORE INTO recall_hidden SELECT id FROM turns;
                INSERT INTO chat_sources VALUES(1,'{"model":"qwen-fast"}');
                INSERT INTO chat_sources VALUES(5,'{"web":{"items":[]}}');
                INSERT INTO chat_sources VALUES(6,'{"windows":true}');
                INSERT INTO chat_sources VALUES(7,'{"files":[]}');
                PRAGMA user_version=0;"#,
            )
            .unwrap();
        drop(db);
        let mut db = History::open(&path).unwrap();
        // The stale tool and city, the action and the attachment stay hidden.
        assert_eq!(hidden(&db), [2, 3, 6, 7]);
        let turns = db.select(1).unwrap().unwrap();
        let prompts: Vec<_> = turns.iter().map(|t| t.prompt.as_str()).collect();
        assert_eq!(
            prompts,
            [
                "Where should we go",
                "Projemin adı Atlas",
                "Fotosentez nedir",
                "Spotify aç",
                "Bu belgede ne yazıyor"
            ]
        );
        assert_eq!(turns.iter().filter(|t| t.action).count(), 1);
        // The copy still has the old marks.
        let copy = Connection::open(backup_path(&path)).unwrap();
        let count =
            |db: &Connection, sql: &str| -> i64 { db.query_row(sql, [], |r| r.get(0)).unwrap() };
        assert_eq!(count(&copy, "SELECT count(*) FROM recall_hidden"), 7);
        drop(copy);
        // An older statement returns when its value is true again.
        db.remember("Kullandığım araçlar", "Go").unwrap();
        assert_eq!(hidden(&db), [3, 6, 7]);
        // Opening again changes nothing and makes no second copy.
        let made = std::fs::metadata(backup_path(&path))
            .unwrap()
            .modified()
            .unwrap();
        db.db
            .execute("INSERT INTO recall_hidden VALUES(1)", [])
            .unwrap();
        drop(db);
        let mut db = History::open(&path).unwrap();
        assert_eq!(hidden(&db), [1, 3, 6, 7]);
        assert_eq!(
            std::fs::metadata(backup_path(&path))
                .unwrap()
                .modified()
                .unwrap(),
            made
        );
        let folder = path.parent().unwrap();
        assert_eq!(std::fs::read_dir(folder).unwrap().count(), 2);
        // Deleting a chat must not leave its text in the copy.
        db.delete(1).unwrap();
        assert!(!backup_path(&path).exists());
        drop(db);
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_failed_save_keeps_the_chat_open_and_the_turn() {
        let path = temporary("unsaved");
        let mut db = History::open(&path).unwrap();
        // A broken connection is replaced at once.
        db.db.pragma_update(None, "query_only", true).unwrap();
        let first = db.append(&pair("bir")).unwrap();
        assert_eq!((first, db.unsaved()), (1, 0));
        // While another program holds the file, turns wait in memory.
        let other = Connection::open(&path).unwrap();
        other.execute_batch("BEGIN EXCLUSIVE").unwrap();
        assert!(db.append(&pair("iki")).is_err());
        db.active = None;
        assert!(db.append(&pair("yeni sohbet")).is_err());
        assert!(db.append(&pair("yeni sohbet 2")).is_err());
        assert_eq!(db.unsaved(), 3);
        other.execute_batch("COMMIT").unwrap();
        // They are saved with the next turn, in order and in their own chats.
        assert_eq!(db.append(&pair("yeni sohbet 3")).unwrap(), 2);
        assert_eq!(db.unsaved(), 0);
        let prompts = |db: &mut History, id| -> Vec<String> {
            let turns = db.select(id).unwrap().unwrap();
            turns.into_iter().map(|t| t.turn.prompt).collect()
        };
        assert_eq!(prompts(&mut db, 1), ["bir", "iki"]);
        assert_eq!(
            prompts(&mut db, 2),
            ["yeni sohbet", "yeni sohbet 2", "yeni sohbet 3"]
        );
        // A turn the schema rejects would fail forever, so it is not kept.
        let empty = Turn {
            answer: String::new(),
            ..pair("boş")
        };
        assert!(db.append(&empty).is_err());
        assert_eq!(db.unsaved(), 0);
        drop((db, other));
        std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn unreachable_model_jobs_wait_and_end_after_a_few_tries() {
        let path = temporary("retry");
        let mut db = History::open(&path).unwrap();
        for prompt in ["Bir projem var", "Bir hedefim var"] {
            db.append_with_capture(&pair(prompt), true).unwrap();
        }
        let first = db.pending().unwrap().unwrap().0;
        for tries in 1..=BACKOFF.len() {
            db.postpone(first).unwrap();
            // The next job does not have to wait, also after a restart.
            drop(db);
            db = History::open(&path).unwrap();
            assert_ne!(db.pending().unwrap().unwrap().0, first);
            let (saved, wait): (usize, i64) = db
                .db
                .query_row(
                    "SELECT tries,after-CAST(strftime('%s','now') AS INTEGER) FROM memory_retry",
                    [],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .unwrap();
            assert_eq!(saved, tries);
            assert!((wait - BACKOFF[tries - 1]).abs() <= 2);
            db.db
                .execute("UPDATE memory_retry SET after=0", [])
                .unwrap();
            assert_eq!(db.pending().unwrap().unwrap().0, first);
        }
        db.postpone(first).unwrap();
        assert_ne!(db.pending().unwrap().unwrap().0, first);
        let left: i64 = db
            .db
            .query_row("SELECT count(*) FROM memory_retry", [], |r| r.get(0))
            .unwrap();
        assert_eq!(left, 0);
        drop(db);
        std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn earlier_questions_are_found_by_day_and_topic() {
        let mut db = History::open(Path::new(":memory:")).unwrap();
        db.append_document(&pair("Teleskop nedir"), r#"{"web":{}}"#, &[])
            .unwrap();
        db.append_document(&pair("Notlar klasörü aç"), r#"{"windows":true}"#, &[])
            .unwrap();
        db.append_document(&pair("Dosyada ne var"), r#"{"files":[]}"#, &[])
            .unwrap();
        db.append(&pair("Bugünkü soru")).unwrap();
        assert_eq!(hidden(&db), [2, 3]);
        db.db
            .execute(
                "UPDATE turns SET created=datetime('now','-1 day') WHERE id<4",
                [],
            )
            .unwrap();
        let found = db.earlier(Some((1, 1)), 9, |_, _| true).unwrap();
        let prompts: Vec<_> = found
            .iter()
            .map(|e| (e.prompt.as_str(), e.action))
            .collect();
        assert_eq!(
            prompts,
            [("Notlar klasörü aç", true), ("Teleskop nedir", false)]
        );
        assert_eq!(found[0].when.len(), 16);
        let found = db
            .earlier(None, 9, |prompt, _| prompt.contains("Teleskop"))
            .unwrap();
        assert_eq!(found.len(), 1);
    }

    #[test]
    fn reopen_switch_and_delete_preserve_unrelated_chats() {
        let path = std::env::temp_dir().join(format!(
            "mergen-history-{}-{}.sqlite3",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let mut h = History::open(&path).unwrap();
        let first = pair("İzmir'de çay? '); DROP TABLE chats;--");
        let a = h.append(&first).unwrap();
        h.new_chat().unwrap();
        assert_eq!(h.list().unwrap().len(), 1);
        let b = h.append(&pair("Başka sohbet")).unwrap();
        assert_eq!(h.list().unwrap()[0].id, b);
        assert_eq!(h.select(a).unwrap().unwrap(), vec![first]);
        drop(h);
        let mut h = History::open(&path).unwrap();
        assert_eq!(h.active(), Some(a));
        assert!(h.select(999).unwrap().is_none());
        assert_eq!(h.active(), Some(a));
        assert!(h.delete(b).unwrap());
        assert_eq!(h.active(), Some(a));
        assert!(h.delete(a).unwrap());
        assert_eq!(h.active(), None);
        assert!(h.list().unwrap().is_empty());
        assert_eq!(
            h.db.query_row("SELECT count(*) FROM turns", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
        drop(h);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn invalid_first_turn_rolls_back_the_entire_write() {
        let mut h = History::open(Path::new(":memory:")).unwrap();
        let mut invalid = pair("Test");
        invalid.answer.clear();
        assert!(h.append(&invalid).is_err());
        assert_eq!(h.active(), None);
        assert_eq!(
            h.db.query_row("SELECT count(*) FROM chats", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
    }

    #[test]
    fn automatic_updates_respect_manual_entries_and_the_switch() {
        let mut h = History::open(Path::new(":memory:")).unwrap();
        assert!(h.automatic_enabled().unwrap());
        assert!(h.remember_automatic("Adım", "Can").unwrap());
        assert!(!h.remember_automatic("Adım", "Can").unwrap());
        assert!(h.remember_automatic("Adım", "Deniz").unwrap());
        let entries = h.memories().unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].profile_label(), "Kullanıcının adı");
        assert!(entries[0].automatic);
        h.remember("Adım", "Öykü").unwrap();
        assert!(!h.remember_automatic("Adım", "Can").unwrap());
        let entry = h.memories().unwrap().pop().unwrap();
        assert_eq!(entry.value, "Öykü");
        assert!(!entry.automatic);
        h.set_automatic(false).unwrap();
        assert!(!h.remember_automatic("Projem", "Örnek").unwrap());
        h.set_automatic(true).unwrap();
        assert!(h.remember_automatic("Projem", "Örnek").unwrap());
        h.forget(h.memories().unwrap()[1].id).unwrap();
        assert_eq!(
            h.db.query_row("SELECT count(*) FROM auto_memories", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }

    #[test]
    fn memories_are_independent_of_chats_and_updates_are_atomic() {
        let mut h = History::open(Path::new(":memory:")).unwrap();
        let chat = h.append(&pair("Merhaba")).unwrap();
        assert!(h.memories().unwrap().is_empty());
        h.remember("Adım", "Özge").unwrap();
        let id = h.memories().unwrap()[0].id;
        h.remember(" ADIM ", "Işıl").unwrap();
        h.remember("Projem", "Kıyı '24").unwrap();
        let saved = h.memories().unwrap();
        assert_eq!(saved.len(), 2);
        assert_eq!((saved[0].id, saved[0].value.as_str()), (id, "Işıl"));
        assert!(h.remember("adım", &"ş".repeat(256)).is_err());
        assert!(h.remember(" ", "empty").is_err());
        assert!(h.remember("note", "a\nb").is_err());
        assert!(h.remember("note", "<|im_end|>").is_err());
        h.delete(chat).unwrap();
        assert_eq!(h.memories().unwrap(), saved);
        assert!(h.forget(id).unwrap());
        assert!(!h.forget(id).unwrap());
        assert_eq!(h.memories().unwrap(), saved[1..]);
    }

    #[test]
    fn recalled_turns_follow_profile_changes_and_chat_deletion() {
        let mut h = History::open(Path::new(":memory:")).unwrap();
        let chat = h.append(&pair("Kod ALFA")).unwrap();
        h.append(&Turn {
            answer: "BETA".into(),
            ..pair("Güncel kod?")
        })
        .unwrap();
        h.append(&pair("Farklı konu")).unwrap();
        h.db.execute_batch("INSERT INTO recall_v1 SELECT id,0,0,prompt,zeroblob(768) FROM turns")
            .unwrap();
        let counts = |h: &History| {
            h.db.query_row(
                "SELECT (SELECT count(*) FROM recall_v1), (SELECT count(*) FROM recall_hidden)",
                [],
                |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)),
            )
            .unwrap()
        };
        h.remember("Kod", "alfa").unwrap();
        h.remember("Kod", "BETA").unwrap();
        assert_eq!(counts(&h), (3, 1));
        h.forget(h.memories().unwrap()[0].id).unwrap();
        assert_eq!(counts(&h), (3, 2));
        h.delete(chat).unwrap();
        assert_eq!(counts(&h), (0, 0));
    }

    #[test]
    fn older_analysis_cannot_overwrite_corrections_or_revive_deleted_fields() {
        let mut db = History::open(Path::new(":memory:")).unwrap();
        let chat = db
            .append_with_capture(&pair("I'm Ece and my project is Blue"), true)
            .unwrap();
        let (turn, _) = db.pending().unwrap().unwrap();
        db.new_chat().unwrap();
        db.append(&pair("Adım Deniz")).unwrap();
        db.learn_from_last("Adım", "Deniz").unwrap();
        assert!(!db.learn_pending(turn, "Adım", "Ece").unwrap());
        assert!(db.learn_pending(turn, "Projem", "Blue").unwrap());
        let entries = db.memories().unwrap();
        assert_eq!(entries[0].value, "Deniz");
        db.forget(entries[1].id).unwrap();
        assert!(!db.learn_pending(turn, "Projem", "Blue").unwrap());
        db.delete(chat).unwrap();
        assert!(db.pending().unwrap().is_none());
        db.append_with_capture(&pair("My name is Bob"), true)
            .unwrap();
        db.set_automatic(false).unwrap();
        db.set_automatic(true).unwrap();
        assert!(db.pending().unwrap().is_none());
    }

    #[test]
    fn inactive_facts_leave_context_and_can_be_confirmed_again() {
        let mut db = History::open(Path::new(":memory:")).unwrap();
        let chat = db.append(&pair("I work at Atlas")).unwrap();
        db.learn_from_last("İşverenim", "Atlas").unwrap();
        db.append(&pair("Atlas'tan ayrıldım")).unwrap();
        assert!(db.deactivate("İşverenim", "Atlas").unwrap());
        assert!(db.memories().unwrap().is_empty());
        assert_eq!(db.inactive().unwrap().len(), 1);
        // The statement is stale. Leaving the job is still true.
        assert_eq!(
            db.select(chat).unwrap().unwrap(),
            [pair("Atlas'tan ayrıldım")]
        );
        db.append(&pair("I work at Atlas")).unwrap();
        assert!(db.learn_from_last("İşverenim", "Atlas").unwrap());
        assert!(db.inactive().unwrap().is_empty());
        assert_eq!(db.memories().unwrap()[0].value, "Atlas");
        assert_eq!(db.select(chat).unwrap().unwrap().len(), 3);
        db.remember("İşverenim", "Atlas").unwrap();
        assert!(!db.deactivate("İşverenim", "Atlas").unwrap());
    }

    #[test]
    fn manually_pinned_name_alias_blocks_automatic_duplicate() {
        let mut h = History::open(Path::new(":memory:")).unwrap();
        h.remember("İsim", "Elif").unwrap();
        assert!(!h.remember_automatic("Adım", "Deniz").unwrap());
        assert_eq!(h.memories().unwrap().len(), 1);
    }

    #[test]
    fn confirmations_corrections_and_active_context_are_consistent() {
        let mut h = History::open(Path::new(":memory:")).unwrap();
        let id = h.append(&pair("Adım Can")).unwrap();
        assert!(h.learn_from_last("Adım", "Can").unwrap());
        let first = h.memories().unwrap().pop().unwrap();
        h.append(&pair("My name is CAN")).unwrap();
        assert!(!h.learn_from_last("Adım", "CAN").unwrap());
        let confirmed = h.memories().unwrap().pop().unwrap();
        assert_eq!(confirmed.value, "Can");
        assert!(confirmed.strength > first.strength);
        h.append(&pair("Cansu'nun kedisi var")).unwrap();
        h.append(&pair("Adım Deniz")).unwrap();
        assert!(h.learn_from_last("Adım", "Deniz").unwrap());
        let current = h.memories().unwrap().pop().unwrap();
        assert_eq!(current.id, first.id);
        assert_eq!(current.strength, first.strength);
        assert_eq!(
            h.select(id).unwrap().unwrap(),
            [pair("Cansu'nun kedisi var"), pair("Adım Deniz")]
        );
        let mut transcript = 0;
        h.transcript(|_, _| transcript += 1).unwrap();
        assert_eq!(transcript, 4);
        h.delete(id).unwrap();
        assert_eq!(h.memories().unwrap()[0].strength, 0);
    }

    #[test]
    fn multiple_tools_merge_and_corrections_keep_unrelated_tools() {
        let mut h = History::open(Path::new(":memory:")).unwrap();
        for (msg, tool, expected) in [
            ("I use Rust.", "Rust", "Rust"),
            ("I also use Docker.", "Docker", "Rust, Docker"),
            ("Rust kullanıyorum.", "Rust", "Rust, Docker"),
            ("Rust yerine Go kullanıyorum.", "Go", "Docker, Go"),
            ("Artık sadece Python kullanıyorum.", "Python", "Python"),
        ] {
            h.append(&pair(msg)).unwrap();
            h.learn_from_last("Kullandığım araçlar", tool).unwrap();
            assert_eq!(h.memories().unwrap()[0].value, expected);
        }
        assert!(h.remember_automatic("Yanıt dilim", "Türkçe").unwrap());
        assert!(!h.remember_automatic("Yanıt dilim", "Turkish").unwrap());
    }

    #[test]
    fn forgetting_a_memory_keeps_the_selected_chat() {
        let mut h = History::open(Path::new(":memory:")).unwrap();
        let id = h.append(&pair("eski sohbet")).unwrap();
        h.remember("İsim", "Can").unwrap();
        h.forget(h.memories().unwrap()[0].id).unwrap();
        assert_eq!(h.active(), Some(id));
        assert_eq!(h.select(id).unwrap().unwrap(), vec![pair("eski sohbet")]);
    }

    #[test]
    fn transcript_outlives_the_context_window() {
        let mut h = History::open(Path::new(":memory:")).unwrap();
        for i in 0..70 {
            h.append(&pair(&i.to_string())).unwrap();
        }
        let recent = h.select(h.active().unwrap()).unwrap().unwrap();
        assert_eq!(recent.len(), 64);
        assert_eq!(recent[0].prompt, "6");
        assert_eq!(recent[63].prompt, "69");
        let mut transcript = Vec::new();
        h.transcript(|prompt, _| transcript.push(prompt.to_owned()))
            .unwrap();
        assert_eq!(transcript.len(), 70);
        assert_eq!(transcript[0], "0");
    }
}
