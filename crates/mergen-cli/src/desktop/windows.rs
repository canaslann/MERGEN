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
    "locate",
    "undoCreate",
    "restoreBackup",
    "restoreDeleted",
];
/// Folders of the user that need no setup. The shell passes their real paths.
const PLACES: [(&str, &str); 6] = [
    ("desktop", "MERGEN_DESKTOP"),
    ("documents", "MERGEN_DOCUMENTS"),
    ("downloads", "MERGEN_DOWNLOADS"),
    ("pictures", "MERGEN_PICTURES"),
    ("music", "MERGEN_MUSIC"),
    ("videos", "MERGEN_VIDEOS"),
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
// Written and read as text. Scripts that Windows runs on a double click
// (bat, cmd, ps1, vbs, reg) are left out on purpose.
fn text(p: &Path) -> bool {
    matches!(
        ext(p).as_str(),
        "txt" | "md" | "csv" | "json" | "xml" | "yaml" | "yml" | "toml" | "log" | "html" | "css"
            | "js" | "ts" | "py" | "java" | "cs" | "c" | "h" | "cpp" | "rs" | "go" | "sql" | "srt"
    )
}
fn document(p: &Path) -> bool {
    text(p)
        || matches!(
            ext(p).as_str(),
            "pdf" | "docx" | "png" | "jpg" | "jpeg" | "webp" | "bmp"
        )
}
// Opened by their default program. No type here can run code by itself, so
// "py" and "js" are missing. The Windows shell has the same list.
fn viewable(p: &Path) -> bool {
    matches!(
        ext(p).as_str(),
        "txt" | "md" | "csv" | "json" | "xml" | "yaml" | "yml" | "toml" | "log" | "html" | "css"
            | "srt" | "pdf" | "docx" | "png" | "jpg" | "jpeg" | "webp" | "bmp" | "xlsx" | "pptx"
            | "gif" | "mp3" | "wav" | "mp4" | "mkv" | "doc" | "xls" | "ppt" | "rtf" | "odt" | "avi"
            | "mov" | "webm" | "m4a" | "flac" | "ogg" | "zip" | "rar" | "7z" | "epub"
    )
}

/// MERGEN's own folder and everything around it stays where it is.
fn protected(path: &Path) -> bool {
    std::env::current_dir()
        .and_then(|p| p.canonicalize())
        .is_ok_and(|own| own.starts_with(path) || path.starts_with(own))
}

/// One file or folder of a listing.
pub struct Entry {
    pub name: String,
    pub folder: bool,
}

/// Names in one of the user's folders, newest first.
pub fn entries(policy: &Permissions, place: &str) -> Result<Vec<Entry>> {
    let mut rows = Vec::new();
    for item in fs::read_dir(known(policy, place)?)?.take(4000).flatten() {
        let (Some(name), Ok(meta)) = (
            item.file_name().to_str().map(str::to_owned),
            fs::symlink_metadata(item.path()),
        ) else {
            continue;
        };
        if link(&meta) || hidden(&name, &meta) || protected(&item.path()) {
            continue;
        }
        let time = meta.created().or_else(|_| meta.modified()).ok();
        let time = time.max(meta.modified().ok());
        rows.push((
            time,
            Entry {
                name,
                folder: meta.is_dir(),
            },
        ));
    }
    rows.sort_by_key(|row| std::cmp::Reverse(row.0));
    Ok(rows.into_iter().map(|(_, e)| e).collect())
}

fn hidden(name: &str, meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 6 != 0 {
            return true;
        }
    }
    let _ = meta;
    !name_ok(name) || name.starts_with('.')
}

fn absent(e: std::io::Error) -> Box<dyn std::error::Error> {
    if e.kind() == std::io::ErrorKind::NotFound {
        "notFound".into()
    } else {
        e.into()
    }
}

/// The path as the user sees it in Explorer.
fn shown(path: &Path) -> String {
    let text = path.to_string_lossy();
    text.strip_prefix(r"\\?\").unwrap_or(&text).to_owned()
}

/// Changes whenever someone else writes to the file.
fn stamp(path: &Path) -> Result<String> {
    let meta = fs::symlink_metadata(path).map_err(absent)?;
    let time = meta
        .modified()?
        .duration_since(std::time::UNIX_EPOCH)?
        .as_nanos();
    Ok(format!("{}:{time}", meta.len()))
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
        let dir = options.open(path).map_err(absent)?;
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
    open_file(path)
}

fn open_file(path: &Path) -> Result<File> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(0x00200000);
    }
    let file = options.open(path).map_err(absent)?;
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
fn move_new(from: &Path, to: &Path) -> Result<()> {
    if from.is_dir() {
        fs::rename(from, to)?;
    } else {
        // A new link fails if the destination exists.
        fs::hard_link(from, to)?;
        fs::remove_file(from)?;
    }
    Ok(())
}

/// The named folder of a request, or `None` for the folder chosen in settings.
pub fn place(req: &Value) -> Result<Option<&str>> {
    if req["desktop"] == true {
        return Ok(Some("desktop"));
    }
    match &req["place"] {
        Value::Null => Ok(None),
        Value::String(name) if PLACES.iter().any(|(p, _)| p == name) => Ok(Some(name)),
        _ => Err("folder".into()),
    }
}

fn known(policy: &Permissions, name: &str) -> Result<PathBuf> {
    let (_, variable) = PLACES.iter().find(|(p, _)| *p == name).ok_or("folder")?;
    let path = PathBuf::from(std::env::var_os(variable).ok_or("folder")?);
    if !path.is_absolute() {
        return Err("folder".into());
    }
    let path = path.canonicalize().map_err(|_| "folder")?;
    let configured = PathBuf::from(policy.root()?);
    if !configured.as_os_str().is_empty() && !path.starts_with(&configured) {
        return Err("folder".into());
    }
    Ok(path)
}

// A named folder is a per-request scope. Never update the saved policy.
pub fn root_for(policy: &Permissions, req: &Value) -> Result<PathBuf> {
    if let Some(name) = place(req)? {
        return known(policy, name);
    }
    let configured = PathBuf::from(policy.root()?);
    if !configured.is_absolute() || req["root"] != configured.to_str().unwrap_or_default() {
        return Err("folder".into());
    }
    Ok(configured)
}

/// Resolve what the shell should open. It receives only checked full paths.
pub fn opened(policy: &Permissions, req: &Value, op: &str) -> Result<String> {
    if op == "screenshot" {
        return Ok(shown(&known(policy, "pictures")?));
    }
    let root = root_for(policy, req)?;
    let mut scope = Scope {
        root: root.clone(),
        locks: vec![],
    };
    scope.lock(&root)?;
    let directory = op == "openFolder";
    let path = scope.resolve(req["path"].as_str().ok_or("folder")?, directory)?;
    if !directory {
        if !viewable(&path) {
            return Err("invalidFile".into());
        }
        open_file(&path)?;
    }
    Ok(shown(&path))
}

/// Find a file or folder that the user named without saying where it is.
/// Case, Turkish letters and a missing extension do not matter. Folders are
/// searched a few levels deep, and similar names come back as suggestions.
fn locate(policy: &Permissions, req: &Value) -> Result<Value> {
    let wanted = req["path"].as_str().ok_or("folder")?;
    if !wanted.split('/').all(name_ok) {
        return Err("folder".into());
    }
    let folder = req["folder"] == true;
    // "Ödevi sil" does not say whether it is a file or a folder.
    let any = req["any"] == true;
    let open = req["view"] == true;
    let key = crate::web::plain(wanted);
    let deep = key.contains('/');
    let mut roots: Vec<_> = PLACES
        .iter()
        .filter_map(|(name, _)| Some((*name, known(policy, name).ok()?)))
        .collect();
    let configured = PathBuf::from(policy.root()?);
    if configured.is_absolute() {
        roots.insert(0, ("", configured));
    }
    // Rank 0 is the name itself at the top of a folder, 1 the same further
    // down, 2 a name that only contains it.
    let mut hits: Vec<(u8, String, &str, bool)> = Vec::new();
    let mut seen = Vec::new();
    let clock = std::time::Instant::now();
    for (name, root) in roots {
        if seen.contains(&root) {
            continue;
        }
        seen.push(root.clone());
        let mut exact = None;
        let mut found = Vec::new();
        let mut queue = std::collections::VecDeque::from([(root, String::new(), 0)]);
        while let Some((dir, prefix, level)) = queue.pop_front() {
            if clock.elapsed().as_millis() > 2500 {
                break;
            }
            let Ok(items) = fs::read_dir(&dir) else {
                continue;
            };
            for item in items.take(4000).flatten() {
                let (Some(file), Ok(meta)) = (
                    item.file_name().to_str().map(str::to_owned),
                    fs::symlink_metadata(item.path()),
                ) else {
                    continue;
                };
                if link(&meta) || hidden(&file, &meta) || protected(&item.path()) {
                    continue;
                }
                let path = format!("{prefix}{file}");
                if meta.is_dir() && level < 3 && !matches!(file.as_str(), "node_modules" | "target")
                {
                    queue.push_back((item.path(), format!("{path}/"), level + 1));
                }
                if !any && meta.is_dir() != folder || open && !folder && !viewable(&item.path()) {
                    continue;
                }
                let label = crate::web::plain(if deep { &path } else { &file });
                let stem = label.rsplit_once('.').map_or(label.as_str(), |(s, _)| s);
                let same = label == key || !meta.is_dir() && stem == key;
                let top = level == 0 || deep;
                if same {
                    if top && path == wanted {
                        exact = Some((path.clone(), meta.is_dir()));
                    }
                    found.push((u8::from(!top), path, name, meta.is_dir()));
                } else if !deep && key.len() > 3 && label.contains(&key) {
                    found.push((2, path, name, meta.is_dir()));
                }
            }
        }
        // An exact name wins over a similar one in the same folder.
        match exact {
            Some((path, dir)) => hits.push((0, path, name, dir)),
            None => hits.append(&mut found),
        }
    }
    let best = hits.iter().map(|h| h.0).min().unwrap_or(0);
    hits.retain(|h| h.0 == best);
    // The order of the folders stays, names inside them are sorted.
    hits.sort_by_key(|(_, path, place, _)| {
        (PLACES.iter().position(|(p, _)| p == place).map_or(0, |i| i + 1), path.clone())
    });
    hits.truncate(6);
    let hits: Vec<_> = hits
        .into_iter()
        .map(|(_, path, name, dir)| {
            let mut hit = json!({"path":path});
            if !name.is_empty() {
                hit["place"] = json!(name);
            }
            if any && dir {
                hit["folder"] = json!(true);
            }
            hit
        })
        .collect();
    Ok(json!({"hits":hits,"similar":best == 2}))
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
    let inside = req["path"].as_str().unwrap_or("").trim_end_matches('/');
    let folder = scope.resolve(inside, true)?;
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
        match fs::symlink_metadata(folder.join(&name)) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Ok(if inside.is_empty() {
                    name
                } else {
                    format!("{inside}/{name}")
                })
            }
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

fn backups() -> PathBuf {
    std::env::var_os("MERGEN_CHAT_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| "data/sohbetler".into())
        .join("yedekler")
}

/// Keep the old content before a change. Without a copy nothing is changed.
fn back_up(path: &Path, content: &[u8]) -> Result<String> {
    let folder = backups();
    fs::create_dir_all(&folder)?;
    let time = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)?
        .as_micros();
    let file = path.file_name().and_then(|n| n.to_str()).ok_or("folder")?;
    let short: String = file.chars().rev().take(80).collect::<Vec<_>>().into_iter().rev().collect();
    let name = format!("{time}-{short}");
    create(&folder.join(&name), content)?;
    let mut old: Vec<_> = fs::read_dir(&folder)?
        .flatten()
        .map(|f| f.path())
        .collect();
    old.sort();
    for extra in old.iter().rev().skip(200) {
        let _ = fs::remove_file(extra);
    }
    Ok(name)
}

fn restore(path: &Path, req: &Value) -> Result<()> {
    let name = req["backup"].as_str().filter(|n| name_ok(n)).ok_or("folder")?;
    if req["stamp"] != stamp(path)? {
        return Err("changed".into());
    }
    let content = fs::read_to_string(backups().join(name)).map_err(absent)?;
    let mut current = String::new();
    source(path)?.take(TEXT_LIMIT + 1).read_to_string(&mut current)?;
    edit_file(path, &content, &current)?;
    Ok(())
}

fn edit_file(path: &Path, next: &str, before: &str) -> Result<String> {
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
    let backup = back_up(path, &actual)?;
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
    result.map(|_| backup)
}

/// Files and folders inside a folder, and their size.
fn measure(path: &Path) -> Result<(u64, u64)> {
    let (mut count, mut bytes) = (0, 0);
    let mut queue = vec![path.to_owned()];
    while let Some(dir) = queue.pop() {
        for item in fs::read_dir(dir)? {
            let item = item?;
            let meta = fs::symlink_metadata(item.path())?;
            count += 1;
            bytes += meta.len();
            // Larger folders may not fit the bin and would be gone for good.
            if count > 20_000 || bytes > 4 << 30 {
                return Err("tooLarge".into());
            }
            if meta.is_dir() && !link(&meta) {
                queue.push(item.path());
            }
        }
    }
    Ok((count, bytes))
}

fn helper(args: &[&Path]) -> Result<()> {
    let helper = std::env::current_exe()?.with_file_name("mergen_recycle.exe");
    if !std::process::Command::new(helper).args(args).status()?.success() {
        return Err("operation".into());
    }
    Ok(())
}

/// Everything goes to the Recycle Bin, nothing is erased. Returns how many
/// items a folder held.
fn recycle(path: &Path) -> Result<u64> {
    let meta = fs::symlink_metadata(path).map_err(absent)?;
    if link(&meta) || protected(path) {
        return Err("protected".into());
    }
    let (count, bytes) = if meta.is_dir() {
        measure(path)?
    } else {
        (0, meta.len())
    };
    if bytes > 4 << 30 {
        return Err("tooLarge".into());
    }
    helper(&[path])?;
    if path.try_exists()? {
        return Err("inUse".into());
    }
    Ok(count)
}

pub fn run(policy: &Permissions, req: &Value, op: &str) -> Result<Value> {
    if op == "locate" {
        return locate(policy, req);
    }
    let root = root_for(policy, req)?;
    if place(req)?.is_some() && req["approvedRoot"] != root.to_str().unwrap_or_default() {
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
                let m = fs::symlink_metadata(item.path())?;
                if link(&m) || hidden(&name, &m) || !(m.is_dir() || m.is_file()) {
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
        "editText" if text(&path) => {
            let next = req["content"].as_str().ok_or("invalidFile")?;
            let before = req["before"].as_str().ok_or("invalidFile")?;
            let backup = edit_file(&path, next, before)?;
            return Ok(
                json!({"ok":true,"backup":backup,"stamp":stamp(&path)?,"location":shown(&path)}),
            );
        }
        "restoreBackup" if text(&path) => restore(&path, req)?,
        "restoreDeleted" => {
            if fs::symlink_metadata(&path).is_ok() {
                return Err("duplicate".into());
            }
            helper(&[Path::new("--restore"), &path])?;
            fs::symlink_metadata(&path).map_err(absent)?;
        }
        "undoCreate" => {
            if path.is_file() && req["stamp"] != stamp(&path)? {
                return Err("changed".into());
            }
            recycle(&path)?;
        }
        "recycleDocument" => {
            let folder = path.is_dir();
            let count = recycle(&path)?;
            return Ok(json!({"ok":true,"folder":folder,"count":count,"location":shown(&path)}));
        }
        "createFolder" => {
            if fs::symlink_metadata(&path).is_ok() {
                return Err("duplicate".into());
            }
            fs::create_dir(&path)?
        }
        "copyDocument" | "moveDocument" => {
            // The destination may be another named folder, with its own scope.
            let mut other;
            let target = if req["toPlace"].is_null() {
                &mut scope
            } else {
                let root = root_for(policy, &json!({"place":req["toPlace"]}))?;
                other = Scope {
                    root: root.clone(),
                    locks: vec![],
                };
                other.lock(&root)?;
                &mut other
            };
            let dest = target.resolve(req["to"].as_str().ok_or("folder")?, false)?;
            let meta = fs::symlink_metadata(&path).map_err(absent)?;
            let folder = meta.is_dir() && !link(&meta) && op == "moveDocument";
            if folder && protected(&path) {
                return Err("protected".into());
            }
            let file = (!folder).then(|| open_file(&path)).transpose()?;
            if !folder && ext(&path) != ext(&dest) {
                return Err("invalidFile".into());
            }
            if fs::symlink_metadata(&dest).is_ok() {
                return Err("duplicate".into());
            }
            if op == "moveDocument" {
                move_new(&path, &dest)?
            } else {
                let mut from = file.ok_or("folder")?;
                let mut to = File::create_new(&dest)?;
                let copied = std::io::copy(&mut from, &mut to).and_then(|_| to.sync_all());
                drop(to);
                if let Err(error) = copied {
                    let _ = fs::remove_file(&dest);
                    return Err(error.into());
                }
            }
            return Ok(
                json!({"ok":true,"stamp":stamp(&dest)?,"location":shown(&dest),"folder":folder}),
            );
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
        return Ok(
            json!({"ok":true,"created":req["path"],"stamp":stamp(&path)?,"location":shown(&path)}),
        );
    }
    Ok(json!({"ok":true,"location":shown(&path)}))
}

#[cfg(test)]
mod tests {
    use super::*;

    // One test, because the folders come from the process environment.
    #[test]
    fn known_folders_undo_and_backups() {
        let home = std::env::temp_dir().join(format!("mergen-files-{}", std::process::id()));
        let _ = fs::remove_dir_all(&home);
        for (name, variable) in PLACES {
            fs::create_dir_all(home.join(name)).unwrap();
            std::env::set_var(variable, home.join(name));
        }
        std::env::set_var("MERGEN_CHAT_HOME", home.join("chats"));
        let policy = Permissions::open(Path::new(":memory:")).unwrap();
        let call = |mut req: Value, op: &str| {
            if place(&req)?.is_some() {
                req["approvedRoot"] = json!(root_for(&policy, &req)?);
            }
            run(&policy, &req, op).map_err(|e| e.to_string().into())
        };
        let error = |result: Result<Value>| result.unwrap_err().to_string();

        let file = json!({"place":"documents","path":"Ödev.txt","content":"bir"});
        let made = call(file.clone(), "createText").unwrap();
        assert!(made["location"].as_str().unwrap().ends_with("Ödev.txt"));
        assert_eq!(error(call(file, "createText")), "duplicate");

        // The user did not say where it is or how it is spelled.
        let hits = call(json!({"path":"odev"}), "locate").unwrap();
        assert_eq!(hits["hits"], json!([{"path":"Ödev.txt","place":"documents"}]));
        assert_eq!(error(call(json!({"path":"../odev"}), "locate")), "folder");

        // An edit keeps the old text and can be taken back once.
        let edit = json!({"place":"documents","path":"Ödev.txt","before":"bir","content":"iki"});
        let changed = call(edit, "editText").unwrap();
        let back = json!({"place":"documents","path":"Ödev.txt",
            "backup":changed["backup"],"stamp":changed["stamp"]});
        fs::write(home.join("documents/Ödev.txt"), "elle değişti").unwrap();
        assert_eq!(error(call(back.clone(), "restoreBackup")), "changed");
        fs::write(home.join("documents/Ödev.txt"), "iki").unwrap();
        let mut back = back;
        back["stamp"] = json!(stamp(&home.join("documents/Ödev.txt").canonicalize().unwrap()).unwrap());
        call(back.clone(), "restoreBackup").unwrap();
        assert_eq!(fs::read_to_string(home.join("documents/Ödev.txt")).unwrap(), "bir");
        back["backup"] = json!("../../documents/Ödev.txt");
        assert_eq!(error(call(back, "restoreBackup")), "folder");

        // Moving between folders never replaces a file.
        fs::write(home.join("desktop/Ödev.txt"), "başka").unwrap();
        let mut there = json!({"place":"documents","path":"Ödev.txt","toPlace":"desktop","to":"Ödev.txt"});
        assert_eq!(error(call(there.clone(), "moveDocument")), "duplicate");
        there["to"] = json!("Ödev 2.txt");
        call(there, "moveDocument").unwrap();
        assert!(!home.join("documents/Ödev.txt").exists());
        assert_eq!(fs::read_to_string(home.join("desktop/Ödev 2.txt")).unwrap(), "bir");

        // Folders can be renamed.
        call(json!({"desktop":true,"path":"Eski"}), "createFolder").unwrap();
        call(json!({"desktop":true,"path":"Eski","to":"Yeni"}), "moveDocument").unwrap();
        assert!(home.join("desktop/Yeni").is_dir() && !home.join("desktop/Eski").exists());
        fs::write(home.join("desktop/Yeni/a.txt"), "").unwrap();
        // Found further down, and by a part of the name.
        fs::write(home.join("desktop/Yeni/Tez Taslağı.docx"), "").unwrap();
        let hits = call(json!({"path":"tez taslagi"}), "locate").unwrap();
        assert_eq!(hits, json!({"hits":[{"path":"Yeni/Tez Taslağı.docx","place":"desktop"}],"similar":false}));
        assert_eq!(call(json!({"path":"taslagi"}), "locate").unwrap()["similar"], true);
        assert_eq!(measure(&home.join("desktop/Yeni")).unwrap().0, 2);
        // The program's own folder is never a target.
        let own = std::env::current_dir().unwrap().canonicalize().unwrap();
        assert!(protected(&own) && protected(own.parent().unwrap()) && protected(&own.join("a.txt")));
        assert_eq!(recycle(&own).unwrap_err().to_string(), "protected");
        assert_eq!(
            error(call(json!({"desktop":true,"path":"Yok.txt"}), "recycleDocument")),
            "notFound"
        );
        let used = json!({"desktop":true,"path":"Ödev 2.txt","stamp":"0:0"});
        assert_eq!(error(call(used, "undoCreate")), "changed");

        // Programs and unknown places stay out of reach.
        fs::write(home.join("downloads/kur.exe"), "").unwrap();
        for (req, reason) in [
            (json!({"place":"downloads","path":"kur.exe"}), "invalidFile"),
            (json!({"place":"windows","path":"a.txt"}), "folder"),
            (json!({"path":"a.txt"}), "folder"),
            (json!({"place":"downloads","path":"../desktop/Ödev.txt"}), "folder"),
        ] {
            assert_eq!(opened(&policy, &req, "openDocument").unwrap_err().to_string(), reason);
        }
        // A folder limit chosen by the user also applies to named folders.
        policy.set("root", home.join("documents").to_str().unwrap()).unwrap();
        assert_eq!(error(call(json!({"desktop":true,"path":"b"}), "createFolder")), "folder");
        call(json!({"place":"documents","path":"b"}), "createFolder").unwrap();
        fs::remove_dir_all(home).unwrap();
    }
}
