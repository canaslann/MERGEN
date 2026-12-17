use mergen_core::{
    model_manager::{ModelManager, ModelRecord},
    model_runtime::{ModelEngine, ModelRuntime, RuntimeOperation, RuntimeState},
};
use std::{
    cell::RefCell,
    fs, io,
    path::PathBuf,
    rc::Rc,
    sync::atomic::{AtomicU64, Ordering},
};

static NEXT_ID: AtomicU64 = AtomicU64::new(0);

struct Workspace(PathBuf);

impl Workspace {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!(
            "mergen-runtime-test-{}-{}",
            std::process::id(),
            NEXT_ID.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&path).unwrap();
        Self(path)
    }

    fn manager(&self) -> ModelManager {
        ModelManager::new(self.0.join("registry"))
    }

    fn register(&self, id: &str) -> PathBuf {
        let path = self.0.join(format!("{id} fixture.gguf"));
        fs::write(&path, b"fake model, no weights").unwrap();
        self.manager().register(id, &path).unwrap();
        path
    }
}

impl Drop for Workspace {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[derive(Default)]
struct Probe {
    loads: Vec<ModelRecord>,
    unloads: usize,
    live_handles: usize,
    fail_load: bool,
    fail_unload: bool,
}

struct FakeEngine(Rc<RefCell<Probe>>);
struct FakeHandle(Rc<RefCell<Probe>>);

impl Drop for FakeHandle {
    fn drop(&mut self) {
        self.0.borrow_mut().live_handles -= 1;
    }
}

impl ModelEngine for FakeEngine {
    type LoadedModel = FakeHandle;

    fn load(&mut self, model: &ModelRecord) -> io::Result<FakeHandle> {
        let mut probe = self.0.borrow_mut();
        probe.loads.push(model.clone());
        if probe.fail_load {
            return Err(io::Error::other("fake load failure"));
        }
        probe.live_handles += 1;
        Ok(FakeHandle(self.0.clone()))
    }

    fn unload(&mut self, _model: &mut FakeHandle) -> io::Result<()> {
        let mut probe = self.0.borrow_mut();
        probe.unloads += 1;
        if probe.fail_unload {
            return Err(io::Error::other("fake unload failure"));
        }
        Ok(())
    }
}

fn runtime() -> (ModelRuntime<FakeEngine>, Rc<RefCell<Probe>>) {
    let probe = Rc::new(RefCell::new(Probe::default()));
    (ModelRuntime::new(FakeEngine(probe.clone())), probe)
}

fn assert_error(runtime: &ModelRuntime<FakeEngine>, operation: RuntimeOperation, id: Option<&str>) {
    match runtime.state() {
        RuntimeState::Error {
            model_id,
            operation: actual,
            message,
        } => {
            assert_eq!(*actual, operation);
            assert_eq!(model_id.as_deref(), id);
            assert!(!message.is_empty());
        }
        other => panic!("Expected error, got {other:?}"),
    }
}

#[test]
fn load_reports_loading_before_engine_call_then_ready_and_unloads() {
    let workspace = Workspace::new();
    let path = workspace.register("demo");
    let manager = workspace.manager();
    manager.select("demo").unwrap();
    let before = fs::read(manager.registry_path()).unwrap();
    let (mut runtime, probe) = runtime();
    assert_eq!(runtime.state(), &RuntimeState::NotLoaded);
    let mut states = Vec::new();
    runtime
        .load_with_observer(&manager, None, |state| {
            if matches!(state, RuntimeState::Loading { .. }) {
                assert!(probe.borrow().loads.is_empty());
            } else {
                assert_eq!(probe.borrow().live_handles, 1);
            }
            states.push(state.clone());
        })
        .unwrap();
    assert_eq!(
        states,
        [
            RuntimeState::Loading {
                model_id: "demo".into()
            },
            RuntimeState::Ready {
                model_id: "demo".into()
            },
        ]
    );
    let loaded = runtime.loaded_model().unwrap();
    assert_eq!(loaded.path(), fs::canonicalize(&path).unwrap());
    assert_eq!(
        probe.borrow().loads.as_slice(),
        std::slice::from_ref(loaded)
    );
    runtime.unload().unwrap();
    assert_eq!(runtime.state(), &RuntimeState::NotLoaded);
    assert!(runtime.loaded_model().is_none());
    assert_eq!(probe.borrow().unloads, 1);
    assert_eq!(probe.borrow().live_handles, 0);
    assert_eq!(fs::read(manager.registry_path()).unwrap(), before);
    assert_eq!(fs::read(path).unwrap(), b"fake model, no weights");
}

#[test]
fn repeated_load_and_unload_do_not_repeat_engine_calls() {
    let workspace = Workspace::new();
    workspace.register("demo");
    let manager = workspace.manager();
    let (mut runtime, probe) = runtime();
    runtime.unload().unwrap();
    assert_eq!(probe.borrow().unloads, 0);
    runtime.load(&manager, Some("demo")).unwrap();
    runtime
        .load_with_observer(&manager, Some("demo"), |_| {
            panic!("No state change expected")
        })
        .unwrap();
    assert_eq!(probe.borrow().loads.len(), 1);
    runtime.unload().unwrap();
    runtime.unload().unwrap();
    assert_eq!(probe.borrow().unloads, 1);
    assert_eq!(runtime.state(), &RuntimeState::NotLoaded);
}

#[test]
fn explicit_load_does_not_change_selection_and_switch_requires_unload() {
    let workspace = Workspace::new();
    workspace.register("first");
    workspace.register("second");
    let manager = workspace.manager();
    manager.select("first").unwrap();
    let (mut runtime, probe) = runtime();
    runtime.load(&manager, Some("second")).unwrap();
    assert_eq!(manager.snapshot().unwrap().active().unwrap().id(), "first");
    let before = runtime.state().clone();
    assert!(runtime.load(&manager, None).is_err());
    assert_eq!(runtime.state(), &before);
    assert_eq!(runtime.loaded_model().unwrap().id(), "second");
    assert_eq!(probe.borrow().loads.len(), 1);
    runtime.unload().unwrap();
    runtime.load(&manager, None).unwrap();
    assert_eq!(runtime.loaded_model().unwrap().id(), "first");
    assert_eq!(probe.borrow().loads.len(), 2);
    assert_eq!(probe.borrow().live_handles, 1);
}

#[test]
fn missing_selection_and_unknown_ids_fail_without_storage_or_engine_calls() {
    let workspace = Workspace::new();
    let manager = workspace.manager();
    let (mut runtime, probe) = runtime();
    assert!(runtime.load(&manager, None).is_err());
    assert_error(&runtime, RuntimeOperation::Load, None);
    assert!(runtime.load(&manager, Some("unknown")).is_err());
    assert_error(&runtime, RuntimeOperation::Load, Some("unknown"));
    assert!(probe.borrow().loads.is_empty());
    assert!(!manager.registry_path().parent().unwrap().exists());
    runtime.unload().unwrap();
    assert_eq!(runtime.state(), &RuntimeState::NotLoaded);
    assert_eq!(probe.borrow().unloads, 0);
}

#[test]
fn invalid_requests_preserve_a_ready_model() {
    let workspace = Workspace::new();
    workspace.register("demo");
    let manager = workspace.manager();
    let (mut runtime, probe) = runtime();
    runtime.load(&manager, Some("demo")).unwrap();
    let before = runtime.state().clone();
    for id in [None, Some("unknown")] {
        assert!(runtime.load(&manager, id).is_err());
        assert_eq!(runtime.state(), &before);
        assert_eq!(runtime.loaded_model().unwrap().id(), "demo");
    }
    assert_eq!(probe.borrow().loads.len(), 1);
    assert_eq!(probe.borrow().live_handles, 1);
}

#[test]
fn unavailable_files_fail_before_engine_call_and_can_be_restored() {
    let workspace = Workspace::new();
    let path = workspace.register("demo");
    let manager = workspace.manager();
    manager.select("demo").unwrap();
    let before = fs::read(manager.registry_path()).unwrap();
    let (mut runtime, probe) = runtime();
    fs::write(&path, b"").unwrap();
    assert!(runtime.load(&manager, None).is_err());
    assert_error(&runtime, RuntimeOperation::Load, Some("demo"));
    fs::remove_file(&path).unwrap();
    assert!(runtime.load(&manager, None).is_err());
    fs::create_dir(&path).unwrap();
    assert!(runtime.load(&manager, None).is_err());
    assert!(probe.borrow().loads.is_empty());
    fs::remove_dir(&path).unwrap();
    fs::write(&path, b"restored fake fixture").unwrap();
    runtime.load(&manager, None).unwrap();
    assert!(matches!(runtime.state(), RuntimeState::Ready { .. }));
    assert_eq!(probe.borrow().loads.len(), 1);
    assert_eq!(fs::read(manager.registry_path()).unwrap(), before);
}

#[test]
fn engine_load_failure_reports_error_and_allows_retry() {
    let workspace = Workspace::new();
    workspace.register("demo");
    let manager = workspace.manager();
    let (mut runtime, probe) = runtime();
    probe.borrow_mut().fail_load = true;
    let mut states = Vec::new();
    let error = runtime
        .load_with_observer(&manager, Some("demo"), |state| states.push(state.clone()))
        .unwrap_err();
    assert_eq!(error.to_string(), "fake load failure");
    assert_eq!(states.len(), 2);
    assert!(matches!(states[0], RuntimeState::Loading { .. }));
    assert_eq!(&states[1], runtime.state());
    assert_error(&runtime, RuntimeOperation::Load, Some("demo"));
    assert!(runtime.loaded_model().is_none());
    assert_eq!(probe.borrow().live_handles, 0);
    probe.borrow_mut().fail_load = false;
    runtime.load(&manager, Some("demo")).unwrap();
    assert_eq!(probe.borrow().loads.len(), 2);
    assert!(matches!(runtime.state(), RuntimeState::Ready { .. }));
}

#[test]
fn unload_failure_retains_handle_and_blocks_load_until_successful_retry() {
    let workspace = Workspace::new();
    workspace.register("demo");
    workspace.register("other");
    let manager = workspace.manager();
    let (mut runtime, probe) = runtime();
    runtime.load(&manager, Some("demo")).unwrap();
    probe.borrow_mut().fail_unload = true;
    assert_eq!(
        runtime.unload().unwrap_err().to_string(),
        "fake unload failure"
    );
    assert_error(&runtime, RuntimeOperation::Unload, Some("demo"));
    let before = runtime.state().clone();
    for id in [Some("demo"), Some("other"), Some("unknown"), None] {
        assert!(runtime.load(&manager, id).is_err());
        assert_eq!(runtime.state(), &before);
    }
    assert_eq!(probe.borrow().loads.len(), 1);
    assert_eq!(probe.borrow().live_handles, 1);
    assert_eq!(runtime.loaded_model().unwrap().id(), "demo");
    probe.borrow_mut().fail_unload = false;
    runtime.unload().unwrap();
    assert_eq!(runtime.state(), &RuntimeState::NotLoaded);
    assert_eq!(probe.borrow().unloads, 2);
    assert_eq!(probe.borrow().live_handles, 0);
    runtime.load(&manager, Some("other")).unwrap();
}

#[test]
fn registry_changes_do_not_retarget_or_forget_a_loaded_handle() {
    let workspace = Workspace::new();
    workspace.register("demo");
    workspace.register("other");
    let manager = workspace.manager();
    manager.select("demo").unwrap();
    let (mut runtime, probe) = runtime();
    runtime.load(&manager, None).unwrap();
    let original = runtime.loaded_model().unwrap().clone();
    manager.select("other").unwrap();
    manager.clear_selection().unwrap();
    manager.remove("demo").unwrap();
    manager
        .register("demo", &workspace.0.join("other fixture.gguf"))
        .unwrap();
    assert!(runtime.load(&manager, Some("demo")).is_err());
    assert_eq!(runtime.loaded_model(), Some(&original));
    assert!(matches!(runtime.state(), RuntimeState::Ready { .. }));
    runtime.unload().unwrap();
    assert_eq!(probe.borrow().live_handles, 0);
    runtime.load(&manager, Some("demo")).unwrap();
    assert_ne!(runtime.loaded_model().unwrap().path(), original.path());
}

#[test]
fn file_is_rechecked_after_unload_and_selection_is_preserved() {
    let workspace = Workspace::new();
    let path = workspace.register("demo");
    let manager = workspace.manager();
    manager.select("demo").unwrap();
    let (mut runtime, probe) = runtime();
    runtime.load(&manager, None).unwrap();
    fs::remove_file(path).unwrap();
    runtime.unload().unwrap();
    assert!(runtime.load(&manager, None).is_err());
    assert_error(&runtime, RuntimeOperation::Load, Some("demo"));
    assert_eq!(probe.borrow().loads.len(), 1);
    assert_eq!(manager.snapshot().unwrap().active().unwrap().id(), "demo");
}

#[test]
fn corrupt_registry_is_preserved_and_does_not_prevent_unload() {
    let workspace = Workspace::new();
    workspace.register("demo");
    let manager = workspace.manager();
    let (mut runtime, probe) = runtime();
    runtime.load(&manager, Some("demo")).unwrap();
    fs::write(manager.registry_path(), b"corrupt registry").unwrap();
    let ready = runtime.state().clone();
    assert!(runtime.load(&manager, Some("demo")).is_err());
    assert_eq!(runtime.state(), &ready);
    runtime.unload().unwrap();
    assert!(runtime.load(&manager, Some("demo")).is_err());
    assert_error(&runtime, RuntimeOperation::Load, Some("demo"));
    assert_eq!(
        fs::read(manager.registry_path()).unwrap(),
        b"corrupt registry"
    );
    assert_eq!(probe.borrow().loads.len(), 1);
    assert_eq!(probe.borrow().live_handles, 0);
}

#[test]
fn new_runtime_starts_not_loaded_even_with_saved_selection() {
    let workspace = Workspace::new();
    workspace.register("demo");
    let manager = workspace.manager();
    manager.select("demo").unwrap();
    let (mut first, probe) = runtime();
    first.load(&manager, None).unwrap();
    drop(first);
    assert_eq!(probe.borrow().live_handles, 0);
    let (second, probe) = runtime();
    assert_eq!(second.state(), &RuntimeState::NotLoaded);
    assert!(second.loaded_model().is_none());
    assert!(probe.borrow().loads.is_empty());
    assert_eq!(
        workspace
            .manager()
            .snapshot()
            .unwrap()
            .active()
            .unwrap()
            .id(),
        "demo"
    );
}

#[test]
fn drop_releases_handle_even_after_unload_failure() {
    let workspace = Workspace::new();
    workspace.register("demo");
    let (mut runtime, probe) = runtime();
    runtime.load(&workspace.manager(), Some("demo")).unwrap();
    probe.borrow_mut().fail_unload = true;
    assert!(runtime.unload().is_err());
    drop(runtime);
    assert_eq!(probe.borrow().live_handles, 0);
}
