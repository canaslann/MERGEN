//! Explicit opt-in test; normal offline test runs never launch or download a model.
use mergen_core::{
    model_manager::ModelManager,
    model_runtime::{ModelRuntime, RuntimeState},
    ollama_engine::{installed_models, OllamaEngine},
};
use std::{fs, net::TcpStream, path::PathBuf, sync::Mutex, time::Duration};

static ENGINE_TEST_LOCK: Mutex<()> = Mutex::new(());

#[test]
#[ignore = "Requires engine installation; no model download or loading"]
fn installed_engine_starts_and_stops_without_loading_a_model() {
    let _serial = ENGINE_TEST_LOCK.lock().unwrap();
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.tools/ollama");
    let engine = OllamaEngine::start(&root).unwrap();
    let address = engine.address();
    assert!(engine.running_models().unwrap().is_empty());
    assert!(OllamaEngine::start(&root).is_err());
    println!("Owned Ollama service ready at {address}; no model loaded.");
    drop(engine);
    assert!(TcpStream::connect_timeout(&address, Duration::from_secs(1)).is_err());
    println!("Owned Ollama service closed.");
}

#[test]
#[ignore = "Requires setup_engine.py --with-model; run explicitly with --ignored --nocapture"]
fn installed_engine_loads_unloads_and_closes_its_owned_service() {
    let _serial = ENGINE_TEST_LOCK.lock().unwrap();
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.tools/ollama");
    let models = installed_models(&root).unwrap();
    let (path, _) = models
        .iter()
        .find(|(_, name)| *name == "qwen2.5:0.5b")
        .unwrap();
    let directory = std::env::temp_dir().join(format!("mergen-real-test-{}", std::process::id()));
    fs::create_dir(&directory).unwrap();
    struct Cleanup(PathBuf);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    let _cleanup = Cleanup(directory.clone());
    let manager = ModelManager::new(&directory);
    manager.register("test", path).unwrap();
    manager.select("test").unwrap();
    let registry_before = fs::read(manager.registry_path()).unwrap();
    let engine = OllamaEngine::start(&root).unwrap();
    let address = engine.address();
    assert!(engine.running_models().unwrap().is_empty());
    assert!(
        OllamaEngine::start(&root).is_err(),
        "A second session must not attach to the first"
    );
    let mut runtime = ModelRuntime::new(engine);
    runtime
        .load_with_observer(&manager, None, |state| println!("{state:?}"))
        .unwrap();
    assert!(matches!(runtime.state(), RuntimeState::Ready { .. }));
    runtime.unload().unwrap(); // The adapter verifies /api/ps is empty before success.
    assert_eq!(runtime.state(), &RuntimeState::NotLoaded);
    println!("{:?}", runtime.state());
    runtime.unload().unwrap();
    runtime.load(&manager, None).unwrap(); // Verify drop also releases a live model.
    drop(runtime);
    assert!(TcpStream::connect_timeout(&address, Duration::from_secs(1)).is_err());
    assert_eq!(fs::read(manager.registry_path()).unwrap(), registry_before);
    assert!(path.is_file());
    println!("Owned service closed; registry and weights preserved.");
}
