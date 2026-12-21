use notify::{Config, Event, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};

use crate::local_workspace::LocalWorkspaceManager;

const IGNORED_COMPONENTS: &[&str] = &[
    ".nexus",
    ".nexus-assets",
    ".git",
    "node_modules",
    ".DS_Store",
    "Thumbs.db",
];
const DEBOUNCE_WINDOW: Duration = Duration::from_millis(300);
const MAX_DEBOUNCE_WAIT: Duration = Duration::from_millis(1500);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalWorkspaceFsEventPayload {
    pub workspace_id: String,
    pub kind: String,
    pub paths: Vec<String>,
}

struct ActiveWatcher {
    stop_tx: mpsc::Sender<()>,
    _watcher: RecommendedWatcher,
}

#[derive(Default)]
pub struct WorkspaceWatcherManager {
    active: Mutex<Option<ActiveWatcher>>,
}

fn should_ignore_path(root: &Path, path: &Path) -> bool {
    let rel = path.strip_prefix(root).unwrap_or(path);
    for comp in rel.components() {
        let s = comp.as_os_str().to_string_lossy();
        if IGNORED_COMPONENTS.iter().any(|ignored| *ignored == s) {
            return true;
        }
        if s.starts_with(".tmp_nexus_") {
            return true;
        }
    }
    false
}

impl WorkspaceWatcherManager {
    pub fn start_watch(
        &self,
        app: AppHandle,
        root_path: PathBuf,
        workspace_id: String,
    ) -> Result<(), String> {
        self.stop_watch()?;

        let (event_tx, event_rx) = mpsc::channel::<PathBuf>();
        let (stop_tx, stop_rx) = mpsc::channel::<()>();
        let root_for_cb = root_path.clone();

        let mut watcher = RecommendedWatcher::new(
            move |res: Result<Event, notify::Error>| {
                if let Ok(ev) = res {
                    for p in ev.paths {
                        if !should_ignore_path(&root_for_cb, &p) {
                            let _ = event_tx.send(p);
                        }
                    }
                }
            },
            Config::default(),
        )
        .map_err(|e| format!("Failed to create filesystem watcher: {e}"))?;

        watcher
            .watch(&root_path, RecursiveMode::Recursive)
            .map_err(|e| format!("Failed to watch workspace directory: {e}"))?;

        let root_for_worker = root_path.clone();
        std::thread::spawn(move || {
            let mut pending: HashSet<String> = HashSet::new();
            let mut first_pending_at: Option<Instant> = None;
            loop {
                if stop_rx.try_recv().is_ok() {
                    break;
                }

                let timeout = if let Some(started) = first_pending_at {
                    let remaining = MAX_DEBOUNCE_WAIT.saturating_sub(started.elapsed());
                    remaining.min(DEBOUNCE_WINDOW)
                } else {
                    Duration::from_millis(500)
                };

                match event_rx.recv_timeout(timeout) {
                    Ok(path) => {
                        let rel = path
                            .strip_prefix(&root_for_worker)
                            .unwrap_or(&path)
                            .to_string_lossy()
                            .replace('\\', "/");
                        if !rel.is_empty() {
                            if pending.is_empty() {
                                first_pending_at = Some(Instant::now());
                            }
                            pending.insert(rel);
                        }
                        if first_pending_at
                            .is_some_and(|started| started.elapsed() >= MAX_DEBOUNCE_WAIT)
                        {
                            let paths: Vec<String> = pending.drain().collect();
                            first_pending_at = None;
                            let _ = app.emit(
                                "local-workspace-fs-event",
                                LocalWorkspaceFsEventPayload {
                                    workspace_id: workspace_id.clone(),
                                    kind: "changed".to_string(),
                                    paths,
                                },
                            );
                        }
                    }
                    Err(RecvTimeoutError::Timeout) => {
                        if !pending.is_empty() {
                            let paths: Vec<String> = pending.drain().collect();
                            first_pending_at = None;
                            let _ = app.emit(
                                "local-workspace-fs-event",
                                LocalWorkspaceFsEventPayload {
                                    workspace_id: workspace_id.clone(),
                                    kind: "changed".to_string(),
                                    paths,
                                },
                            );
                        }
                    }
                    Err(RecvTimeoutError::Disconnected) => break,
                }
            }
        });

        let mut guard = self
            .active
            .lock()
            .map_err(|_| "Workspace watcher mutex poisoned".to_string())?;
        *guard = Some(ActiveWatcher {
            stop_tx,
            _watcher: watcher,
        });

        Ok(())
    }

    pub fn stop_watch(&self) -> Result<(), String> {
        let mut guard = self
            .active
            .lock()
            .map_err(|_| "Workspace watcher mutex poisoned".to_string())?;
        if let Some(prev) = guard.take() {
            let _ = prev.stop_tx.send(());
        }
        Ok(())
    }
}

#[tauri::command]
pub fn local_workspace_start_watch(
    app: AppHandle,
    manager: State<'_, LocalWorkspaceManager>,
    watcher: State<'_, WorkspaceWatcherManager>,
) -> Result<(), String> {
    let (root_path, workspace_id) = manager.active_root_and_id()?;
    watcher.start_watch(app, root_path, workspace_id)
}

#[tauri::command]
pub fn local_workspace_stop_watch(
    watcher: State<'_, WorkspaceWatcherManager>,
) -> Result<(), String> {
    watcher.stop_watch()
}
