use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

const BACKUP_PREFIX: &str = "nexus-auto-backup-";
const BACKUP_SUFFIX: &str = ".zip";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalBackupEntry {
    pub file_name: String,
    pub path: String,
    pub size_bytes: u64,
    pub modified_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalBackupWriteResult {
    pub written_path: String,
    pub pruned_count: usize,
}

pub fn is_valid_auto_backup_filename(name: &str) -> bool {
    if !name.starts_with(BACKUP_PREFIX) || !name.ends_with(BACKUP_SUFFIX) {
        return false;
    }
    if name.contains('/') || name.contains('\\') || name.contains("..") {
        return false;
    }
    name.chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

/// Given backup filenames sorted newest-first, returns those eligible for deletion
/// while guaranteeing `retention_count.max(1)` so the sole valid backup is NEVER deleted.
pub fn select_backups_to_prune(
    sorted_newest_first: &[String],
    retention_count: usize,
) -> Vec<String> {
    let keep = retention_count.max(1);
    if sorted_newest_first.len() <= keep {
        return Vec::new();
    }
    sorted_newest_first[keep..].to_vec()
}

fn list_sorted_backup_paths(dir: &Path) -> Result<Vec<(String, PathBuf, u64, u64)>, String> {
    let entries = fs::read_dir(dir).map_err(|e| format!("Unable to read backup directory: {e}"))?;
    let mut items = Vec::new();

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !is_valid_auto_backup_filename(name) {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let modified_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        items.push((name.to_string(), path, meta.len(), modified_ms));
    }

    items.sort_by(|a, b| b.3.cmp(&a.3).then_with(|| b.0.cmp(&a.0)));
    Ok(items)
}

#[tauri::command]
pub fn desktop_write_local_backup(
    directory: String,
    file_name: String,
    bytes: Vec<u8>,
    retention_count: usize,
) -> Result<LocalBackupWriteResult, String> {
    if bytes.is_empty() {
        return Err("Backup archive payload is empty.".to_string());
    }
    if !is_valid_auto_backup_filename(&file_name) {
        return Err("Invalid automatic backup filename.".to_string());
    }

    let dir = Path::new(directory.trim());
    if !dir.exists() || !dir.is_dir() {
        return Err("Selected backup directory does not exist.".to_string());
    }

    let final_path = dir.join(&file_name);
    let temp_path = dir.join(format!(".{file_name}.tmp"));

    fs::write(&temp_path, &bytes).map_err(|e| format!("Failed to write backup file: {e}"))?;
    if let Err(err) = fs::rename(&temp_path, &final_path) {
        let _ = fs::remove_file(&temp_path);
        return Err(format!("Failed to finalize backup file: {err}"));
    }

    let sorted = list_sorted_backup_paths(dir)?;
    let names: Vec<String> = sorted.iter().map(|(n, _, _, _)| n.clone()).collect();
    let to_prune = select_backups_to_prune(&names, retention_count);
    let mut pruned_count = 0usize;

    for (name, path, _, _) in sorted {
        if to_prune.contains(&name) && fs::remove_file(&path).is_ok() {
            pruned_count += 1;
        }
    }

    Ok(LocalBackupWriteResult {
        written_path: final_path.to_string_lossy().into_owned(),
        pruned_count,
    })
}

#[tauri::command]
pub fn desktop_list_local_backups(directory: String) -> Result<Vec<LocalBackupEntry>, String> {
    let dir = Path::new(directory.trim());
    if !dir.exists() || !dir.is_dir() {
        return Err("Selected backup directory does not exist.".to_string());
    }

    let sorted = list_sorted_backup_paths(dir)?;
    Ok(sorted
        .into_iter()
        .map(
            |(file_name, path, size_bytes, modified_ms)| LocalBackupEntry {
                file_name,
                path: path.to_string_lossy().into_owned(),
                size_bytes,
                modified_ms,
            },
        )
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_backup_filenames_strictly() {
        assert!(is_valid_auto_backup_filename(
            "nexus-auto-backup-2026-12-19T12-00-00Z.zip"
        ));
        assert!(!is_valid_auto_backup_filename("../evil.zip"));
        assert!(!is_valid_auto_backup_filename("notes.zip"));
    }

    #[test]
    fn never_deletes_only_valid_backup_even_with_zero_retention() {
        let single = vec!["nexus-auto-backup-1.zip".to_string()];
        assert!(select_backups_to_prune(&single, 0).is_empty());
        assert!(select_backups_to_prune(&single, 1).is_empty());

        let three = vec![
            "nexus-auto-backup-3.zip".to_string(),
            "nexus-auto-backup-2.zip".to_string(),
            "nexus-auto-backup-1.zip".to_string(),
        ];
        assert_eq!(
            select_backups_to_prune(&three, 2),
            vec!["nexus-auto-backup-1.zip".to_string()]
        );
    }
}
