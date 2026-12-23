use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::path::Path;

pub struct Permissions(Connection);
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const TOOLS: [&str; 8] = [
    "screen",
    "hermes",
    "web",
    "files",
    "microphone",
    "clipboard",
    "apps",
    "terminal",
];

impl Permissions {
    pub fn open(path: &Path) -> Result<Self> {
        let db = Connection::open(path)?;
        db.execute_batch("CREATE TABLE IF NOT EXISTS policy(tool TEXT PRIMARY KEY, mode TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS decisions(id INTEGER PRIMARY KEY, stamp INTEGER DEFAULT(unixepoch()), tool TEXT, action TEXT, outcome TEXT);")?;
        db.busy_timeout(std::time::Duration::from_secs(3))?;
        db.execute_batch("CREATE TABLE IF NOT EXISTS results(decision INTEGER PRIMARY KEY, status TEXT NOT NULL);")?;
        Ok(Self(db))
    }
    pub fn root(&self) -> Result<String> {
        Ok(self.0.query_row(
            "SELECT coalesce((SELECT mode FROM policy WHERE tool='root'),'')",
            [],
            |r| r.get(0),
        )?)
    }
    pub fn file(&self, path: &Path) -> Result<String> {
        let root = self.root()?;
        let target = path.canonicalize().map_err(|_| "permission")?;
        if !target.is_file() || (!root.is_empty() && !target.starts_with(Path::new(&root))) {
            return Err("permission".into());
        }
        Ok(target.to_str().ok_or("permission")?.to_owned())
    }
    pub fn last_id(&self) -> i64 {
        self.0.last_insert_rowid()
    }
    pub fn finish(&self, id: i64, status: &str) -> Result<()> {
        if id > 0 && matches!(status, "ok" | "failed" | "stopped" | "scope") {
            self.0.execute("INSERT OR REPLACE INTO results SELECT id,?2 FROM decisions WHERE id=?1 AND outcome IN ('allow','once')",params![id,status])?;
        }
        Ok(())
    }
    /// `direct` runs what the user asked for. `critical` also asks before every
    /// change to files, windows and apps.
    pub fn direct(&self) -> Result<bool> {
        Ok(self.mode("confirm")? != "critical")
    }
    fn mode(&self, tool: &str) -> Result<String> {
        let default = match tool {
            "paused" => "no",
            "confirm" => "direct",
            "terminal" if !self.direct()? => "ask",
            _ if TOOLS.contains(&tool) => "allow",
            _ => return Err("permission".into()),
        };
        Ok(self.0.query_row(
            "SELECT coalesce((SELECT mode FROM policy WHERE tool=?1),?2)",
            params![tool, default],
            |r| r.get(0),
        )?)
    }
    pub fn set(&self, tool: &str, mode: &str) -> Result<()> {
        if tool == "root" {
            let mut root = String::new();
            if !mode.is_empty() {
                let path = Path::new(mode).canonicalize().map_err(|_| "permission")?;
                if !path.is_dir() {
                    return Err("permission".into());
                }
                root = path.to_str().ok_or("permission")?.to_owned();
            }
            self.0
                .execute("INSERT OR REPLACE INTO policy VALUES ('root',?)", [root])?;
        } else if tool == "reset" {
            self.0
                .execute("DELETE FROM policy WHERE tool!='paused'", [])?;
        } else {
            if !(tool == "paused" && matches!(mode, "yes" | "no")
                || tool == "confirm" && matches!(mode, "direct" | "critical")
                || TOOLS.contains(&tool) && matches!(mode, "allow" | "ask" | "block"))
            {
                return Err("permission".into());
            }
            self.0.execute(
                "INSERT OR REPLACE INTO policy VALUES (?,?)",
                params![tool, mode],
            )?;
        }
        Ok(())
    }
    pub fn snapshot(&self) -> Result<Value> {
        let mut result = json!({"root":self.root()?,"paused":self.mode("paused")?!="no",
            "confirm":self.mode("confirm")?});
        for tool in TOOLS {
            result[tool] = json!(self.mode(tool)?);
        }
        let mut stmt = self
            .0
            .prepare("SELECT stamp,tool,action,outcome,coalesce(status,'') FROM decisions LEFT JOIN results ON decision=id ORDER BY id DESC LIMIT 20")?;
        let rows = stmt.query_map([], |r| {
            Ok(json!([
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?
            ]))
        })?;
        result["history"] = json!(rows.collect::<rusqlite::Result<Vec<_>>>()?);
        Ok(result)
    }
    // A reply belongs only to the request retained by the desktop worker.
    pub fn check(
        &self,
        tool: &str,
        action: &str,
        reply: Option<bool>,
        private: bool,
    ) -> Result<bool> {
        if !TOOLS.contains(&tool) {
            return Err("permission".into());
        }
        let mode = self.mode(tool)?;
        let outcome = if reply == Some(false) {
            "cancel"
        } else if self.mode("paused")? != "no" || mode == "block" {
            "block"
        } else if mode == "ask"
            || !self.direct()?
                && (tool == "terminal"
                    || matches!(
                        action,
                        "screenAct"
                            | "editText"
                            | "recycleDocument"
                            | "restoreBackup"
                            | "undoCreate"
                            | "closeApp"
                            | "typeText"
                            | "dropFile"
                            | "createText"
                            | "createFolder"
                            | "copyDocument"
                            | "moveDocument"
                            | "restoreDeleted"
                            | "power"
                            | "emptyBin"
                    ))
        {
            if reply != Some(true) {
                return Ok(false);
            }
            "once"
        } else if mode == "allow" {
            "allow"
        } else {
            "block"
        };
        if !private {
            self.0.execute(
                "INSERT INTO decisions(tool,action,outcome) VALUES(?,?,?)",
                params![tool, action, outcome],
            )?;
            self.0.execute(
                "INSERT OR REPLACE INTO results VALUES (?,?)",
                params![
                    self.last_id(),
                    if matches!(outcome, "block" | "cancel") {
                        ""
                    } else {
                        "stopped"
                    }
                ],
            )?;
            self.0.execute(
                "DELETE FROM decisions WHERE id <= (SELECT max(id)-100 FROM decisions)",
                [],
            )?;
        }
        self.0.execute(
            "DELETE FROM results WHERE decision NOT IN (SELECT id FROM decisions)",
            [],
        )?;
        if matches!(outcome, "block" | "cancel") {
            return Err("permission".into());
        }
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn boundaries() {
        let p = Permissions::open(Path::new(":memory:")).unwrap();
        let project = Path::new(env!("CARGO_MANIFEST_DIR"));
        p.set("root", project.join("src").to_str().unwrap())
            .unwrap();
        assert!(p.file(&project.join("src/lib.rs")).is_ok());
        assert!(p.file(&project.join("src/../Cargo.toml")).is_err());
        assert!(p
            .set("root", project.join("Cargo.toml").to_str().unwrap())
            .is_err());
        p.check("files", "extract", None, false).unwrap();
        p.finish(p.last_id(), "failed").unwrap();
        assert_eq!(p.snapshot().unwrap()["history"][0][4], "failed");
        p.set("reset", "").unwrap();
        assert!(p.root().unwrap().is_empty());
    }
    #[test]
    fn requests_run_directly_unless_a_tool_asks_or_is_blocked() {
        let p = Permissions::open(Path::new(":memory:")).unwrap();
        assert_eq!(p.snapshot().unwrap()["confirm"], "direct");
        assert_eq!(p.snapshot().unwrap()["terminal"], "allow");
        for (tool, action) in [
            ("apps", "closeApp"),
            ("files", "recycleDocument"),
            ("files", "editText"),
            ("screen", "screenAct"),
            ("terminal", "terminalInfo"),
        ] {
            assert!(p.check(tool, action, None, false).unwrap(), "{action}");
            p.set(tool, "ask").unwrap();
            assert!(!p.check(tool, action, None, false).unwrap(), "{action}");
            p.set(tool, "block").unwrap();
            assert!(p.check(tool, action, Some(true), false).is_err());
            p.set(tool, "allow").unwrap();
        }
        p.set("paused", "yes").unwrap();
        assert!(p.check("apps", "closeApp", None, false).is_err());
        assert!(p.set("confirm", "never").is_err());
    }
    #[test]
    fn critical_mode_asks_before_changes() {
        let p = Permissions::open(Path::new(":memory:")).unwrap();
        p.set("confirm", "critical").unwrap();
        assert_eq!(p.snapshot().unwrap()["confirm"], "critical");
        assert_eq!(p.snapshot().unwrap()["terminal"], "ask");
        assert!(p.check("apps", "openApp", None, false).unwrap());
        assert!(!p.check("apps", "closeApp", None, false).unwrap());
        p.set("apps", "ask").unwrap();
        assert!(!p.check("apps", "openApp", None, false).unwrap());
        p.set("apps", "block").unwrap();
        assert!(p.check("apps", "openApp", Some(true), false).is_err());
    }
    #[test]
    fn policy() {
        let p = Permissions::open(Path::new(":memory:")).unwrap();
        p.set("web", "ask").unwrap();
        assert!(!p.check("web", "chat", None, false).unwrap());
        assert!(p.check("web", "chat", Some(false), false).is_err());
        assert!(p.check("web", "chat", Some(true), false).unwrap());
        assert!(!p.check("web", "chat", None, false).unwrap());
        p.set("web", "block").unwrap();
        assert!(p.check("web", "chat", Some(true), false).is_err());
        p.set("confirm", "critical").unwrap();
        assert!(!p.check("files", "dropFile", None, false).unwrap());
        p.set("paused", "yes").unwrap();
        p.set("reset", "").unwrap();
        for t in TOOLS {
            assert!(p.check(t, "test", Some(true), true).is_err())
        }
        assert_eq!(
            p.snapshot().unwrap()["history"].as_array().unwrap().len(),
            3
        );
        assert!(p.set("files", "invalid").is_err());
        assert!(p.check("unknown", "test", None, false).is_err());
    }
}
