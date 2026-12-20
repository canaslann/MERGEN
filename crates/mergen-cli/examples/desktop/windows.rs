//! Local document operations. Requests contain only relative paths under the
//! user's selected directory. Never interpret a path or document as a command.
use super::{json, Permissions, Result, Value};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
};

pub const ACTIONS: &[&str] = &[
    "editText",
    "recycleDocument",
    "listFolder",
    "readText",
    "createText",
    "createFolder",
    "copyDocument",
    "moveDocument",
];
const TEXT_LIMIT: u64 = 256 * 1024;

fn name_ok(s: &str) -> bool {
    let base = s
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    !s.is_empty()
        && s.len() <= 255
        && !s.ends_with([' ', '.'])
        && !s.contains(['\\', '/', ':', '*', '?', '"', '<', '>', '|'])
        && !s
            .chars()
            .any(|c| c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
        && !matches!(
            base.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONOUT$" | "CONIN$"
        )
        && !["COM", "LPT"].iter().any(|p| {
            base.strip_prefix(p)
                .is_some_and(|d| d.chars().count() == 1 && "0123456789¹²³".contains(d))
        })
}

fn ext(p: &Path) -> String {
    p.extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
}
fn text(p: &Path) -> bool {
    matches!(ext(p).as_str(), "txt" | "md" | "csv")
}
fn document(p: &Path) -> bool {
    text(p)
        || matches!(
            ext(p).as_str(),
            "pdf" | "docx" | "png" | "jpg" | "jpeg" | "webp" | "bmp"
        )
}

fn link(m: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if m.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    m.is_symlink()
}

// Windows opens ordinary NTFS names case-insensitively. Keep the exact
// directory boundary and reject aliases, but allow the OS's spelling of a leaf.
fn existing_child(parent: &Path, path: &Path) -> Result<PathBuf> {
    let info = match fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(path.to_owned()),
        Err(e) => return Err(e.into()),
    };
    if link(&info) {
        return Err("folder".into());
    }
    let actual = path.canonicalize()?;
    if actual.parent() != Some(parent) {
        return Err("folder".into());
    }
    if actual != path {
        #[cfg(windows)]
        {
            use std::os::windows::ffi::OsStrExt;
            #[link(name = "kernel32")]
            extern "system" {
                fn CompareStringOrdinal(
                    a: *const u16,
                    n: i32,
                    b: *const u16,
                    m: i32,
                    ignore_case: i32,
                ) -> i32;
            }
            let left: Vec<_> = path.file_name().ok_or("folder")?.encode_wide().collect();
            let right: Vec<_> = actual.file_name().ok_or("folder")?.encode_wide().collect();
            // SAFETY: the two UTF-16 buffers remain alive with the supplied lengths.
            if unsafe {
                CompareStringOrdinal(
                    left.as_ptr(),
                    left.len() as i32,
                    right.as_ptr(),
                    right.len() as i32,
                    1,
                )
            } != 2
            {
                return Err("folder".into());
            }
        }
        #[cfg(not(windows))]
        return Err("folder".into());
    }
    Ok(actual)
}

// Retain directory handles without FILE_SHARE_DELETE while accessing children.
struct Scope {
    root: PathBuf,
    locks: Vec<File>,
}
impl Scope {
    fn lock(&mut self, path: &Path) -> Result<()> {
        let mut options = OpenOptions::new();
        options.read(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            options.share_mode(3).custom_flags(0x02000000 | 0x00200000);
        }
        let dir = options.open(path)?;
        let meta = dir.metadata()?;
        if !meta.is_dir() || link(&meta) || path.canonicalize()? != path {
            return Err("folder".into());
        }
        self.locks.push(dir);
        Ok(())
    }
    fn resolve(&mut self, relative: &str, directory: bool) -> Result<PathBuf> {
        let mut path = self.root.clone();
        if relative.is_empty() && directory {
            return Ok(path);
        }
        let mut parts = relative.split('/').peekable();
        while let Some(part) = parts.next() {
            if !name_ok(part) {
                return Err("folder".into());
            }
            path = existing_child(&path, &path.join(part))?;
            if directory || parts.peek().is_some() {
                self.lock(&path)?;
            }
        }
        Ok(path)
    }
}

fn source(path: &Path) -> Result<File> {
    if !document(path) {
        return Err("invalidFile".into());
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(0x00200000);
    }
    let file = options.open(path)?;
    let m = file.metadata()?;
    if link(&m) || !m.is_file() || path.canonicalize()? != path {
        return Err("folder".into());
    }
    Ok(file)
}

fn create(path: &Path, data: &[u8]) -> Result<()> {
    let mut file = File::create_new(path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::AlreadyExists {
            "duplicate"
        } else {
            "operation"
        }
    })?;
    file.write_all(data)?;
    file.sync_all()?;
    Ok(())
}

#[cfg(windows)]
fn move_new(from: &Path, to: &Path) -> Result<()> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn MoveFileW(from: *const u16, to: *const u16) -> i32;
    }
    let wide = |p: &Path| {
        p.as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>()
    };
    let (a, b) = (wide(from), wide(to));
    // SAFETY: both input buffers are NUL-terminated and alive during the call.
    // MoveFileW fails if the destination exists, unlike std::fs::rename.
    if unsafe { MoveFileW(a.as_ptr(), b.as_ptr()) } == 0 {
        return Err(std::io::Error::last_os_error().into());
    }
    Ok(())
}
#[cfg(not(windows))]
fn move_new(_: &Path, _: &Path) -> Result<()> {
    Err("operation".into())
}

// A named Windows desktop is a per-request scope. Never update the saved policy.
pub fn root_for(policy: &Permissions, req: &Value) -> Result<PathBuf> {
    let configured = PathBuf::from(policy.root()?);
    if req["desktop"] == true {
        let desktop = PathBuf::from(std::env::var_os("MERGEN_DESKTOP").ok_or("folder")?);
        if !desktop.is_absolute() {
            return Err("folder".into());
        }
        let desktop = desktop.canonicalize().map_err(|_| "folder")?;
        if !configured.as_os_str().is_empty() && !desktop.starts_with(&configured) {
            return Err("folder".into());
        }
        return Ok(desktop);
    }
    if !configured.is_absolute() || req["root"] != configured.to_str().unwrap_or_default() {
        return Err("folder".into());
    }
    Ok(configured)
}

// Resolve the actual name before showing the permission prompt. The write
// still uses create_new, so even a race cannot overwrite a user's file.
pub fn unnamed(policy: &Permissions, req: &Value, op: &str) -> Result<String> {
    let root = root_for(policy, req)?;
    let mut scope = Scope {
        root: root.clone(),
        locks: vec![],
    };
    scope.lock(&root)?;
    let (base, ext) = match (op, req["english"] == true) {
        ("createText", false) => ("Yeni Dosya", ".txt"),
        ("createText", true) => ("New File", ".txt"),
        ("createFolder", false) => ("Yeni Klasör", ""),
        ("createFolder", true) => ("New Folder", ""),
        _ => return Err("invalidFile".into()),
    };
    for n in 1..=10000 {
        let name = if n == 1 {
            format!("{base}{ext}")
        } else {
            format!("{base} ({n}){ext}")
        };
        match fs::symlink_metadata(root.join(&name)) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(name),
            Err(e) => return Err(e.into()),
            Ok(_) => continue,
        }
    }
    Err("duplicate".into())
}

pub fn terminal(kind: &str) -> Result<Value> {
    let exe = match kind {
        "hostname" => "hostname.exe",
        "whoami" => "whoami.exe",
        _ => return Err("permission".into()),
    };
    let system = PathBuf::from(std::env::var_os("SystemRoot").ok_or("operation")?).join("System32");
    if !system.is_absolute() {
        return Err("operation".into());
    }
    let mut cmd = std::process::Command::new(system.join(exe));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let out = cmd.current_dir(system).output()?;
    if !out.status.success() {
        return Err("operation".into());
    }
    Ok(json!({"output":String::from_utf8_lossy(&out.stdout).trim()}))
}

fn edit_file(path: &Path, req: &Value) -> Result<()> {
    let next = req["content"].as_str().ok_or("invalidFile")?;
    let before = req["before"].as_str().ok_or("invalidFile")?;
    if next.len() as u64 > TEXT_LIMIT || before.len() as u64 > TEXT_LIMIT {
        return Err("length".into());
    }
    let mut actual = Vec::new();
    source(path)?
        .take(TEXT_LIMIT + 1)
        .read_to_end(&mut actual)?;
    if actual != before.as_bytes() {
        return Err("changed".into());
    }
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)?
        .as_nanos();
    let temp = path.with_file_name(format!(".mergen-{}-{stamp}.tmp", std::process::id()));
    let mut file = File::create_new(&temp)?;
    let result = (|| -> Result<()> {
        file.write_all(next.as_bytes())?;
        file.sync_all()?;
        drop(file);
        let mut current = Vec::new();
        source(path)?
            .take(TEXT_LIMIT + 1)
            .read_to_end(&mut current)?;
        if actual != current {
            return Err("changed".into());
        }
        fs::rename(&temp, path)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

fn recycle(path: &Path) -> Result<()> {
    let _checked = source(path)?;
    let helper = std::env::current_exe()?.with_file_name("mergen_recycle.exe");
    let status = std::process::Command::new(helper).arg(path).status()?;
    if !status.success() || path.try_exists()? {
        return Err("operation".into());
    }
    Ok(())
}

pub fn run(policy: &Permissions, req: &Value, op: &str) -> Result<Value> {
    let root = root_for(policy, req)?;
    if req["desktop"] == true && req["approvedRoot"] != root.to_str().unwrap_or_default() {
        return Err("folder".into());
    }
    let mut scope = Scope {
        root: root.clone(),
        locks: vec![],
    };
    scope.lock(&root)?;
    let path = scope.resolve(req["path"].as_str().ok_or("folder")?, op == "listFolder")?;
    match op {
        "listFolder" => {
            let mut entries = Vec::new();
            for item in fs::read_dir(path)? {
                let item = item?;
                let Some(name) = item.file_name().to_str().map(str::to_owned) else {
                    continue;
                };
                if !name_ok(&name) {
                    continue;
                }
                let m = fs::symlink_metadata(item.path())?;
                if link(&m) || !(m.is_dir() || m.is_file() && document(&item.path())) {
                    continue;
                }
                if entries.len() >= 2000 {
                    return Err("length".into());
                }
                entries.push(json!({"name":name,"folder":m.is_dir(),"size":m.len(),"text":text(&item.path())}));
            }
            return Ok(json!({"entries":entries}));
        }
        "readText" if text(&path) => {
            let mut data = Vec::new();
            source(&path)?.take(TEXT_LIMIT + 1).read_to_end(&mut data)?;
            if data.len() as u64 > TEXT_LIMIT {
                return Err("length".into());
            }
            return Ok(json!({"content":String::from_utf8(data).map_err(|_|"invalidFile")?}));
        }
        "createText" if text(&path) => {
            let content = req["content"].as_str().ok_or("invalidFile")?;
            if content.len() as u64 > TEXT_LIMIT {
                return Err("length".into());
            }
            create(&path, content.as_bytes())?;
        }
        "editText" if text(&path) => edit_file(&path, req)?,
        "recycleDocument" => recycle(&path)?,
        "createFolder" => {
            if fs::symlink_metadata(&path).is_ok() {
                return Err("duplicate".into());
            }
            fs::create_dir(&path)?
        }
        "copyDocument" | "moveDocument" => {
            let dest = scope.resolve(req["to"].as_str().ok_or("folder")?, false)?;
            let file = source(&path)?;
            if ext(&path) != ext(&dest) {
                return Err("invalidFile".into());
            }
            if fs::symlink_metadata(&dest).is_ok() {
                return Err("duplicate".into());
            }
            if op == "moveDocument" {
                move_new(&path, &dest)?
            } else {
                let limit = 40 * 1024 * 1024;
                let mut bytes = Vec::new();
                file.take(limit + 1).read_to_end(&mut bytes)?;
                if bytes.len() as u64 > limit {
                    return Err("length".into());
                }
                create(&dest, &bytes)?;
            }
        }
        _ => return Err("invalidFile".into()),
    }
    if matches!(op, "createText" | "createFolder") {
        let m = fs::symlink_metadata(&path)?;
        if link(&m)
            || if op == "createFolder" {
                !m.is_dir()
            } else {
                !m.is_file() || m.len() != req["content"].as_str().unwrap_or_default().len() as u64
            }
        {
            return Err("operation".into());
        }
        return Ok(json!({"ok":true,"created":req["path"]}));
    }
    Ok(json!({"ok":true}))
}
