use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use crate::tray::{open_or_focus_quick_note, show_or_focus_main_window, DesktopActionEvent};

#[derive(Default)]
pub struct ShortcutRegistry {
    registered: Mutex<Vec<String>>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutConfig {
    pub open_nexus: Option<String>,
    pub quick_note: Option<String>,
    pub toggle_focus: Option<String>,
    pub global_search: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutBindingResult {
    pub action: String,
    pub accelerator: String,
    pub ok: bool,
    pub error: Option<String>,
}

pub fn validate_shortcut_config(config: &ShortcutConfig) -> Vec<ShortcutBindingResult> {
    let entries = [
        ("openNexus", config.open_nexus.as_deref()),
        ("quickNote", config.quick_note.as_deref()),
        ("toggleFocus", config.toggle_focus.as_deref()),
        ("globalSearch", config.global_search.as_deref()),
    ];

    let mut seen = HashSet::new();
    let mut results = Vec::new();

    for (action, maybe_accel) in entries {
        let Some(raw) = maybe_accel else {
            continue;
        };
        let accel = raw.trim();
        if accel.is_empty() {
            continue;
        }

        let normalized = accel.to_ascii_lowercase();
        if !seen.insert(normalized) {
            results.push(ShortcutBindingResult {
                action: action.to_string(),
                accelerator: accel.to_string(),
                ok: false,
                error: Some("Duplicate shortcut assigned to another Nexus action.".to_string()),
            });
            continue;
        }

        if accel.parse::<Shortcut>().is_err() {
            results.push(ShortcutBindingResult {
                action: action.to_string(),
                accelerator: accel.to_string(),
                ok: false,
                error: Some(
                    "Invalid shortcut format. Use e.g. CommandOrControl+Shift+N.".to_string(),
                ),
            });
            continue;
        }

        results.push(ShortcutBindingResult {
            action: action.to_string(),
            accelerator: accel.to_string(),
            ok: true,
            error: None,
        });
    }

    results
}

fn friendly_shortcut_error(err: &dyn std::fmt::Display) -> String {
    let raw = err.to_string();
    if raw.to_ascii_lowercase().contains("already")
        || raw.to_ascii_lowercase().contains("register")
        || raw.to_ascii_lowercase().contains("conflict")
    {
        return "Shortcut is already in use by the operating system or another application."
            .to_string();
    }
    format!("Unable to register shortcut: {raw}")
}

#[tauri::command]
pub fn desktop_sync_shortcuts(
    app: AppHandle,
    registry: State<'_, ShortcutRegistry>,
    config: ShortcutConfig,
) -> Result<Vec<ShortcutBindingResult>, String> {
    let gs = app.global_shortcut();

    if let Ok(mut guard) = registry.registered.lock() {
        for prev in guard.drain(..) {
            if let Ok(parsed) = prev.parse::<Shortcut>() {
                let _ = gs.unregister(parsed);
            }
        }
    }

    let validated = validate_shortcut_config(&config);
    let mut final_results = Vec::with_capacity(validated.len());
    let mut newly_registered = Vec::new();

    for item in validated {
        if !item.ok {
            final_results.push(item);
            continue;
        }

        let parsed = match item.accelerator.parse::<Shortcut>() {
            Ok(s) => s,
            Err(_) => {
                final_results.push(ShortcutBindingResult {
                    ok: false,
                    error: Some("Invalid shortcut format.".to_string()),
                    ..item
                });
                continue;
            }
        };

        let action_name = item.action.clone();
        let res = gs.on_shortcut(parsed, move |app_handle, _shortcut, event| {
            if event.state() != ShortcutState::Pressed {
                return;
            }
            match action_name.as_str() {
                "openNexus" => show_or_focus_main_window(app_handle),
                "quickNote" => {
                    let _ = open_or_focus_quick_note(app_handle);
                }
                "toggleFocus" => {
                    let _ = app_handle.emit(
                        "desktop-action",
                        DesktopActionEvent {
                            action: "toggle_focus".to_string(),
                        },
                    );
                }
                "globalSearch" => {
                    show_or_focus_main_window(app_handle);
                    let _ = app_handle.emit(
                        "desktop-action",
                        DesktopActionEvent {
                            action: "open_search".to_string(),
                        },
                    );
                }
                _ => {}
            }
        });

        match res {
            Ok(_) => {
                newly_registered.push(item.accelerator.clone());
                final_results.push(item);
            }
            Err(err) => {
                final_results.push(ShortcutBindingResult {
                    ok: false,
                    error: Some(friendly_shortcut_error(&err)),
                    ..item
                });
            }
        }
    }

    if let Ok(mut guard) = registry.registered.lock() {
        *guard = newly_registered;
    }

    Ok(final_results)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_unique_and_syntax_correct_shortcuts() {
        let report = validate_shortcut_config(&ShortcutConfig {
            open_nexus: Some("CommandOrControl+Shift+N".to_string()),
            quick_note: Some("CommandOrControl+Alt+N".to_string()),
            toggle_focus: Some("CommandOrControl+Shift+F".to_string()),
            global_search: Some("CommandOrControl+Shift+K".to_string()),
        });

        assert_eq!(report.len(), 4);
        assert!(report.iter().all(|r| r.ok && r.error.is_none()));
    }

    #[test]
    fn detects_duplicate_and_invalid_shortcuts() {
        let report = validate_shortcut_config(&ShortcutConfig {
            open_nexus: Some("CommandOrControl+Shift+N".to_string()),
            quick_note: Some("commandorcontrol+shift+n".to_string()),
            toggle_focus: Some("NotARealKey+12345".to_string()),
            global_search: None,
        });

        assert_eq!(report.len(), 3);
        assert!(report[0].ok);
        assert!(!report[1].ok);
        assert!(report[1].error.as_deref().unwrap().contains("Duplicate"));
        assert!(!report[2].ok);
        assert!(report[2].error.as_deref().unwrap().contains("Invalid"));
    }
}
