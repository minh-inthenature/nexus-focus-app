use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, Wry};
use tauri_plugin_opener::OpenerExt;

pub struct TrayMenuHandles {
    pub show_hide: MenuItem<Wry>,
    pub focus_toggle: MenuItem<Wry>,
    pub sync_status: MenuItem<Wry>,
}

pub struct DesktopState {
    pub minimize_to_tray: AtomicBool,
    pub is_quitting: AtomicBool,
    pub tray_menus: Mutex<Option<TrayMenuHandles>>,
}

impl Default for DesktopState {
    fn default() -> Self {
        Self {
            minimize_to_tray: AtomicBool::new(true),
            is_quitting: AtomicBool::new(false),
            tray_menus: Mutex::new(None),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopActionEvent {
    pub action: String,
}

pub fn show_or_focus_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn toggle_main_window_visibility(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let visible = window.is_visible().unwrap_or(true);
        let minimized = window.is_minimized().unwrap_or(false);
        if visible && !minimized {
            let _ = window.hide();
        } else {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }
}

pub fn open_or_focus_quick_note(app: &AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("quick-note") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }

    let app_handle = app.clone();
    WebviewWindowBuilder::new(app, "quick-note", WebviewUrl::App("quick-note".into()))
        .title("Quick Note · Nexus")
        .inner_size(560.0, 420.0)
        .min_inner_size(420.0, 320.0)
        .center()
        .resizable(true)
        .on_navigation(move |url| {
            if crate::is_allowed_webview_navigation(url) {
                return true;
            }
            if crate::is_allowed_external_scheme(url) {
                let _ = app_handle.opener().open_url(url.as_str(), None::<&str>);
            }
            false
        })
        .build()
        .map_err(|e| format!("Failed to open Quick Note window: {e}"))?;

    Ok(())
}

pub fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    let show_hide = MenuItem::with_id(
        app,
        "tray_show_hide",
        "Show / Hide Nexus",
        true,
        None::<&str>,
    )?;
    let quick_note =
        MenuItem::with_id(app, "tray_quick_note", "New Quick Note", true, None::<&str>)?;
    let focus_toggle = MenuItem::with_id(
        app,
        "tray_focus_toggle",
        "Start Focus Timer",
        true,
        None::<&str>,
    )?;
    let sync_status =
        MenuItem::with_id(app, "tray_sync_status", "Sync: Ready", false, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "tray_quit", "Quit Nexus", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &show_hide,
            &quick_note,
            &focus_toggle,
            &sync_status,
            &separator,
            &quit,
        ],
    )?;

    if let Some(state) = app.try_state::<DesktopState>() {
        if let Ok(mut guard) = state.tray_menus.lock() {
            *guard = Some(TrayMenuHandles {
                show_hide: show_hide.clone(),
                focus_toggle: focus_toggle.clone(),
                sync_status: sync_status.clone(),
            });
        }
    }

    let mut tray_builder = TrayIconBuilder::with_id("nexus-tray")
        .menu(&menu)
        .tooltip("Nexus")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "tray_show_hide" => toggle_main_window_visibility(app),
            "tray_quick_note" => {
                let _ = open_or_focus_quick_note(app);
            }
            "tray_focus_toggle" => {
                let _ = app.emit(
                    "desktop-action",
                    DesktopActionEvent {
                        action: "toggle_focus".to_string(),
                    },
                );
            }
            "tray_quit" => {
                if let Some(state) = app.try_state::<DesktopState>() {
                    state.is_quitting.store(true, Ordering::SeqCst);
                }
                if app.get_webview_window("main").is_some() {
                    let _ = app.emit(
                        "desktop-action",
                        DesktopActionEvent {
                            action: "request_quit".to_string(),
                        },
                    );
                    let app_handle = app.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_secs(4));
                        app_handle.exit(0);
                    });
                } else {
                    app.exit(0);
                }
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_or_focus_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        tray_builder = tray_builder.icon(icon);
    }

    tray_builder.build(app)?;
    Ok(())
}

#[tauri::command]
pub fn desktop_update_tray_state(
    state: State<'_, DesktopState>,
    sync_label: String,
    focus_running: bool,
) -> Result<(), String> {
    if let Ok(guard) = state.tray_menus.lock() {
        if let Some(handles) = guard.as_ref() {
            let focus_text = if focus_running {
                "Pause Focus Timer"
            } else {
                "Start Focus Timer"
            };
            let _ = handles.focus_toggle.set_text(focus_text);
            let _ = handles.sync_status.set_text(format!("Sync: {sync_label}"));
        }
    }
    Ok(())
}

#[tauri::command]
pub fn desktop_set_window_behavior(
    state: State<'_, DesktopState>,
    minimize_to_tray: bool,
) -> Result<(), String> {
    state
        .minimize_to_tray
        .store(minimize_to_tray, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub fn desktop_open_quick_note(app: AppHandle) -> Result<(), String> {
    open_or_focus_quick_note(&app)
}

#[tauri::command]
pub fn desktop_quit_app(app: AppHandle, state: State<'_, DesktopState>) -> Result<(), String> {
    state.is_quitting.store(true, Ordering::SeqCst);
    app.exit(0);
    Ok(())
}
