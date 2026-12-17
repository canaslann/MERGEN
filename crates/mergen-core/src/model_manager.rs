//! Persistent local model registration and selection. This module never loads weights.

use std::{
    collections::BTreeMap,
    fs::{self, File, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

const HEADER: &str = "MERGEN_MODELS_V1";
static TEMP_ID: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModelRecord {
    id: String,
    path: PathBuf,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FileStatus {
    Available { bytes: u64 },
    Missing,
    Empty,
    NotFile,
    Unreadable,
}

impl ModelRecord {
    pub fn id(&self) -> &str {
        &self.id
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// File availability only; it does not imply format or inference compatibility.
    pub fn status(&self) -> FileStatus {
        let metadata = match fs::metadata(&self.path) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return FileStatus::Missing,
            Err(_) => return FileStatus::Unreadable,
        };
        if !metadata.is_file() {
            return FileStatus::NotFile;
        }
        if File::open(&self.path).is_err() {
            return FileStatus::Unreadable;
        }
        if metadata.len() == 0 {
            return FileStatus::Empty;
        }
        FileStatus::Available {
            bytes: metadata.len(),
        }
    }

    pub(crate) fn ensure_available(&self) -> io::Result<()> {
        match self.status() {
            FileStatus::Available { .. } => Ok(()),
            status => Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!(
                    "Model '{}' file is not available: {status:?} ({})",
                    self.id,
                    self.path.display()
                ),
            )),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ModelRegistry {
    models: BTreeMap<String, ModelRecord>,
    active: Option<String>,
}

impl ModelRegistry {
    pub fn models(&self) -> &BTreeMap<String, ModelRecord> {
        &self.models
    }

    pub fn active(&self) -> Option<&ModelRecord> {
        self.active.as_ref().and_then(|id| self.models.get(id))
    }

    fn encode(&self) -> io::Result<String> {
        let mut text = format!(
            "{HEADER}\nactive\t{}\n",
            self.active.as_deref().unwrap_or("")
        );
        for model in self.models.values() {
            let path = model
                .path
                .to_str()
                .ok_or_else(|| invalid("Model path must be valid Unicode"))?;
            text.push_str(&format!("model\t{}\t{}\n", model.id, escape(path)));
        }
        Ok(text)
    }

    fn decode(text: &str) -> io::Result<Self> {
        let malformed = || {
            io::Error::new(
                io::ErrorKind::InvalidData,
                "Invalid or unsupported model registry; the file was not changed",
            )
        };
        let mut lines = text.lines();
        if lines.next() != Some(HEADER) {
            return Err(malformed());
        }
        let active = lines
            .next()
            .and_then(|line| line.strip_prefix("active\t"))
            .ok_or_else(malformed)?;
        let mut registry = Self::default();
        if !active.is_empty() {
            validate_id(active).map_err(|_| malformed())?;
            registry.active = Some(active.into());
        }
        for line in lines {
            let fields: Vec<_> = line.split('\t').collect();
            let ["model", id, encoded_path] = fields.as_slice() else {
                return Err(malformed());
            };
            validate_id(id).map_err(|_| malformed())?;
            let path = PathBuf::from(unescape(encoded_path).ok_or_else(malformed)?);
            if !path.is_absolute() || path.as_os_str().is_empty() {
                return Err(malformed());
            }
            let record = ModelRecord {
                id: (*id).into(),
                path,
            };
            if registry.models.insert((*id).into(), record).is_some() {
                return Err(malformed());
            }
        }
        if registry
            .active
            .as_ref()
            .is_some_and(|id| !registry.models.contains_key(id))
        {
            return Err(malformed());
        }
        Ok(registry)
    }
}

/// Readers see complete snapshots. Mutations are serialized by an OS file lock.
pub struct ModelManager {
    directory: PathBuf,
}

impl ModelManager {
    pub fn new(directory: impl Into<PathBuf>) -> Self {
        Self {
            directory: directory.into(),
        }
    }

    pub fn registry_path(&self) -> PathBuf {
        self.directory.join("models.registry")
    }

    /// An absent registry is empty. Reading does not create any files.
    pub fn snapshot(&self) -> io::Result<ModelRegistry> {
        match fs::read_to_string(self.registry_path()) {
            Ok(text) => ModelRegistry::decode(&text),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(ModelRegistry::default()),
            Err(error) => Err(error),
        }
    }

    pub fn register(&self, id: &str, path: &Path) -> io::Result<()> {
        validate_id(id)?;
        let path = fs::canonicalize(path)?;
        if path.to_str().is_none() {
            return Err(invalid("Model path must be valid Unicode"));
        }
        let record = ModelRecord {
            id: id.into(),
            path,
        };
        record.ensure_available()?;
        self.update(|registry| {
            if registry.models.contains_key(id) {
                return Err(invalid(format!("Model '{id}' is already registered")));
            }
            registry.models.insert(id.into(), record);
            Ok(())
        })
    }

    pub fn select(&self, id: &str) -> io::Result<()> {
        validate_id(id)?;
        self.update(|registry| {
            let model = registry.models.get(id).ok_or_else(|| unknown(id))?;
            model.ensure_available()?;
            registry.active = Some(id.into());
            Ok(())
        })
    }

    /// Remove only the registry entry. Model files are never deleted.
    pub fn remove(&self, id: &str) -> io::Result<()> {
        validate_id(id)?;
        self.update(|registry| {
            registry.models.remove(id).ok_or_else(|| unknown(id))?;
            if registry.active.as_deref() == Some(id) {
                registry.active = None;
            }
            Ok(())
        })
    }

    pub fn clear_selection(&self) -> io::Result<()> {
        self.update(|registry| {
            registry.active = None;
            Ok(())
        })
    }

    fn update(&self, change: impl FnOnce(&mut ModelRegistry) -> io::Result<()>) -> io::Result<()> {
        fs::create_dir_all(&self.directory)?;
        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(self.directory.join("models.lock"))?;
        lock.try_lock().map_err(|error| {
            io::Error::other(format!(
                "Cannot lock model registry; retry after other model commands finish: {error}"
            ))
        })?;
        // Read after taking the lock so competing writers cannot overwrite one another.
        let mut registry = self.snapshot()?;
        change(&mut registry)?;
        self.save(&registry)
        // Closing `lock` releases the OS lock, including when a command fails.
    }

    fn save(&self, registry: &ModelRegistry) -> io::Result<()> {
        let text = registry.encode()?;
        let (path, mut file) = loop {
            let id = TEMP_ID.fetch_add(1, Ordering::Relaxed);
            let path = self
                .directory
                .join(format!(".models-{}-{id}.tmp", std::process::id()));
            match OpenOptions::new().write(true).create_new(true).open(&path) {
                Ok(file) => break (path, file),
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(error),
            }
        };
        let result = file
            .write_all(text.as_bytes())
            .and_then(|_| file.sync_all());
        drop(file);
        let result = result.and_then(|_| fs::rename(&path, self.registry_path()));
        if result.is_err() {
            let _ = fs::remove_file(path);
        }
        result
    }
}

fn invalid(message: impl Into<String>) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, message.into())
}

fn unknown(id: &str) -> io::Error {
    invalid(format!("Model '{id}' is not registered"))
}

fn validate_id(id: &str) -> io::Result<()> {
    if id.is_empty()
        || id.len() > 64
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"._-".contains(&byte))
    {
        return Err(invalid(
            "Model ID must contain 1-64 ASCII letters, digits, '.', '_' or '-'",
        ));
    }
    Ok(())
}

fn escape(value: &str) -> String {
    value
        .replace('\\', "\\\\")
        .replace('\t', "\\t")
        .replace('\n', "\\n")
        .replace('\r', "\\r")
}

fn unescape(value: &str) -> Option<String> {
    let mut chars = value.chars();
    let mut result = String::new();
    while let Some(character) = chars.next() {
        result.push(if character == '\\' {
            match chars.next()? {
                '\\' => '\\',
                't' => '\t',
                'n' => '\n',
                'r' => '\r',
                _ => return None,
            }
        } else {
            character
        });
    }
    Some(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Workspace(PathBuf);

    impl Workspace {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!(
                "mergen-test-{}-{}",
                std::process::id(),
                TEMP_ID.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }

        fn model(&self, name: &str) -> PathBuf {
            let path = self.0.join(name);
            fs::write(&path, b"test fixture, not model weights").unwrap();
            path
        }

        fn manager(&self) -> ModelManager {
            ModelManager::new(self.0.join("registry"))
        }
    }

    impl Drop for Workspace {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn empty_reads_do_not_create_storage() {
        let workspace = Workspace::new();
        let manager = workspace.manager();
        assert!(manager.snapshot().unwrap().models().is_empty());
        assert!(!manager.directory.exists());
    }

    #[test]
    fn registration_selection_and_removal_persist_without_deleting_weights() {
        let workspace = Workspace::new();
        let path = workspace.model("Türkçe model.gguf");
        let manager = workspace.manager();
        manager.register("demo", &path).unwrap();
        assert!(manager.snapshot().unwrap().active().is_none());
        workspace.manager().select("demo").unwrap();
        let snapshot = manager.snapshot().unwrap();
        let active = snapshot.active().unwrap();
        assert_eq!(active.id(), "demo");
        assert_eq!(active.path(), fs::canonicalize(&path).unwrap());
        assert!(matches!(active.status(), FileStatus::Available { .. }));
        manager.remove("demo").unwrap();
        assert!(manager.snapshot().unwrap().active().is_none());
        assert!(manager.snapshot().unwrap().models().is_empty());
        assert!(path.is_file());
    }

    #[test]
    fn invalid_changes_leave_existing_registry_unchanged() {
        let workspace = Workspace::new();
        let path = workspace.model("one.gguf");
        let manager = workspace.manager();
        manager.register("one", &path).unwrap();
        manager.select("one").unwrap();
        let before = fs::read(manager.registry_path()).unwrap();
        assert!(manager.register("one", &path).is_err());
        assert!(manager.register("../bad", &path).is_err());
        assert!(manager.select("absent").is_err());
        assert!(manager.remove("absent").is_err());
        assert!(manager.register("directory", &workspace.0).is_err());
        fs::write(&path, b"").unwrap();
        assert_eq!(
            manager.snapshot().unwrap().active().unwrap().status(),
            FileStatus::Empty
        );
        assert!(manager.select("one").is_err());
        fs::remove_file(&path).unwrap();
        assert_eq!(
            manager.snapshot().unwrap().active().unwrap().status(),
            FileStatus::Missing
        );
        assert!(manager.select("one").is_err());
        assert_eq!(fs::read(manager.registry_path()).unwrap(), before);
    }

    #[test]
    fn clear_selection_keeps_records_and_files() {
        let workspace = Workspace::new();
        let path = workspace.model("one.gguf");
        let manager = workspace.manager();
        manager.register("one", &path).unwrap();
        manager.select("one").unwrap();
        manager.clear_selection().unwrap();
        let snapshot = manager.snapshot().unwrap();
        assert!(snapshot.active().is_none());
        assert_eq!(snapshot.models().len(), 1);
        assert!(path.exists());
    }

    #[test]
    fn malformed_registry_is_rejected_and_preserved() {
        let workspace = Workspace::new();
        let manager = workspace.manager();
        fs::create_dir_all(&manager.directory).unwrap();
        for content in [
            "",
            "MERGEN_MODELS_V2\nactive\t\n",
            "MERGEN_MODELS_V1\nactive\tabsent\n",
            "MERGEN_MODELS_V1\nactive\t\nmodel\tone\trelative.gguf\n",
        ] {
            fs::write(manager.registry_path(), content).unwrap();
            assert!(manager.snapshot().is_err());
            assert!(manager.clear_selection().is_err());
            assert_eq!(
                fs::read_to_string(manager.registry_path()).unwrap(),
                content
            );
        }
    }

    #[test]
    fn registry_round_trips_special_paths_and_rejects_duplicates() {
        let path = std::env::temp_dir().join("Türkçe\tname\nfile\\weights.gguf");
        let record = ModelRecord {
            id: "demo".into(),
            path,
        };
        let registry = ModelRegistry {
            models: BTreeMap::from([("demo".into(), record)]),
            active: Some("demo".into()),
        };
        let encoded = registry.encode().unwrap();
        assert_eq!(ModelRegistry::decode(&encoded).unwrap(), registry);
        assert!(
            ModelRegistry::decode(&format!("{encoded}{}\n", encoded.lines().last().unwrap()))
                .is_err()
        );
        assert!(unescape("bad\\q").is_none());
        assert!(unescape("bad\\").is_none());
    }

    #[test]
    fn competing_writer_fails_without_modifying_registry_then_can_retry() {
        let workspace = Workspace::new();
        let path = workspace.model("one.gguf");
        let manager = workspace.manager();
        manager.register("one", &path).unwrap();
        let before = fs::read(manager.registry_path()).unwrap();
        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .open(manager.directory.join("models.lock"))
            .unwrap();
        lock.lock().unwrap();
        assert!(workspace.manager().select("one").is_err());
        assert_eq!(fs::read(manager.registry_path()).unwrap(), before);
        drop(lock);
        workspace.manager().select("one").unwrap();
    }
}
