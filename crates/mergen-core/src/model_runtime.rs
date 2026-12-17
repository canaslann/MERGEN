//! Process-local model lifecycle, independent of persistent active selection.

use crate::model_manager::{ModelManager, ModelRecord};
use std::io;

/// Adapter for loading and releasing local models.
pub trait ModelEngine {
    /// Owns all model resources and must release them on drop, including after a
    /// failed unload or when the runtime itself is dropped.
    type LoadedModel;

    /// On error, the engine must release any partially allocated resources.
    fn load(&mut self, model: &ModelRecord) -> io::Result<Self::LoadedModel>;

    /// On success, release the model's resources. On failure, the handle must
    /// remain safe to retry unloading or drop. The runtime retains it for retry.
    fn unload(&mut self, model: &mut Self::LoadedModel) -> io::Result<()>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RuntimeOperation {
    Load,
    Unload,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub enum RuntimeState {
    #[default]
    NotLoaded,
    Loading {
        model_id: String,
    },
    Ready {
        model_id: String,
    },
    Error {
        model_id: Option<String>,
        operation: RuntimeOperation,
        message: String,
    },
}

/// One engine and at most one loaded model for this process. Nothing here is
/// persisted. Registry edits do not implicitly load, switch or unload models.
pub struct ModelRuntime<E: ModelEngine> {
    // Drop the handle before the engine it may depend on.
    loaded: Option<(ModelRecord, E::LoadedModel)>,
    engine: E,
    state: RuntimeState,
}

impl<E: ModelEngine> ModelRuntime<E> {
    pub fn new(engine: E) -> Self {
        Self {
            loaded: None,
            engine,
            state: RuntimeState::NotLoaded,
        }
    }

    pub fn state(&self) -> &RuntimeState {
        &self.state
    }

    pub(crate) fn ready_handle(&self) -> Option<&E::LoadedModel> {
        match (&self.state, &self.loaded) {
            (RuntimeState::Ready { .. }, Some((_, handle))) => Some(handle),
            _ => None,
        }
    }

    /// A handle may still be held after an unload error. This returns the exact
    /// record used to load it, even if the registry has since changed.
    pub fn loaded_model(&self) -> Option<&ModelRecord> {
        self.loaded.as_ref().map(|(record, _)| record)
    }

    /// Load an explicit ID, or the saved active selection when `id` is `None`.
    /// Loading never changes the selection. A ready model is a no-op on repeated
    /// load; switching models requires a successful explicit unload first.
    pub fn load(&mut self, manager: &ModelManager, id: Option<&str>) -> io::Result<()> {
        self.load_with_observer(manager, id, |_| {})
    }

    /// Synchronous load with notifications for each state change. `Loading` is
    /// reported before calling the engine, then `Ready` or `Error` on return.
    /// The observer must not panic. Calls require exclusive access to the runtime;
    /// background execution and cancellation are left to a future host.
    pub fn load_with_observer(
        &mut self,
        manager: &ModelManager,
        id: Option<&str>,
        mut on_state: impl FnMut(&RuntimeState),
    ) -> io::Result<()> {
        let record = manager.snapshot().and_then(|registry| {
            match id {
                Some(id) => registry.models().get(id),
                None => registry.active(),
            }
            .cloned()
            .ok_or_else(|| {
                io::Error::new(
                    io::ErrorKind::NotFound,
                    match id {
                        Some(id) => format!("Model '{id}' is not registered"),
                        None => "No active model selected".into(),
                    },
                )
            })
        });
        let record = match record {
            Ok(record) => record,
            Err(error) => {
                // A rejected request must not hide an existing model or its
                // unload error. The caller still receives the request error.
                if self.loaded.is_none() {
                    self.set_error(id, RuntimeOperation::Load, &error);
                    on_state(&self.state);
                }
                return Err(error);
            }
        };

        if let Some((loaded, _)) = &self.loaded {
            if loaded == &record && matches!(self.state, RuntimeState::Ready { .. }) {
                return Ok(());
            }
            return Err(io::Error::other(format!(
                "Model '{}' still holds engine resources; unload it before loading a model",
                loaded.id()
            )));
        }

        // Recheck availability immediately before every actual engine load.
        if let Err(error) = record.ensure_available() {
            self.set_error(Some(record.id()), RuntimeOperation::Load, &error);
            on_state(&self.state);
            return Err(error);
        }

        self.state = RuntimeState::Loading {
            model_id: record.id().into(),
        };
        on_state(&self.state);
        match self.engine.load(&record) {
            Ok(handle) => {
                self.state = RuntimeState::Ready {
                    model_id: record.id().into(),
                };
                self.loaded = Some((record, handle));
                on_state(&self.state);
                Ok(())
            }
            Err(error) => {
                self.set_error(Some(record.id()), RuntimeOperation::Load, &error);
                on_state(&self.state);
                Err(error)
            }
        }
    }

    /// Unloading is idempotent, clears a load error, and never changes the
    /// registry or model file. A failed unload retains the handle for retry.
    pub fn unload(&mut self) -> io::Result<()> {
        if let Some((record, handle)) = &mut self.loaded {
            if let Err(error) = self.engine.unload(handle) {
                self.state = RuntimeState::Error {
                    model_id: Some(record.id().into()),
                    operation: RuntimeOperation::Unload,
                    message: error.to_string(),
                };
                return Err(error);
            }
        }
        self.loaded = None;
        self.state = RuntimeState::NotLoaded;
        Ok(())
    }

    fn set_error(&mut self, id: Option<&str>, operation: RuntimeOperation, error: &io::Error) {
        self.state = RuntimeState::Error {
            model_id: id.map(String::from),
            operation,
            message: error.to_string(),
        };
    }
}
