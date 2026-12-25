use serde::Serialize;
use std::fs::OpenOptions;
use std::sync::Mutex;
use tauri::State;

#[derive(Default)]
struct FocusBlockerInner {
    active: bool,
    permission_granted: bool,
    blocked_domains: Vec<String>,
    end_time_ms: Option<i64>,
}

#[derive(Default)]
pub struct FocusBlockerState(Mutex<FocusBlockerInner>);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusBlockerStatusDto {
    pub granted: bool,
    pub status: String,
    pub hosts_writable: bool,
    pub focus_window_supported: bool,
    pub active: bool,
    pub blocked_domains: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusBlockerStartDto {
    pub active: bool,
    pub blocked_count: usize,
    pub mode: String,
}

fn hosts_file_path() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        r"C:\Windows\System32\drivers\etc\hosts"
    }
    #[cfg(not(target_os = "windows"))]
    {
        "/etc/hosts"
    }
}

/// Checks whether the OS hosts file is writable without modifying its contents.
fn is_hosts_file_writable() -> bool {
    OpenOptions::new()
        .write(true)
        .append(true)
        .open(hosts_file_path())
        .is_ok()
}

#[tauri::command]
pub fn desktop_focus_blocker_status(
    state: State<'_, FocusBlockerState>,
) -> Result<FocusBlockerStatusDto, String> {
    let inner = state
        .0
        .lock()
        .map_err(|_| "Focus blocker state lock poisoned.".to_string())?;
    let hosts_writable = is_hosts_file_writable();
    let granted = inner.permission_granted || hosts_writable;

    Ok(FocusBlockerStatusDto {
        granted,
        status: if granted {
            "granted".to_string()
        } else {
            "prompt".to_string()
        },
        hosts_writable,
        focus_window_supported: true,
        active: inner.active,
        blocked_domains: inner.blocked_domains.clone(),
    })
}

#[tauri::command]
pub fn desktop_focus_blocker_request_permissions(
    state: State<'_, FocusBlockerState>,
) -> Result<FocusBlockerStatusDto, String> {
    let mut inner = state
        .0
        .lock()
        .map_err(|_| "Focus blocker state lock poisoned.".to_string())?;
    inner.permission_granted = true;
    let hosts_writable = is_hosts_file_writable();

    Ok(FocusBlockerStatusDto {
        granted: true,
        status: "granted".to_string(),
        hosts_writable,
        focus_window_supported: true,
        active: inner.active,
        blocked_domains: inner.blocked_domains.clone(),
    })
}

/// Activates the desktop Focus Window blocking hook and stores the blocklist
/// for an optional elevated hosts-file helper. Intentionally non-destructive.
#[tauri::command]
pub fn desktop_focus_blocker_start(
    state: State<'_, FocusBlockerState>,
    domains: Vec<String>,
    end_time_ms: Option<i64>,
) -> Result<FocusBlockerStartDto, String> {
    let mut inner = state
        .0
        .lock()
        .map_err(|_| "Focus blocker state lock poisoned.".to_string())?;

    let cleaned: Vec<String> = domains
        .into_iter()
        .map(|d| d.trim().to_lowercase())
        .filter(|d| !d.is_empty())
        .collect();
    let blocked_count = cleaned.len();

    inner.active = true;
    inner.blocked_domains = cleaned;
    inner.end_time_ms = end_time_ms;

    Ok(FocusBlockerStartDto {
        active: true,
        blocked_count,
        mode: "desktop_focus_window".to_string(),
    })
}

#[tauri::command]
pub fn desktop_focus_blocker_stop(state: State<'_, FocusBlockerState>) -> Result<(), String> {
    let mut inner = state
        .0
        .lock()
        .map_err(|_| "Focus blocker state lock poisoned.".to_string())?;

    inner.active = false;
    inner.blocked_domains.clear();
    inner.end_time_ms = None;
    Ok(())
}
