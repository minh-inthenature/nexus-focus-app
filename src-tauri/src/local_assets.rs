use crate::local_fs::{is_blocked_attachment_extension, sanitize_safe_filename};
use serde::Serialize;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

const DEFAULT_MAX_READ_BYTES: u64 = 50 * 1024 * 1024; // 50 MB
const MAX_ASSET_READ_BYTES: u64 = 50 * 1024 * 1024; // 50 MB hard ceiling (AUD-010)
const MANIFEST_DIR_NAME: &str = ".nexus-assets";
const MANIFEST_FILE_NAME: &str = "manifest.json";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAssetFileMeta {
    pub relative_path: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub modified_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAssetStat {
    pub relative_path: String,
    pub exists: bool,
    pub size_bytes: u64,
    pub modified_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAssetScanResult {
    pub files: Vec<LocalAssetFileMeta>,
    pub manifest_json: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAssetBackupResult {
    pub backup_path: String,
    pub file_count: usize,
    pub total_bytes: u64,
}

fn system_time_to_rfc3339_approx(time: SystemTime) -> String {
    let secs = time
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    // Format deterministically as ISO-8601 UTC from epoch seconds without adding chrono
    let days = (secs / 86_400) as i64;
    let time_of_day = secs % 86_400;
    let hour = time_of_day / 3_600;
    let min = (time_of_day % 3_600) / 60;
    let sec = time_of_day % 60;

    // Howard Hinnant civil_from_days algorithm
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };

    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{min:02}:{sec:02}.000Z")
}

fn now_timestamp_slug() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    secs.to_string()
}

fn canonicalize_root(root_dir: &str) -> Result<PathBuf, String> {
    let trimmed = root_dir.trim();
    if trimmed.is_empty() {
        return Err("Local asset directory is not configured.".to_string());
    }
    let root = PathBuf::from(trimmed);
    fs::create_dir_all(&root)
        .map_err(|e| format!("Failed to prepare local asset directory: {e}"))?;
    root.canonicalize()
        .map_err(|e| format!("Failed to resolve local asset directory: {e}"))
}

pub fn validate_relative_path(rel: &str) -> Result<PathBuf, String> {
    let trimmed = rel.trim();
    if trimmed.is_empty() {
        return Err("Relative path cannot be empty.".to_string());
    }
    if trimmed.contains('\0') {
        return Err("Relative path contains invalid null byte.".to_string());
    }
    if trimmed.starts_with('/') || trimmed.starts_with('\\') {
        return Err("Absolute paths are not allowed.".to_string());
    }
    if trimmed.contains(':') {
        return Err("Drive prefixes or colons are not allowed in relative paths.".to_string());
    }

    let normalized = trimmed.replace('\\', "/");
    let mut out = PathBuf::new();
    for component in Path::new(&normalized).components() {
        match component {
            Component::Normal(part) => {
                let s = part.to_string_lossy();
                if s.is_empty() || s == ".." {
                    return Err("Path traversal is not allowed.".to_string());
                }
                out.push(part);
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err("Path traversal or absolute path is not allowed.".to_string());
            }
        }
    }

    if out.as_os_str().is_empty() {
        return Err("Relative path cannot resolve to directory root.".to_string());
    }
    Ok(out)
}

pub fn resolve_safe_relative_path(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let clean_rel = validate_relative_path(rel)?;
    let joined = root.join(&clean_rel);

    // Check containment for existing files directly, or nearest existing ancestor for new paths
    if joined.exists() {
        let canon = joined
            .canonicalize()
            .map_err(|e| format!("Failed to resolve asset path: {e}"))?;
        if !canon.starts_with(root) {
            return Err("Resolved path escapes local asset directory.".to_string());
        }
        return Ok(canon);
    }

    let mut ancestor = joined.parent();
    while let Some(dir) = ancestor {
        if dir.exists() {
            let canon_dir = dir
                .canonicalize()
                .map_err(|e| format!("Failed to resolve parent directory: {e}"))?;
            if !canon_dir.starts_with(root) {
                return Err("Target directory escapes local asset directory.".to_string());
            }
            break;
        }
        ancestor = dir.parent();
    }

    Ok(joined)
}

pub fn normalize_relative_path(root: &Path, full: &Path) -> Result<String, String> {
    let rel = full
        .strip_prefix(root)
        .map_err(|_| "Asset path is outside the local asset directory.".to_string())?;
    let parts: Vec<String> = rel
        .components()
        .filter_map(|c| match c {
            Component::Normal(p) => Some(p.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect();
    if parts.is_empty() {
        return Err("Relative path is empty.".to_string());
    }
    Ok(parts.join("/"))
}

fn sanitize_subdir(subdir: &str) -> Result<PathBuf, String> {
    let trimmed = subdir.trim().replace('\\', "/");
    if trimmed.is_empty() || trimmed == "." {
        return Ok(PathBuf::new());
    }
    validate_relative_path(&trimmed)
}

fn unique_target_path(dir: &Path, file_name: &str) -> PathBuf {
    let safe = sanitize_safe_filename(file_name);
    let candidate = dir.join(&safe);
    if !candidate.exists() {
        return candidate;
    }
    let path = Path::new(&safe);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("asset");
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| format!(".{s}"))
        .unwrap_or_default();

    for idx in 1..10_000 {
        let next = dir.join(format!("{stem}-{idx}{ext}"));
        if !next.exists() {
            return next;
        }
    }
    let fallback_ts = now_timestamp_slug();
    dir.join(format!("{stem}-{fallback_ts}{ext}"))
}

fn build_file_meta(root: &Path, full: &Path) -> Result<LocalAssetFileMeta, String> {
    let meta = fs::metadata(full).map_err(|e| format!("Failed to read asset metadata: {e}"))?;
    let modified_at = meta
        .modified()
        .map(system_time_to_rfc3339_approx)
        .unwrap_or_else(|_| system_time_to_rfc3339_approx(SystemTime::now()));
    let file_name = full
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("asset")
        .to_string();
    let relative_path = normalize_relative_path(root, full)?;
    Ok(LocalAssetFileMeta {
        relative_path,
        file_name,
        size_bytes: meta.len(),
        modified_at,
    })
}

fn collect_files_recursive(
    root: &Path,
    current: &Path,
    out: &mut Vec<LocalAssetFileMeta>,
) -> Result<(), String> {
    let entries = fs::read_dir(current)
        .map_err(|e| format!("Failed to read local asset directory: {e}"))?;
    for entry_res in entries {
        let entry = entry_res.map_err(|e| format!("Failed to read directory entry: {e}"))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        let file_type = entry
            .file_type()
            .map_err(|e| format!("Failed to inspect file type: {e}"))?;
        if file_type.is_symlink() {
            continue;
        }
        if file_type.is_dir() {
            collect_files_recursive(root, &path, out)?;
        } else if file_type.is_file() {
            if let Ok(meta) = build_file_meta(root, &path) {
                out.push(meta);
            }
        }
    }
    Ok(())
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(usize, u64), String> {
    fs::create_dir_all(dst)
        .map_err(|e| format!("Failed to create backup directory: {e}"))?;
    let mut count = 0usize;
    let mut total_bytes = 0u64;

    let entries = fs::read_dir(src)
        .map_err(|e| format!("Failed to read source directory for backup: {e}"))?;
    for entry_res in entries {
        let entry = entry_res.map_err(|e| format!("Failed to read backup entry: {e}"))?;
        let file_type = entry
            .file_type()
            .map_err(|e| format!("Failed to inspect entry type: {e}"))?;
        if file_type.is_symlink() {
            continue;
        }
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        if file_type.is_dir() {
            let (c, b) = copy_dir_recursive(&src_path, &dst_path)?;
            count += c;
            total_bytes += b;
        } else if file_type.is_file() {
            let bytes = fs::copy(&src_path, &dst_path)
                .map_err(|e| format!("Failed to copy asset during backup: {e}"))?;
            count += 1;
            total_bytes += bytes;
        }
    }
    Ok((count, total_bytes))
}

#[tauri::command]
pub fn local_assets_get_default_dir(app: AppHandle) -> Result<String, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {e}"))?;
    let dir = base.join("NexusAssets");
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create default local assets directory: {e}"))?;
    Ok(dir.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn local_assets_import_file(
    root_dir: String,
    source_path: String,
    target_subdir: String,
    suggested_name: Option<String>,
) -> Result<LocalAssetFileMeta, String> {
    let root = canonicalize_root(&root_dir)?;
    let src = PathBuf::from(source_path.trim());
    if !src.exists() || !src.is_file() {
        return Err("Selected source file does not exist.".to_string());
    }
    let canon_src = src
        .canonicalize()
        .map_err(|e| format!("Failed to resolve source file: {e}"))?;

    // If source file is already inside root_dir, reference it in place without duplicating
    if canon_src.starts_with(&root) {
        return build_file_meta(&root, &canon_src);
    }

    let subdir = sanitize_subdir(&target_subdir)?;
    let target_dir = root.join(&subdir);
    fs::create_dir_all(&target_dir)
        .map_err(|e| format!("Failed to create asset subdirectory: {e}"))?;
    let canon_target_dir = target_dir
        .canonicalize()
        .map_err(|e| format!("Failed to resolve asset subdirectory: {e}"))?;
    if !canon_target_dir.starts_with(&root) {
        return Err("Asset subdirectory escapes the approved root directory.".to_string());
    }

    let raw_name = suggested_name
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            canon_src
                .file_name()
                .and_then(|s| s.to_str())
                .map(|s| s.to_string())
        })
        .unwrap_or_else(|| "asset".to_string());
    let dest = unique_target_path(&canon_target_dir, &raw_name);
    fs::copy(&canon_src, &dest)
        .map_err(|e| format!("Failed to copy file into local asset library: {e}"))?;

    let canon_dest = dest
        .canonicalize()
        .map_err(|e| format!("Failed to resolve imported asset path: {e}"))?;
    build_file_meta(&root, &canon_dest)
}

#[tauri::command]
pub fn local_assets_save_bytes(
    root_dir: String,
    target_subdir: String,
    file_name: String,
    bytes: Vec<u8>,
) -> Result<LocalAssetFileMeta, String> {
    let root = canonicalize_root(&root_dir)?;
    if bytes.is_empty() {
        return Err("Cannot save an empty asset.".to_string());
    }
    let subdir = sanitize_subdir(&target_subdir)?;
    let target_dir = root.join(&subdir);
    fs::create_dir_all(&target_dir)
        .map_err(|e| format!("Failed to create asset subdirectory: {e}"))?;
    let canon_target_dir = target_dir
        .canonicalize()
        .map_err(|e| format!("Failed to resolve asset subdirectory: {e}"))?;
    if !canon_target_dir.starts_with(&root) {
        return Err("Asset subdirectory escapes the approved root directory.".to_string());
    }

    let dest = unique_target_path(&canon_target_dir, &file_name);
    let tmp_name = format!(
        ".{}.{}.tmp",
        dest.file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("asset"),
        uuid::Uuid::new_v4().simple()
    );
    let tmp_path = canon_target_dir.join(tmp_name);
    fs::write(&tmp_path, &bytes)
        .map_err(|e| format!("Failed to write temporary asset file: {e}"))?;
    if let Err(e) = fs::rename(&tmp_path, &dest) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Failed to finalize saved asset file: {e}"));
    }

    let canon_dest = dest
        .canonicalize()
        .map_err(|e| format!("Failed to resolve saved asset path: {e}"))?;
    build_file_meta(&root, &canon_dest)
}

fn read_asset_bytes_inner(
    root_dir: String,
    relative_path: String,
    max_bytes: Option<u64>,
) -> Result<Vec<u8>, String> {
    let root = canonicalize_root(&root_dir)?;
    let full = resolve_safe_relative_path(&root, &relative_path)?;
    if !full.exists() || !full.is_file() {
        return Err("Local asset file was not found on disk.".to_string());
    }
    let cap = max_bytes
        .unwrap_or(DEFAULT_MAX_READ_BYTES)
        .min(MAX_ASSET_READ_BYTES);
    let len = fs::metadata(&full)
        .map_err(|e| format!("Failed to inspect asset size: {e}"))?
        .len();
    if len > cap {
        return Err(format!(
            "Asset exceeds the inline preview limit ({} MB). Open it in your default application instead.",
            cap / (1024 * 1024)
        ));
    }
    fs::read(&full).map_err(|e| format!("Failed to read local asset: {e}"))
}

#[tauri::command]
pub fn local_assets_read_bytes(
    root_dir: String,
    relative_path: String,
    max_bytes: Option<u64>,
) -> Result<tauri::ipc::Response, String> {
    let bytes = read_asset_bytes_inner(root_dir, relative_path, max_bytes)?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn local_assets_stat_batch(
    root_dir: String,
    relative_paths: Vec<String>,
) -> Result<Vec<LocalAssetStat>, String> {
    let root = canonicalize_root(&root_dir)?;
    let mut results = Vec::with_capacity(relative_paths.len());
    for rel in relative_paths {
        match resolve_safe_relative_path(&root, &rel) {
            Ok(full) if full.exists() && full.is_file() => {
                let meta = fs::metadata(&full).ok();
                results.push(LocalAssetStat {
                    relative_path: rel,
                    exists: true,
                    size_bytes: meta.as_ref().map(|m| m.len()).unwrap_or(0),
                    modified_at: meta
                        .and_then(|m| m.modified().ok())
                        .map(system_time_to_rfc3339_approx),
                });
            }
            _ => {
                results.push(LocalAssetStat {
                    relative_path: rel,
                    exists: false,
                    size_bytes: 0,
                    modified_at: None,
                });
            }
        }
    }
    Ok(results)
}

#[tauri::command]
pub fn local_assets_scan_directory(root_dir: String) -> Result<LocalAssetScanResult, String> {
    let root = canonicalize_root(&root_dir)?;
    let mut files = Vec::new();
    collect_files_recursive(&root, &root, &mut files)?;

    let manifest_path = root.join(MANIFEST_DIR_NAME).join(MANIFEST_FILE_NAME);
    let manifest_json = if manifest_path.exists() && manifest_path.is_file() {
        fs::read_to_string(&manifest_path).ok()
    } else {
        None
    };

    Ok(LocalAssetScanResult {
        files,
        manifest_json,
    })
}

#[tauri::command]
pub fn local_assets_write_manifest(
    root_dir: String,
    manifest_json: String,
) -> Result<(), String> {
    let root = canonicalize_root(&root_dir)?;
    let meta_dir = root.join(MANIFEST_DIR_NAME);
    fs::create_dir_all(&meta_dir)
        .map_err(|e| format!("Failed to create manifest directory: {e}"))?;
    let tmp = meta_dir.join("manifest.json.tmp");
    let dest = meta_dir.join(MANIFEST_FILE_NAME);
    fs::write(&tmp, manifest_json.as_bytes())
        .map_err(|e| format!("Failed to write temporary asset manifest: {e}"))?;
    fs::rename(&tmp, &dest)
        .map_err(|e| format!("Failed to finalize asset manifest: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn local_assets_rename(
    root_dir: String,
    old_relative_path: String,
    new_file_name: String,
) -> Result<LocalAssetFileMeta, String> {
    let root = canonicalize_root(&root_dir)?;
    let old_full = resolve_safe_relative_path(&root, &old_relative_path)?;
    if !old_full.exists() || !old_full.is_file() {
        return Err("Asset file does not exist.".to_string());
    }
    let parent = old_full
        .parent()
        .ok_or_else(|| "Invalid asset parent directory.".to_string())?;
    let safe_name = sanitize_safe_filename(&new_file_name);
    let desired = parent.join(&safe_name);
    let dest = if desired == old_full {
        return build_file_meta(&root, &old_full);
    } else if desired.exists() {
        unique_target_path(parent, &safe_name)
    } else {
        desired
    };
    fs::rename(&old_full, &dest).map_err(|e| format!("Failed to rename local asset: {e}"))?;
    let canon_dest = dest
        .canonicalize()
        .map_err(|e| format!("Failed to resolve renamed asset: {e}"))?;
    build_file_meta(&root, &canon_dest)
}

#[tauri::command]
pub fn local_assets_delete(root_dir: String, relative_path: String) -> Result<(), String> {
    let root = canonicalize_root(&root_dir)?;
    let full = resolve_safe_relative_path(&root, &relative_path)?;
    if !full.exists() {
        return Ok(());
    }
    if !full.is_file() {
        return Err("Target path is not a file.".to_string());
    }
    fs::remove_file(&full).map_err(|e| format!("Failed to delete local asset: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn local_assets_open_external(
    app: AppHandle,
    root_dir: String,
    relative_path: String,
) -> Result<(), String> {
    let root = canonicalize_root(&root_dir)?;
    let full = resolve_safe_relative_path(&root, &relative_path)?;
    if !full.exists() || !full.is_file() {
        return Err("Local asset file was not found on disk.".to_string());
    }
    let file_name = full
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("asset");
    if is_blocked_attachment_extension(file_name) {
        return Err(
            "Opening executable or script files directly is blocked for security.".to_string(),
        );
    }
    app.opener()
        .open_path(full.to_string_lossy().as_ref(), None::<&str>)
        .map_err(|e| format!("Failed to open file in default application: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn local_assets_backup_directory(
    root_dir: String,
    dest_dir: String,
) -> Result<LocalAssetBackupResult, String> {
    let root = canonicalize_root(&root_dir)?;
    let dest_base = PathBuf::from(dest_dir.trim());
    if dest_dir.trim().is_empty() {
        return Err("Backup destination directory cannot be empty.".to_string());
    }
    fs::create_dir_all(&dest_base)
        .map_err(|e| format!("Failed to create backup parent directory: {e}"))?;
    let canon_dest_base = dest_base
        .canonicalize()
        .map_err(|e| format!("Failed to resolve backup destination: {e}"))?;
    if canon_dest_base.starts_with(&root) {
        return Err(
            "Backup destination cannot be inside the local asset directory itself.".to_string(),
        );
    }
    let backup_folder = canon_dest_base.join(format!("nexus-assets-backup-{}", now_timestamp_slug()));
    let (file_count, total_bytes) = copy_dir_recursive(&root, &backup_folder)?;
    Ok(LocalAssetBackupResult {
        backup_path: backup_folder.to_string_lossy().into_owned(),
        file_count,
        total_bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "nexus-local-assets-test-{label}-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn rejects_path_traversal_and_absolute_paths() {
        assert!(validate_relative_path("../secret.txt").is_err());
        assert!(validate_relative_path("a/../../b.png").is_err());
        assert!(validate_relative_path("/etc/passwd").is_err());
        assert!(validate_relative_path(r"C:\Windows\win.ini").is_err());
        assert!(validate_relative_path("").is_err());
        assert!(validate_relative_path("clipboard/2026-12/shot.png").is_ok());
    }

    #[test]
    fn supports_save_read_stat_rename_scan_backup_and_delete() {
        let root = make_temp_dir("roundtrip");
        let backup_dest = make_temp_dir("backup");
        let root_str = root.to_string_lossy().into_owned();
        let backup_str = backup_dest.to_string_lossy().into_owned();

        let saved = local_assets_save_bytes(
            root_str.clone(),
            "clipboard/2026-12".to_string(),
            "shot.png".to_string(),
            vec![137, 80, 78, 71, 1, 2, 3, 4],
        )
        .unwrap();
        assert_eq!(saved.relative_path, "clipboard/2026-12/shot.png");
        assert_eq!(saved.size_bytes, 8);

        let bytes = read_asset_bytes_inner(root_str.clone(), saved.relative_path.clone(), None)
            .unwrap();
        assert_eq!(bytes, vec![137, 80, 78, 71, 1, 2, 3, 4]);
        let _ipc_resp =
            local_assets_read_bytes(root_str.clone(), saved.relative_path.clone(), None).unwrap();

        let renamed = local_assets_rename(
            root_str.clone(),
            saved.relative_path.clone(),
            "diagram.png".to_string(),
        )
        .unwrap();
        assert_eq!(renamed.relative_path, "clipboard/2026-12/diagram.png");

        let stats = local_assets_stat_batch(
            root_str.clone(),
            vec![
                renamed.relative_path.clone(),
                "missing/gone.pdf".to_string(),
            ],
        )
        .unwrap();
        assert!(stats[0].exists);
        assert!(!stats[1].exists);

        local_assets_write_manifest(root_str.clone(), r#"{"version":1}"#.to_string()).unwrap();
        let scan = local_assets_scan_directory(root_str.clone()).unwrap();
        assert_eq!(scan.files.len(), 1);
        assert_eq!(scan.manifest_json.as_deref(), Some(r#"{"version":1}"#));

        let backup = local_assets_backup_directory(root_str.clone(), backup_str).unwrap();
        assert_eq!(backup.file_count, 2); // asset + manifest
        assert!(PathBuf::from(&backup.backup_path).exists());

        local_assets_delete(root_str, renamed.relative_path).unwrap();
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&backup_dest);
    }

    #[test]
    fn rejects_backup_inside_asset_root() {
        let root = make_temp_dir("inside-backup");
        let sub = root.join("backups");
        let res = local_assets_backup_directory(
            root.to_string_lossy().into_owned(),
            sub.to_string_lossy().into_owned(),
        );
        assert!(res.is_err());
        let _ = fs::remove_dir_all(&root);
    }
}
