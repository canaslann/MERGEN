//! Reminders and their schedule. Nothing here needs a model, so a small process
//! can keep watching the clock while the chat worker is asleep.
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde_json::{json, Value};
use std::{
    path::Path,
    sync::mpsc::{Receiver, RecvTimeoutError},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const LIMIT: i64 = 50;
const DAY: i64 = 86_400_000;
/// A computer that slept or changed its clock is noticed within this time.
const LONGEST_WAIT: i64 = 30_000;

pub struct Tasks(Connection);

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

/// "Ders" and "DERS" are the same name when a task is started by name.
fn fold(title: &str) -> String {
    title
        .trim()
        .replace('İ', "i")
        .to_lowercase()
        .chars()
        .map(|c| match c {
            'ı' | 'î' => 'i',
            'ş' => 's',
            'ğ' => 'g',
            'ç' => 'c',
            'ö' => 'o',
            'ü' | 'û' => 'u',
            'â' => 'a',
            c => c,
        })
        .collect()
}

struct Row {
    id: String,
    title: String,
    prompt: String,
    steps: Option<String>,
    due: Option<i64>,
    daily: bool,
    auto: bool,
}

/// The interface checks what each step may do. This keeps the stored size sane.
fn row(value: &Value) -> Result<Row> {
    let text = |key: &str, limit: usize| -> Result<String> {
        let s = value[key].as_str().ok_or("invalid")?.trim();
        if s.is_empty() || s.len() > limit {
            return Err("length".into());
        }
        Ok(s.to_owned())
    };
    let steps = match &value["steps"] {
        Value::Null => None,
        Value::Array(a) if (1..=6).contains(&a.len()) && a.iter().all(Value::is_object) => {
            Some(value["steps"].to_string())
        }
        _ => return Err("invalid".into()),
    };
    if steps.as_ref().is_some_and(|s| s.len() > 12_000) {
        return Err("length".into());
    }
    let due = match &value["due"] {
        Value::Null => None,
        // Through the year 9999, which is also the limit of SQLite's dates.
        v => Some(
            v.as_f64()
                .map(|n| n as i64)
                .filter(|n| (1..253_000_000_000_000).contains(n))
                .ok_or("invalid")?,
        ),
    };
    Ok(Row {
        id: text("id", 64)?,
        title: text("title", 400)?,
        prompt: text("prompt", 12_000)?,
        steps,
        due,
        daily: due.is_some() && value["daily"] == true,
        auto: due.is_some() && value["auto"] == true,
    })
}

impl Tasks {
    pub fn open(path: &Path) -> Result<Self> {
        let mut db = Connection::open(path)?;
        db.busy_timeout(Duration::from_secs(3))?;
        db.query_row("PRAGMA journal_mode=WAL", [], |_| Ok(()))?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let version: i64 = tx.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version > 1 {
            return Err("tasks were saved by a newer version".into());
        }
        if version == 0 {
            tx.execute_batch(
                "CREATE TABLE tasks(id TEXT PRIMARY KEY, title TEXT NOT NULL, prompt TEXT NOT NULL,
                    steps TEXT, due INTEGER, daily INTEGER NOT NULL, auto INTEGER NOT NULL, created INTEGER NOT NULL);
                 CREATE TABLE firings(id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, due INTEGER NOT NULL,
                    fired_at INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('fired','seen')), result TEXT);
                 CREATE UNIQUE INDEX one_unseen ON firings(task_id) WHERE state='fired';
                 PRAGMA user_version=1;",
            )?;
        }
        tx.commit()?;
        Ok(Self(db))
    }

    /// The same wall-clock time, `days` later. Also right when clocks change.
    fn later(db: &Connection, due: i64, days: i64) -> Result<i64> {
        let seconds: i64 = db.query_row(
            "SELECT CAST(strftime('%s',?1,'unixepoch','localtime',?2,'utc') AS INTEGER)",
            params![due.div_euclid(1000), format!("+{days} days")],
            |r| r.get(0),
        )?;
        Ok(seconds * 1000)
    }

    /// Record everything that is due and return the titles. The reminder and its
    /// next time are saved together, so closing MERGEN here loses nothing.
    fn fire(&mut self, now: i64) -> Result<Vec<String>> {
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let rows: Vec<(String, String, i64, bool)> = tx
            .prepare("SELECT id,title,due,daily FROM tasks WHERE due<=? ORDER BY due,rowid")?
            .query_map([now], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
            .collect::<rusqlite::Result<_>>()?;
        let mut titles = Vec::new();
        for (id, title, due, daily) in rows {
            // After several missed days only the latest one is shown.
            let (mut latest, mut next) = (due, None);
            if daily {
                let mut days = ((now - due) / DAY - 1).max(0);
                loop {
                    let time = Self::later(&tx, due, days)?;
                    if time > now {
                        next = Some(time);
                        break;
                    }
                    latest = latest.max(time);
                    days += 1;
                }
            }
            tx.execute("UPDATE tasks SET due=? WHERE id=?", params![next, id])?;
            tx.execute(
                "INSERT INTO firings(task_id,due,fired_at,state) VALUES(?1,?2,?3,'fired')
                 ON CONFLICT(task_id) WHERE state='fired'
                 DO UPDATE SET due=excluded.due,fired_at=excluded.fired_at,result=NULL",
                params![id, latest, now],
            )?;
            titles.push(title);
        }
        tx.execute(
            "DELETE FROM firings WHERE state='seen' AND id<=(SELECT max(id)-500 FROM firings)",
            [],
        )?;
        tx.commit()?;
        Ok(titles)
    }

    fn next(&self) -> Result<Option<i64>> {
        Ok(self
            .0
            .query_row("SELECT min(due) FROM tasks", [], |r| r.get(0))?)
    }

    pub fn snapshot(&self) -> Result<Value> {
        let tasks = self
            .0
            .prepare(
                "SELECT id,title,prompt,steps,due,daily,auto,
                    (SELECT result FROM firings f WHERE f.task_id=t.id AND state='seen' ORDER BY f.id DESC LIMIT 1)
                 FROM tasks t ORDER BY created DESC,rowid DESC",
            )?
            .query_map([], |r| {
                let steps: Option<String> = r.get(3)?;
                let mut task = json!({"id":r.get::<_, String>(0)?,"title":r.get::<_, String>(1)?,
                    "prompt":r.get::<_, String>(2)?,"daily":r.get::<_, bool>(5)?,"auto":r.get::<_, bool>(6)?});
                if let Some(steps) = steps {
                    // Unreadable steps must not turn into a task without steps.
                    task["steps"] = serde_json::from_str(&steps).unwrap_or(json!([]));
                }
                if let Some(due) = r.get::<_, Option<i64>>(4)? {
                    task["due"] = json!(due);
                }
                if let Some(result) = r.get::<_, Option<String>>(7)? {
                    task["last"] = json!(result);
                }
                Ok(task)
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let due = self
            .0
            .prepare("SELECT id,task_id,due,result FROM firings WHERE state='fired' ORDER BY due,id")?
            .query_map([], |r| {
                Ok(json!({"id":r.get::<_, i64>(0)?,"task":r.get::<_, String>(1)?,"due":r.get::<_, i64>(2)?,
                    "result":r.get::<_, Option<String>>(3)?}))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(json!({"tasks":tasks,"due":due}))
    }

    fn insert(db: &Connection, row: &Row, created: i64) -> Result<bool> {
        Ok(db.execute(
            "INSERT OR IGNORE INTO tasks(id,title,prompt,steps,due,daily,auto,created) VALUES(?,?,?,?,?,?,?,?)",
            params![row.id, row.title, row.prompt, row.steps, row.due, row.daily, row.auto, created],
        )? == 1)
    }

    fn add(&mut self, value: &Value) -> Result<()> {
        let row = row(value)?;
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let titles: Vec<String> = tx
            .prepare("SELECT title FROM tasks")?
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        if titles.len() as i64 >= LIMIT {
            return Err("full".into());
        }
        if titles.iter().any(|t| fold(t) == fold(&row.title)) || !Self::insert(&tx, &row, now())? {
            return Err("duplicate".into());
        }
        tx.commit()?;
        Ok(())
    }

    /// Reminders that earlier versions kept in the browser profile. Sending them
    /// twice changes nothing. Returns how many could not be read.
    fn import(&mut self, rows: &[Value]) -> Result<usize> {
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let (start, mut skipped) = (now(), rows.len().saturating_sub(LIMIT as usize));
        // The first row was the newest one.
        for (i, value) in rows.iter().take(LIMIT as usize).enumerate() {
            match row(value) {
                Ok(row) => {
                    Self::insert(&tx, &row, start - i as i64)?;
                }
                Err(_) => skipped += 1,
            }
        }
        tx.commit()?;
        Ok(skipped)
    }

    fn remove(&mut self, id: &str) -> Result<()> {
        let tx = self.0.transaction()?;
        tx.execute("DELETE FROM tasks WHERE id=?", [id])?;
        tx.execute("DELETE FROM firings WHERE task_id=?", [id])?;
        tx.commit()?;
        Ok(())
    }

    /// Claim a reminder before running it. A reload cannot start it again.
    fn begin(&self, firing: i64, again: bool) -> Result<()> {
        let claimed = self.0.execute(
            "UPDATE firings SET result='started' WHERE id=?1 AND state='fired' AND (?2 OR result IS NULL)",
            params![firing, again],
        )?;
        if claimed == 0 {
            return Err("handled".into());
        }
        Ok(())
    }

    /// A failed task stays on the screen until the user has dismissed it.
    fn seen(&self, firing: i64, result: &str) -> Result<()> {
        let current: Option<Option<String>> = self
            .0
            .query_row(
                "SELECT result FROM firings WHERE id=? AND state='fired'",
                [firing],
                |r| r.get(0),
            )
            .optional()?;
        let Some(current) = current else {
            return Ok(());
        };
        let (state, result) = match (result, current.as_deref()) {
            ("ok", _) => ("seen", "ok"),
            ("failed", _) => ("fired", "failed"),
            ("dismissed", Some("failed")) => ("seen", "failed"),
            ("dismissed", Some("started")) => ("seen", "unknown"),
            ("dismissed", _) => ("seen", "dismissed"),
            _ => return Err("invalid".into()),
        };
        self.0.execute(
            "UPDATE firings SET state=?,result=? WHERE id=?",
            params![state, result, firing],
        )?;
        Ok(())
    }

    fn handle(&mut self, req: &Value) -> Result<Value> {
        let mut skipped = 0;
        let firing = || req["firing"].as_i64().ok_or("invalid");
        match req["op"].as_str().unwrap_or_default() {
            "list" => {}
            "add" => self.add(&req["task"])?,
            "import" => skipped = self.import(req["tasks"].as_array().ok_or("invalid")?)?,
            "remove" => self.remove(req["id"].as_str().ok_or("invalid")?)?,
            "begin" => self.begin(firing()?, req["again"] == true)?,
            "seen" => self.seen(firing()?, req["result"].as_str().unwrap_or("dismissed"))?,
            _ => return Err("invalid".into()),
        }
        let mut result = self.snapshot()?;
        if skipped > 0 {
            result["skipped"] = json!(skipped);
        }
        Ok(result)
    }
}

/// Answer requests and announce due reminders until the input ends.
pub fn serve(
    path: &Path,
    requests: Receiver<String>,
    mut emit: impl FnMut(Value) -> std::io::Result<()>,
) -> Result<()> {
    let mut tasks = Tasks::open(path)?;
    loop {
        // A locked database is tried again at the next turn.
        match tasks.fire(now()) {
            Ok(fresh) if !fresh.is_empty() => {
                emit(json!({"event":"due","fresh":fresh,"result":tasks.snapshot()?}))?
            }
            Ok(_) => {}
            Err(err) => eprintln!("tasks: {err}"),
        }
        let wait = tasks
            .next()?
            .map_or(LONGEST_WAIT, |due| (due - now()).clamp(200, LONGEST_WAIT));
        match requests.recv_timeout(Duration::from_millis(wait as u64)) {
            Ok(line) => {
                let req: Value = serde_json::from_str(&line).unwrap_or(Value::Null);
                let mut reply = match tasks.handle(&req) {
                    Ok(result) => json!({"done":true,"result":result}),
                    Err(err) => {
                        let reason = err.to_string();
                        let known = ["length", "invalid", "full", "duplicate", "handled"];
                        if known.contains(&reason.as_str()) {
                            json!({"error":reason})
                        } else {
                            eprintln!("tasks: {reason}");
                            json!({"error":"operation"})
                        }
                    }
                };
                reply["rid"] = req["rid"].clone();
                emit(reply)?;
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn open() -> Tasks {
        Tasks::open(Path::new(":memory:")).unwrap()
    }
    fn task(id: &str, due: i64, daily: bool) -> Value {
        json!({"id":id,"title":format!("Task {id}"),"prompt":"test","due":due,"daily":daily,"auto":false})
    }
    const T: i64 = 1_760_000_000_000;

    #[test]
    fn a_one_time_reminder_stays_until_it_is_seen() {
        let mut t = open();
        t.add(&task("a", T, false)).unwrap();
        assert!(t.fire(T - 1).unwrap().is_empty());
        assert_eq!(t.fire(T).unwrap(), ["Task a"]);
        assert!(t.fire(T + DAY).unwrap().is_empty());
        let s = t.snapshot().unwrap();
        assert!(s["tasks"][0].get("due").is_none());
        assert_eq!(s["due"][0]["due"], T);
        let id = s["due"][0]["id"].as_i64().unwrap();
        t.seen(id, "dismissed").unwrap();
        let s = t.snapshot().unwrap();
        assert!(s["due"].as_array().unwrap().is_empty());
        assert_eq!(s["tasks"][0]["last"], "dismissed");
    }

    #[test]
    fn a_daily_reminder_keeps_its_time_and_shows_the_latest_missed_day() {
        let mut t = open();
        t.add(&task("a", T, true)).unwrap();
        let wall = |t: &Tasks, ms: i64| -> String {
            t.0.query_row(
                "SELECT strftime('%H:%M',?,'unixepoch','localtime')",
                [ms / 1000],
                |r| r.get(0),
            )
            .unwrap()
        };
        t.fire(T + 1000).unwrap();
        let next = t.next().unwrap().unwrap();
        assert!((next - T - DAY).abs() <= 3_600_000);
        assert_eq!(wall(&t, next), wall(&t, T));
        // The computer was off for a long time.
        let later = next + 200 * DAY + 5_000;
        assert_eq!(t.fire(later).unwrap().len(), 1);
        let after = t.next().unwrap().unwrap();
        assert!(after > later && after - later <= DAY + 3_600_000);
        assert_eq!(wall(&t, after), wall(&t, T));
        let s = t.snapshot().unwrap();
        assert_eq!(s["due"].as_array().unwrap().len(), 1);
        let shown = s["due"][0]["due"].as_i64().unwrap();
        assert!(shown <= later && later - shown < DAY + 3_600_000);
        assert_eq!(wall(&t, shown), wall(&t, T));
    }

    #[test]
    fn reminders_due_together_do_not_block_each_other() {
        let mut t = open();
        t.add(&task("a", T, false)).unwrap();
        t.add(&task("b", T + 1, false)).unwrap();
        assert_eq!(t.fire(T + 5).unwrap().len(), 2);
        let s = t.snapshot().unwrap();
        assert_eq!(s["due"][0]["task"], "a");
        assert_eq!(s["due"][1]["task"], "b");
        t.remove("a").unwrap();
        let s = t.snapshot().unwrap();
        assert_eq!(s["due"].as_array().unwrap().len(), 1);
        assert_eq!(s["tasks"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn a_restart_keeps_what_was_not_seen() {
        let dir = std::env::temp_dir().join(format!("mergen-tasks-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("tasks.sqlite3");
        {
            let mut t = Tasks::open(&path).unwrap();
            t.add(&task("a", T, false)).unwrap();
            t.fire(T).unwrap();
        }
        {
            let t = Tasks::open(&path).unwrap();
            let s = t.snapshot().unwrap();
            assert_eq!(s["due"][0]["task"], "a");
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_reminder_starts_once_and_a_failure_stays_visible() {
        let mut t = open();
        t.add(&task("a", T, false)).unwrap();
        t.fire(T).unwrap();
        let id = t.snapshot().unwrap()["due"][0]["id"].as_i64().unwrap();
        t.begin(id, false).unwrap();
        assert!(t.begin(id, false).is_err());
        t.seen(id, "failed").unwrap();
        assert_eq!(t.snapshot().unwrap()["due"][0]["result"], "failed");
        // Only the user can start it again.
        assert!(t.begin(id, false).is_err());
        t.begin(id, true).unwrap();
        t.seen(id, "failed").unwrap();
        t.seen(id, "dismissed").unwrap();
        assert_eq!(t.snapshot().unwrap()["tasks"][0]["last"], "failed");
        assert!(t.begin(id, true).is_err());
    }

    #[test]
    fn importing_twice_changes_nothing() {
        let mut t = open();
        let rows = [
            task("a", T, true),
            task("b", T, false),
            json!({"id":"c","title":"No prompt"}),
        ];
        assert_eq!(t.import(&rows).unwrap(), 1);
        t.fire(T).unwrap();
        let before = t.snapshot().unwrap();
        assert_eq!(before["tasks"][0]["id"], "a");
        t.import(&rows).unwrap();
        assert_eq!(t.snapshot().unwrap(), before);
    }

    #[test]
    fn names_and_sizes_are_checked() {
        let mut t = open();
        let mut a = task("a", T, false);
        a["title"] = json!("Işık DERSİ");
        t.add(&a).unwrap();
        a["id"] = json!("b");
        a["title"] = json!("ışık dersi");
        assert_eq!(t.add(&a).unwrap_err().to_string(), "duplicate");
        a["title"] = json!("Other");
        a["prompt"] = json!("x".repeat(20_000));
        assert_eq!(t.add(&a).unwrap_err().to_string(), "length");
        a["prompt"] = json!("x");
        a["steps"] = json!([]);
        assert_eq!(t.add(&a).unwrap_err().to_string(), "invalid");
        for i in 0..49 {
            t.add(&task(&format!("n{i}"), T, false)).unwrap();
        }
        assert_eq!(t.add(&task("z", T, false)).unwrap_err().to_string(), "full");
    }
}
