use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

const MAX_ATTACHMENT_BYTES: usize = 10 * 1024 * 1024; // 10 MB

const BLOCKED_EXTENSIONS: &[&str] = &[
    "exe", "msi", "bat", "cmd", "com", "ps1", "vbs", "vbe", "js", "jse", "wsf", "wsh", "sh",
    "bash", "zsh", "appimage", "scr", "pif", "jar", "hta", "cpl", "reg", "lnk", "url", "desktop",
    "command", "app", "dmg", "pkg", "chm", "iso", "py", "svg", "html", "htm", "xhtml", "docm",
    "xlsm", "pptm",
];

fn is_windows_reserved_name(file_name: &str) -> bool {
    let stem = file_name
        .split('.')
        .next()
        .unwrap_or("")
        .to_ascii_uppercase();
    matches!(
        stem.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

pub fn sanitize_safe_filename(raw: &str) -> String {
    let base = raw
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("attachment")
        .replace("..", "_");
    let cleaned: String = base
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*') || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() || trimmed.chars().all(|c| c == '_' || c == '.') {
        "attachment".to_string()
    } else if is_windows_reserved_name(trimmed) {
        format!("_{trimmed}")
    } else {
        trimmed.to_string()
    }
}

pub fn is_blocked_attachment_extension(file_name: &str) -> bool {
    let ext = Path::new(file_name)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase());
    matches!(ext.as_deref(), Some(e) if BLOCKED_EXTENSIONS.contains(&e))
}

#[tauri::command]
pub fn desktop_open_attachment_temp(
    app: AppHandle,
    file_name: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    if bytes.is_empty() {
        return Err("Attachment payload is empty.".to_string());
    }
    if bytes.len() > MAX_ATTACHMENT_BYTES {
        return Err("Attachment exceeds the 10 MB safety limit.".to_string());
    }

    let safe_name = sanitize_safe_filename(&file_name);
    if is_blocked_attachment_extension(&safe_name) {
        return Err(
            "Opening executable or script attachments directly is blocked for security."
                .to_string(),
        );
    }

    let base_dir = app
        .path()
        .app_cache_dir()
        .unwrap_or_else(|_| std::env::temp_dir());
    let dir = base_dir
        .join("nexus-attachments")
        .join(uuid::Uuid::new_v4().simple().to_string());
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to prepare temp directory: {e}"))?;

    let target: PathBuf = dir.join(&safe_name);
    fs::write(&target, &bytes).map_err(|e| format!("Failed to write attachment preview: {e}"))?;

    let target_str = target.to_string_lossy().into_owned();
    app.opener()
        .open_path(&target_str, None::<&str>)
        .map_err(|e| format!("Failed to open attachment in system application: {e}"))?;

    Ok(target_str)
}

#[tauri::command]
pub fn desktop_open_in_external_editor(
    app: AppHandle,
    directory_path: String,
    editor: String,
) -> Result<(), String> {
    let path = Path::new(directory_path.trim());
    if !path.exists() || !path.is_dir() {
        return Err("Selected path is not an existing directory.".to_string());
    }

    match editor.as_str() {
        "system" => {
            app.opener()
                .open_path(path.to_string_lossy().as_ref(), None::<&str>)
                .map_err(|e| format!("Failed to open directory in file manager: {e}"))?;
            Ok(())
        }
        "vscode" => {
            let candidates: &[&str] = if cfg!(windows) {
                &["code.cmd", "code"]
            } else {
                &["code"]
            };
            let mut last_err = String::from("VS Code CLI (`code`) was not found on PATH.");
            for bin in candidates {
                match Command::new(bin).arg(path).spawn() {
                    Ok(_) => return Ok(()),
                    Err(err) => {
                        last_err = format!("Unable to launch `{bin}`: {err}");
                    }
                }
            }
            Err(last_err)
        }
        _ => Err("Unsupported external editor target.".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_traversal_and_control_characters() {
        assert_eq!(sanitize_safe_filename("../../etc/passwd"), "passwd");
        assert_eq!(
            sanitize_safe_filename(r"C:\Users\me\paper<1>?.pdf"),
            "paper_1__.pdf"
        );
        assert_eq!(sanitize_safe_filename("..."), "attachment");
    }

    #[test]
    fn blocks_executable_and_script_extensions() {
        assert!(is_blocked_attachment_extension("payload.exe"));
        assert!(is_blocked_attachment_extension("install.PS1"));
        assert!(is_blocked_attachment_extension("runner.sh"));
        assert!(!is_blocked_attachment_extension("paper.pdf"));
        assert!(!is_blocked_attachment_extension("diagram.png"));
    }
}
