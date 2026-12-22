//! Local transcripts. A row always contains a complete user/assistant pair.
use crate::auto_memory::{folded, reconcile};
use rusqlite::{params, Connection, OptionalExtension, Result};
use std::path::Path;

#[derive(Debug, PartialEq)]
pub struct Turn {
    pub prompt: String,
    pub answer: String,
    pub tokens: usize,
}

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

#[derive(Debug, PartialEq)]
pub struct Memory {
    pub id: i64,
    pub label: String,
    pub value: String,
    pub automatic: bool,
    /// Capped confirmations and recency bonus, derived from surviving turns.
    pub strength: u8,
}

// Retire exact source turns and other direct mentions, including the
// assistant's echoes. Never modify the actual transcript. Scan only on
// replacement or explicit removal, not on the normal read path.
fn retire(db: &Connection, id: i64, old: &str) -> Result<()> {
    db.execute(
        "INSERT OR IGNORE INTO recall_hidden
        SELECT turn_id FROM memory_evidence WHERE memory_id=?",
        [id],
    )?;
    let terms: Vec<_> = old
        .split(", ")
        .map(folded)
        .filter(|v| !v.is_empty())
        .collect();
    let mentions = |s: &str| {
        let text = folded(s);
        terms.iter().any(|term| {
            text.match_indices(term).any(|(i, _)| {
                let after = &text[i + term.len()..];
                if term == "can"
                    && [" you ", " we ", " i ", " they ", " this ", " it "]
                        .iter()
                        .any(|p| after.starts_with(p))
                {
                    return false;
                }
                !text[..i].ends_with(char::is_alphanumeric)
                    && !after.starts_with(char::is_alphanumeric)
            })
        })
    };
    let mut query = db.prepare(
        "SELECT id,prompt,answer FROM turns WHERE NOT EXISTS
        (SELECT 1 FROM recall_hidden WHERE turn_id=turns.id)
        OR EXISTS (SELECT 1 FROM context_turns WHERE turn_id=turns.id)",
    )?;
    let mut rows = query.query([])?;
    let mut hide = db.prepare("INSERT OR IGNORE INTO recall_hidden VALUES(?)")?;
    let mut forget = db.prepare("DELETE FROM context_turns WHERE turn_id=?")?;
    while let Some(row) = rows.next()? {
        if mentions(&row.get::<_, String>(1)?) || mentions(&row.get::<_, String>(2)?) {
            let id: i64 = row.get(0)?;
            hide.execute([id])?;
            forget.execute([id])?;
        }
    }
    db.execute("DELETE FROM memory_evidence WHERE memory_id=?", [id])?;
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
            "kullandığım araçlar" => "Kullanıcının araçları",
            "ilgi alanım" => "Kullanıcının ilgi alanı",
            "uzun vadeli hedefim" => "Kullanıcının uzun vadeli hedefi",
            _ => &self.label,
        }
    }

    pub fn matches(&self, label: &str) -> bool {
        key(&self.label) == key(label)
    }

    pub fn size(&self) -> usize {
        self.label.len() + self.value.len() + 4
    }
}

pub struct History {
    db: Connection,
    active: Option<i64>,
}

impl History {
    pub fn open(path: &Path) -> Result<Self> {
        let db = Connection::open(path)?;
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
        let active = db.query_row("SELECT chat_id FROM selection WHERE singleton=1", [], |r| {
            r.get(0)
        })?;
        Ok(Self { db, active })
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
            ORDER BY p.turn_id LIMIT 1",[],|r| Ok((r.get(0)?,r.get(1)?))).optional()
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
        retire(&tx, id, value)?;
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
        if let Some((id, previous, _)) = existing.filter(|_| !inactive) {
            if previous != next && !(automatic && next.starts_with(&format!("{previous}, "))) {
                retire(&tx, id, &previous).map_err(Error::other)?;
            }
        }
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
            retire(&tx, id, &value)?;
        }
        tx.execute("DELETE FROM memories WHERE id=?", [id])?;
        tx.commit()?;
        Ok(true)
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

    fn append_details(
        &mut self,
        turn: &Turn,
        queue: bool,
        details: Option<&str>,
        files: &[(String, String)],
        document: bool,
    ) -> Result<i64> {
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
        if let Some(details) = details {
            // Attachment answers must never become cross-chat recall material.
            if document {
                tx.execute("INSERT INTO recall_hidden VALUES(?)", [turn_id])?;
                tx.execute("INSERT INTO context_turns VALUES(?)", [turn_id])?;
            }
            tx.execute(
                "INSERT INTO chat_sources VALUES(?,?)",
                params![turn_id, details],
            )?;
            for (key, body) in files {
                tx.execute(
                    "INSERT INTO chat_files VALUES(?,?,?)",
                    params![id, key, body],
                )?;
            }
        }
        if queue {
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

    pub fn select(&mut self, id: i64) -> Result<Option<Vec<Turn>>> {
        if self
            .db
            .query_row("SELECT 1 FROM chats WHERE id=?", [id], |_| Ok(()))
            .optional()?
            .is_none()
        {
            return Ok(None);
        }
        // Even the shortest 64 exchanges exceed the engine's history budget.
        let mut stmt = self.db.prepare(
            "SELECT prompt,answer,tokens FROM turns WHERE chat_id=? AND (NOT EXISTS
            (SELECT 1 FROM recall_hidden WHERE turn_id=turns.id)
            OR EXISTS (SELECT 1 FROM context_turns WHERE turn_id=turns.id))
            ORDER BY id DESC LIMIT 64",
        )?;
        let mut turns = stmt
            .query_map([id], |r| {
                Ok(Turn {
                    prompt: r.get(0)?,
                    answer: r.get(1)?,
                    tokens: r.get(2)?,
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
        Ok(deleted)
    }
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
        assert_eq!(db.select(id).unwrap().unwrap().len(), 2);
        let hidden: i64 = db
            .db
            .query_row("SELECT count(*) FROM recall_hidden", [], |r| r.get(0))
            .unwrap();
        assert_eq!(hidden, 2);
        // A corrected value must also leave the visible conversation context.
        db.remember("Projem", "Orion").unwrap();
        assert_eq!(
            db.select(id).unwrap().unwrap(),
            vec![pair("Fotosentez nedir?")]
        );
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
        assert!(db.select(chat).unwrap().unwrap().is_empty());
        db.append(&pair("I work at Atlas")).unwrap();
        assert!(db.learn_from_last("İşverenim", "Atlas").unwrap());
        assert!(db.inactive().unwrap().is_empty());
        assert_eq!(db.memories().unwrap()[0].value, "Atlas");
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
