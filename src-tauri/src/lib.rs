pub mod code_runner;
pub mod focus_blocker;
pub mod local_assets;
pub mod local_backup;
pub mod local_fs;
pub mod local_workspace;
pub mod oauth_loopback;
pub mod shortcuts;
pub mod tray;
pub mod workspace_watcher;

use std::sync::atomic::Ordering;
use tauri::{Manager, WindowEvent};
use tauri_plugin_opener::OpenerExt;
use url::Url;

/// Returns true only for Nexus's own embedded Tauri WebView origins
/// (and the local Vite dev server in debug builds).
pub fn is_allowed_webview_navigation(url: &Url) -> bool {
    let scheme = url.scheme();
    let host = url.host_str();

    if scheme == "tauri" && host == Some("localhost") {
        return true;
    }

    if scheme == "http" && host == Some("tauri.localhost") && url.port().is_none() {
        return true;
    }

    #[cfg(debug_assertions)]
    if scheme == "http"
        && matches!(host, Some("localhost") | Some("127.0.0.1"))
        && url.port() == Some(5173)
    {
        return true;
    }

    false
}

/// Returns true only for safe external link schemes handed off to the OS browser/mailer.
pub fn is_allowed_external_scheme(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https" | "mailto")
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
                tray::show_or_focus_main_window(app);
            }))
            .plugin(
                tauri_plugin_window_state::Builder::default()
                    .with_denylist(&["quick-note"])
                    .build(),
            )
            .plugin(tauri_plugin_autostart::init(
                tauri_plugin_autostart::MacosLauncher::LaunchAgent,
                None,
            ))
            .plugin(tauri_plugin_global_shortcut::Builder::new().build());
    }

    builder
        .manage(oauth_loopback::LoopbackManager::default())
        .manage(tray::DesktopState::default())
        .manage(shortcuts::ShortcutRegistry::default())
        .manage(code_runner::CodeRunManager::default())
        .manage(focus_blocker::FocusBlockerState::default())
        .manage(local_workspace::LocalWorkspaceManager::default())
        .manage(workspace_watcher::WorkspaceWatcherManager::default())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            oauth_loopback::oauth_start_loopback,
            oauth_loopback::oauth_cancel_loopback,
            tray::desktop_update_tray_state,
            tray::desktop_set_window_behavior,
            tray::desktop_open_quick_note,
            tray::desktop_quit_app,
            shortcuts::desktop_sync_shortcuts,
            local_fs::desktop_open_attachment_temp,
            local_fs::desktop_open_in_external_editor,
            code_runner::desktop_detect_toolchains,
            code_runner::desktop_run_local_code,
            code_runner::desktop_cancel_code_run,
            focus_blocker::desktop_focus_blocker_status,
            focus_blocker::desktop_focus_blocker_request_permissions,
            focus_blocker::desktop_focus_blocker_start,
            focus_blocker::desktop_focus_blocker_stop,
            local_backup::desktop_write_local_backup,
            local_backup::desktop_list_local_backups,
            local_assets::local_assets_get_default_dir,
            local_assets::local_assets_import_file,
            local_assets::local_assets_save_bytes,
            local_assets::local_assets_read_bytes,
            local_assets::local_assets_stat_batch,
            local_assets::local_assets_scan_directory,
            local_assets::local_assets_write_manifest,
            local_assets::local_assets_rename,
            local_assets::local_assets_delete,
            local_assets::local_assets_open_external,
            local_assets::local_assets_backup_directory,
            local_workspace::local_workspace_create,
            local_workspace::local_workspace_open,
            local_workspace::local_workspace_close,
            local_workspace::local_workspace_reconcile,
            local_workspace::local_workspace_list_folders,
            local_workspace::local_workspace_create_folder,
            local_workspace::local_workspace_rename_folder,
            local_workspace::local_workspace_delete_folder,
            local_workspace::local_workspace_set_folder_skill,
            local_workspace::local_workspace_list_notes,
            local_workspace::local_workspace_get_note,
            local_workspace::local_workspace_create_note,
            local_workspace::local_workspace_update_note_content,
            local_workspace::local_workspace_rename_note,
            local_workspace::local_workspace_move_note,
            local_workspace::local_workspace_update_note_meta,
            local_workspace::local_workspace_delete_note,
            local_workspace::local_workspace_save_attachment,
            local_workspace::local_workspace_get_attachment,
            local_workspace::local_workspace_list_attachments_for_note,
            local_workspace::local_workspace_delete_attachment,
            local_workspace::local_workspace_list_entities,
            local_workspace::local_workspace_upsert_entity,
            local_workspace::local_workspace_delete_entity,
            workspace_watcher::local_workspace_start_watch,
            workspace_watcher::local_workspace_stop_watch,
        ])
        .setup(|app| {
            tray::setup_tray(app)?;

            let window_config = app.config().app.windows.first().cloned().ok_or_else(|| {
                std::io::Error::new(
                    std::io::ErrorKind::NotFound,
                    "Missing main window configuration in tauri.conf.json",
                )
            })?;

            let app_handle = app.handle().clone();
            let window = tauri::WebviewWindowBuilder::from_config(app, &window_config)?
                .on_navigation(move |url| {
                    if is_allowed_webview_navigation(url) {
                        return true;
                    }
                    if is_allowed_external_scheme(url) {
                        let _ = app_handle.opener().open_url(url.as_str(), None::<&str>);
                    }
                    false
                })
                .build()?;

            let window_app = app.handle().clone();
            let main_window = window.clone();
            window.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    if let Some(state) = window_app.try_state::<tray::DesktopState>() {
                        let is_quitting = state.is_quitting.load(Ordering::SeqCst);
                        let minimize_to_tray = state.minimize_to_tray.load(Ordering::SeqCst);
                        if !is_quitting && minimize_to_tray {
                            api.prevent_close();
                            let _ = main_window.hide();
                        }
                    }
                }
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Nexus desktop application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_tauri_app_origins() {
        assert!(is_allowed_webview_navigation(
            &Url::parse("http://tauri.localhost/notes").unwrap()
        ));
        assert!(is_allowed_webview_navigation(
            &Url::parse("tauri://localhost/calendar").unwrap()
        ));
    }

    #[test]
    fn blocks_off_origin_webview_navigations() {
        assert!(!is_allowed_webview_navigation(
            &Url::parse("https://example.com").unwrap()
        ));
        assert!(!is_allowed_webview_navigation(
            &Url::parse("file:///etc/passwd").unwrap()
        ));
        assert!(!is_allowed_webview_navigation(
            &Url::parse("javascript:alert(1)").unwrap()
        ));
    }

    #[test]
    fn validates_external_schemes_strictly() {
        assert!(is_allowed_external_scheme(
            &Url::parse("https://aistudio.google.com/apikey").unwrap()
        ));
        assert!(is_allowed_external_scheme(
            &Url::parse("http://localhost:8080").unwrap()
        ));
        assert!(is_allowed_external_scheme(
            &Url::parse("mailto:user@example.com").unwrap()
        ));
        assert!(!is_allowed_external_scheme(
            &Url::parse("file:///C:/Windows/System32/calc.exe").unwrap()
        ));
        assert!(!is_allowed_external_scheme(
            &Url::parse("javascript:alert(1)").unwrap()
        ));
        assert!(!is_allowed_external_scheme(
            &Url::parse("data:text/html,<script>alert(1)</script>").unwrap()
        ));
    }
}
