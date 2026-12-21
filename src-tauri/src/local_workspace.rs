use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::State;
use uuid::Uuid;

use crate::workspace_watcher::WorkspaceWatcherManager;

const SCHEMA_VERSION: u32 = 1;
const IGNORED_DIRS: &[&str] = &[".nexus", ".git", "node_modules"];
const ENTITY_TABLES: &[&str] = &[
    "tasks",
    "calendar_events",
    "habits",
    "habit_logs",
    "focus_sessions",
    "skills",
    "skill_topics",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceManifest {
    pub id: String,
    pub name: String,
    pub schema_version: u32,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalWorkspaceInfo {
    pub id: String,
    pub name: String,
    pub root_path: String,
    pub schema_version: u32,
    pub created_at: String,
    pub note_count: usize,
    pub folder_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReconcileSummary {
    pub added_folders: usize,
    pub removed_folders: usize,
    pub added_notes: usize,
    pub updated_notes: usize,
    pub removed_notes: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalFolderDto {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub rel_path: String,
    pub skill_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalNoteDto {
    pub id: String,
    pub folder_id: Option<String>,
    pub rel_path: String,
    pub title: String,
    pub content: String,
    #[serde(rename = "type")]
    pub note_type: String,
    pub language: Option<String>,
    pub is_favorite: bool,
    pub is_daily: bool,
    pub daily_date: Option<String>,
    pub revision: i64,
    pub mtime_ms: i64,
    pub content_hash: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalCreateNoteInput {
    pub folder_id: Option<String>,
    pub title: String,
    pub content: String,
    #[serde(rename = "type")]
    pub note_type: Option<String>,
    pub language: Option<String>,
    pub is_daily: Option<bool>,
    pub daily_date: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalNoteUpdateResult {
    pub status: String,
    pub note: LocalNoteDto,
    pub disk_content: Option<String>,
    pub disk_hash: Option<String>,
    pub disk_mtime_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAttachmentMetaDto {
    pub id: String,
    pub note_id: String,
    pub file_name: String,
    pub mime_type: String,
    pub size: i64,
    pub rel_path: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAttachmentDataDto {
    pub meta: LocalAttachmentMetaDto,
    pub base64_data: String,
}

pub struct ActiveLocalWorkspace {
    pub info: WorkspaceManifest,
    pub root_path: PathBuf,
    pub conn: Connection,
}

#[derive(Default)]
pub struct LocalWorkspaceManager {
    active: Mutex<Option<ActiveLocalWorkspace>>,
}

impl LocalWorkspaceManager {
    pub fn active_root_and_id(&self) -> Result<(PathBuf, String), String> {
        let guard = self
            .active
            .lock()
            .map_err(|_| "Local workspace mutex poisoned".to_string())?;
        let ws = guard
            .as_ref()
            .ok_or_else(|| "No active local workspace".to_string())?;
        Ok((ws.root_path.clone(), ws.info.id.clone()))
    }

    pub fn create_workspace(
        &self,
        root_path: &str,
        name: Option<&str>,
    ) -> Result<LocalWorkspaceInfo, String> {
        let target = PathBuf::from(root_path);
        fs::create_dir_all(&target)
            .map_err(|e| format!("Failed to create workspace directory '{}': {e}", root_path))?;
        self.open_or_init_workspace(&target, name)
    }

    pub fn open_workspace(&self, root_path: &str) -> Result<LocalWorkspaceInfo, String> {
        let target = PathBuf::from(root_path);
        if !target.exists() || !target.is_dir() {
            return Err(format!(
                "Workspace folder does not exist or is not a directory: {root_path}"
            ));
        }
        self.open_or_init_workspace(&target, None)
    }

    fn open_or_init_workspace(
        &self,
        target: &Path,
        explicit_name: Option<&str>,
    ) -> Result<LocalWorkspaceInfo, String> {
        let canonical_root = fs::canonicalize(target)
            .map_err(|e| format!("Failed to resolve workspace directory: {e}"))?;
        let nexus_dir = canonical_root.join(".nexus");
        let attachments_dir = nexus_dir.join("attachments");
        fs::create_dir_all(&attachments_dir)
            .map_err(|e| format!("Failed to initialize .nexus metadata directory: {e}"))?;

        let manifest_path = nexus_dir.join("workspace.json");
        let manifest = if manifest_path.exists() {
            let raw = fs::read_to_string(&manifest_path)
                .map_err(|e| format!("Failed to read workspace.json: {e}"))?;
            serde_json::from_str::<WorkspaceManifest>(&raw)
                .map_err(|e| format!("Invalid workspace.json: {e}"))?
        } else {
            let fallback_name = canonical_root
                .file_name()
                .and_then(|s| s.to_str())
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("Local Workspace")
                .to_string();
            let chosen_name = explicit_name
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned)
                .unwrap_or(fallback_name);
            let created = WorkspaceManifest {
                id: Uuid::new_v4().to_string(),
                name: chosen_name,
                schema_version: SCHEMA_VERSION,
                created_at: now_iso_utc(),
            };
            let json = serde_json::to_string_pretty(&created)
                .map_err(|e| format!("Failed to serialize workspace.json: {e}"))?;
            fs::write(&manifest_path, json)
                .map_err(|e| format!("Failed to write workspace.json: {e}"))?;
            created
        };

        let db_path = nexus_dir.join("workspace.db");
        let conn = Connection::open(&db_path)
            .map_err(|e| format!("Failed to open SQLite workspace database: {e}"))?;
        let _ = conn.busy_timeout(std::time::Duration::from_millis(5000));
        conn.execute_batch("PRAGMA busy_timeout = 5000;")
            .map_err(|e| format!("Failed to configure SQLite busy_timeout: {e}"))?;
        init_sqlite_schema(&conn)?;

        let mut ws = ActiveLocalWorkspace {
            info: manifest,
            root_path: canonical_root,
            conn,
        };
        reconcile_internal(&mut ws)?;
        let counts = count_workspace_items(&ws.conn)?;

        let result = LocalWorkspaceInfo {
            id: ws.info.id.clone(),
            name: ws.info.name.clone(),
            root_path: ws.root_path.to_string_lossy().to_string(),
            schema_version: ws.info.schema_version,
            created_at: ws.info.created_at.clone(),
            note_count: counts.0,
            folder_count: counts.1,
        };

        let mut guard = self
            .active
            .lock()
            .map_err(|_| "Local workspace mutex poisoned".to_string())?;
        *guard = Some(ws);
        Ok(result)
    }

    pub fn close_workspace(&self) -> Result<(), String> {
        let mut guard = self
            .active
            .lock()
            .map_err(|_| "Local workspace mutex poisoned".to_string())?;
        *guard = None;
        Ok(())
    }

    pub fn reconcile(&self) -> Result<ReconcileSummary, String> {
        self.with_active_mut(reconcile_internal)
    }

    fn with_active<F, T>(&self, f: F) -> Result<T, String>
    where
        F: FnOnce(&ActiveLocalWorkspace) -> Result<T, String>,
    {
        let guard = self
            .active
            .lock()
            .map_err(|_| "Local workspace mutex poisoned".to_string())?;
        let ws = guard
            .as_ref()
            .ok_or_else(|| "No active local workspace".to_string())?;
        f(ws)
    }

    fn with_active_mut<F, T>(&self, f: F) -> Result<T, String>
    where
        F: FnOnce(&mut ActiveLocalWorkspace) -> Result<T, String>,
    {
        let mut guard = self
            .active
            .lock()
            .map_err(|_| "Local workspace mutex poisoned".to_string())?;
        let ws = guard
            .as_mut()
            .ok_or_else(|| "No active local workspace".to_string())?;
        f(ws)
    }
}

fn now_epoch_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn system_time_to_ms(t: SystemTime) -> i64 {
    t.duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn format_epoch_ms_iso_utc(ms: u128) -> String {
    let total_secs = (ms / 1000) as i64;
    let millis = (ms % 1000) as u32;
    let days = total_secs.div_euclid(86_400);
    let secs_of_day = total_secs.rem_euclid(86_400);
    let hour = secs_of_day / 3_600;
    let minute = (secs_of_day % 3_600) / 60;
    let second = secs_of_day % 60;

    // Howard Hinnant civil-from-days algorithm (UTC)
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let mut year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = mp + if mp < 10 { 3 } else { -9 };
    if month <= 2 {
        year += 1;
    }

    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}

fn now_iso_utc() -> String {
    format_epoch_ms_iso_utc(now_epoch_ms())
}

fn fnv1a_64_hex(bytes: &[u8]) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

pub fn sanitize_fs_name(raw: &str, fallback: &str) -> String {
    let mut cleaned = String::with_capacity(raw.len());
    for ch in raw.chars() {
        let disallowed =
            ch.is_control() || matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*');
        cleaned.push(if disallowed { '_' } else { ch });
    }
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() || trimmed.chars().all(|c| c == '_') {
        fallback.to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn resolve_contained_path(root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    if rel_path.contains('\0') {
        return Err("Invalid path: NUL byte is not allowed".to_string());
    }
    let normalized = rel_path.replace('\\', "/");
    let candidate = Path::new(&normalized);
    if candidate.is_absolute() {
        return Err("Invalid path: absolute path is not allowed".to_string());
    }

    let mut clean_parts: Vec<String> = Vec::new();
    for comp in candidate.components() {
        match comp {
            Component::Normal(seg) => {
                let s = seg.to_string_lossy().to_string();
                if s.eq_ignore_ascii_case(".nexus") || s.eq_ignore_ascii_case(".git") {
                    return Err("Access to internal workspace metadata directory is denied".into());
                }
                clean_parts.push(s);
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err("Invalid path: traversal outside workspace root is denied".into());
            }
        }
    }

    if clean_parts.is_empty() {
        return Err("Invalid path: empty relative path".to_string());
    }

    let mut joined = root.to_path_buf();
    for part in clean_parts {
        joined.push(part);
    }

    let canonical_root =
        fs::canonicalize(root).map_err(|e| format!("Workspace root invalid: {e}"))?;
    if joined.exists() {
        let canonical_target =
            fs::canonicalize(&joined).map_err(|e| format!("Failed to resolve target path: {e}"))?;
        if !canonical_target.starts_with(&canonical_root) {
            return Err("Path escapes workspace root".to_string());
        }
    } else if let Some(parent) = joined.parent() {
        if parent.exists() {
            let canonical_parent = fs::canonicalize(parent)
                .map_err(|e| format!("Failed to resolve parent directory: {e}"))?;
            if !canonical_parent.starts_with(&canonical_root) {
                return Err("Parent directory escapes workspace root".to_string());
            }
        }
    }

    Ok(joined)
}

fn resolve_attachment_contained_path(root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    if rel_path.contains('\0') {
        return Err("Invalid attachment path".to_string());
    }
    let normalized = rel_path.replace('\\', "/");
    if !normalized.starts_with(".nexus/attachments/") {
        return Err("Attachment path must stay inside .nexus/attachments".to_string());
    }
    let tail = normalized.trim_start_matches(".nexus/attachments/");
    if tail.is_empty() || tail.contains('/') || tail == "." || tail == ".." {
        return Err("Invalid attachment filename".to_string());
    }
    Ok(root.join(".nexus").join("attachments").join(tail))
}

fn init_sqlite_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        r#"
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;

        CREATE TABLE IF NOT EXISTS folder_index (
            id TEXT PRIMARY KEY,
            rel_path TEXT NOT NULL UNIQUE,
            skill_id TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS note_index (
            id TEXT PRIMARY KEY,
            folder_id TEXT,
            rel_path TEXT NOT NULL UNIQUE,
            title TEXT NOT NULL,
            note_type TEXT NOT NULL,
            language TEXT,
            is_favorite INTEGER NOT NULL DEFAULT 0,
            is_daily INTEGER NOT NULL DEFAULT 0,
            daily_date TEXT,
            revision INTEGER NOT NULL DEFAULT 1,
            mtime_ms INTEGER NOT NULL DEFAULT 0,
            content_hash TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS attachment_index (
            id TEXT PRIMARY KEY,
            note_id TEXT NOT NULL,
            file_name TEXT NOT NULL,
            mime_type TEXT NOT NULL,
            size INTEGER NOT NULL,
            rel_path TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS tasks (
            id TEXT PRIMARY KEY,
            parent_id TEXT,
            updated_at TEXT NOT NULL,
            deleted_at TEXT,
            payload_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS calendar_events (
            id TEXT PRIMARY KEY,
            parent_id TEXT,
            updated_at TEXT NOT NULL,
            deleted_at TEXT,
            payload_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS habits (
            id TEXT PRIMARY KEY,
            parent_id TEXT,
            updated_at TEXT NOT NULL,
            deleted_at TEXT,
            payload_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS habit_logs (
            id TEXT PRIMARY KEY,
            parent_id TEXT,
            updated_at TEXT NOT NULL,
            deleted_at TEXT,
            payload_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS focus_sessions (
            id TEXT PRIMARY KEY,
            parent_id TEXT,
            updated_at TEXT NOT NULL,
            deleted_at TEXT,
            payload_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS skills (
            id TEXT PRIMARY KEY,
            parent_id TEXT,
            updated_at TEXT NOT NULL,
            deleted_at TEXT,
            payload_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS skill_topics (
            id TEXT PRIMARY KEY,
            parent_id TEXT,
            updated_at TEXT NOT NULL,
            deleted_at TEXT,
            payload_json TEXT NOT NULL
        );
        "#,
    )
    .map_err(|e| format!("Failed to initialize SQLite schema: {e}"))
}

fn count_workspace_items(conn: &Connection) -> Result<(usize, usize), String> {
    let notes: i64 = conn
        .query_row("SELECT COUNT(*) FROM note_index", [], |r| r.get(0))
        .map_err(|e| format!("SQLite count notes failed: {e}"))?;
    let folders: i64 = conn
        .query_row("SELECT COUNT(*) FROM folder_index", [], |r| r.get(0))
        .map_err(|e| format!("SQLite count folders failed: {e}"))?;
    Ok((notes.max(0) as usize, folders.max(0) as usize))
}

fn infer_note_type_and_lang(rel_path: &str) -> Option<(&'static str, Option<&'static str>)> {
    let lower = rel_path.to_ascii_lowercase();
    if lower.ends_with(".canvas.json") || lower.ends_with(".excalidraw") {
        return Some(("canvas", None));
    }
    if lower.ends_with(".md") || lower.ends_with(".markdown") {
        return Some(("markdown", None));
    }
    if lower.ends_with(".txt") {
        return Some(("text", None));
    }
    if lower.ends_with(".py") {
        return Some(("code", Some("python")));
    }
    if lower.ends_with(".cpp")
        || lower.ends_with(".cc")
        || lower.ends_with(".cxx")
        || lower.ends_with(".hpp")
    {
        return Some(("code", Some("cpp")));
    }
    if lower.ends_with(".c") || lower.ends_with(".h") {
        return Some(("code", Some("c")));
    }
    if lower.ends_with(".ts") || lower.ends_with(".tsx") {
        return Some(("code", Some("typescript")));
    }
    if lower.ends_with(".js") || lower.ends_with(".jsx") {
        return Some(("code", Some("javascript")));
    }
    if lower.ends_with(".sql") {
        return Some(("code", Some("sql")));
    }
    None
}

fn extension_for_note(note_type: &str, language: Option<&str>) -> &'static str {
    match note_type {
        "text" => ".txt",
        "canvas" => ".excalidraw",
        "code" => match language.unwrap_or("javascript") {
            "python" => ".py",
            "cpp" => ".cpp",
            "c" => ".c",
            "typescript" => ".ts",
            "sql" => ".sql",
            _ => ".js",
        },
        _ => ".md",
    }
}

fn extract_title_from_rel_path(rel_path: &str) -> String {
    let file_name = rel_path.rsplit('/').next().unwrap_or(rel_path);
    let lower = file_name.to_ascii_lowercase();
    if lower.ends_with(".canvas.json") {
        return file_name[..file_name.len() - ".canvas.json".len()].to_string();
    }
    match file_name.rfind('.') {
        Some(idx) if idx > 0 => file_name[..idx].to_string(),
        _ => file_name.to_string(),
    }
}

fn should_skip_entry_name(name: &str) -> bool {
    if IGNORED_DIRS.contains(&name) || name == ".DS_Store" {
        return true;
    }
    name.starts_with('.')
}

fn walk_disk_tree(
    cur: &Path,
    prefix: &str,
    dirs: &mut Vec<String>,
    files: &mut Vec<String>,
) -> Result<(), String> {
    let entries = fs::read_dir(cur)
        .map_err(|e| format!("Failed to read directory '{}': {e}", cur.display()))?;

    let mut sorted: Vec<_> = entries.filter_map(Result::ok).collect();
    sorted.sort_by_key(|a| a.file_name());

    for entry in sorted {
        let name = entry.file_name().to_string_lossy().to_string();
        if should_skip_entry_name(&name) {
            continue;
        }
        let path = entry.path();
        let file_type = match entry.file_type() {
            Ok(ft) => ft,
            Err(_) => continue,
        };
        if file_type.is_symlink() {
            continue;
        }
        let rel = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };

        if file_type.is_dir() {
            dirs.push(rel.clone());
            walk_disk_tree(&path, &rel, dirs, files)?;
        } else if file_type.is_file() && infer_note_type_and_lang(&rel).is_some() {
            files.push(rel);
        }
    }

    Ok(())
}

fn reconcile_internal(ws: &mut ActiveLocalWorkspace) -> Result<ReconcileSummary, String> {
    let mut disk_dirs = Vec::new();
    let mut disk_files = Vec::new();
    walk_disk_tree(&ws.root_path, "", &mut disk_dirs, &mut disk_files)?;

    let disk_dir_set: HashSet<String> = disk_dirs.iter().cloned().collect();
    let disk_file_set: HashSet<String> = disk_files.iter().cloned().collect();

    let mut summary = ReconcileSummary {
        added_folders: 0,
        removed_folders: 0,
        added_notes: 0,
        updated_notes: 0,
        removed_notes: 0,
    };

    let now = now_iso_utc();
    let tx = ws
        .conn
        .transaction()
        .map_err(|e| format!("Failed to begin reconcile transaction: {e}"))?;

    // Existing folders
    let mut folder_id_by_rel: HashMap<String, String> = HashMap::new();
    {
        let mut stmt = tx
            .prepare("SELECT id, rel_path FROM folder_index")
            .map_err(|e| format!("SQLite prepare failed: {e}"))?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| format!("SQLite query failed: {e}"))?;
        for row in rows {
            let (id, rel) = row.map_err(|e| format!("SQLite row error: {e}"))?;
            folder_id_by_rel.insert(rel, id);
        }
    }

    let stale_folders: Vec<String> = folder_id_by_rel
        .iter()
        .filter(|(rel, _)| !disk_dir_set.contains(*rel))
        .map(|(_, id)| id.clone())
        .collect();
    for id in stale_folders {
        tx.execute("DELETE FROM folder_index WHERE id = ?1", params![id])
            .map_err(|e| format!("SQLite delete stale folder failed: {e}"))?;
        summary.removed_folders += 1;
    }
    folder_id_by_rel.retain(|rel, _| disk_dir_set.contains(rel));

    for rel in &disk_dirs {
        if !folder_id_by_rel.contains_key(rel) {
            let id = Uuid::new_v4().to_string();
            tx.execute(
                "INSERT INTO folder_index (id, rel_path, skill_id, created_at, updated_at) VALUES (?1, ?2, NULL, ?3, ?4)",
                params![id, rel, now, now],
            )
            .map_err(|e| format!("SQLite insert folder failed: {e}"))?;
            folder_id_by_rel.insert(rel.clone(), id);
            summary.added_folders += 1;
        }
    }

    // Existing notes
    let mut existing_notes: HashMap<String, (String, i64, String, Option<String>)> = HashMap::new();
    {
        let mut stmt = tx
            .prepare("SELECT id, rel_path, revision, content_hash, folder_id FROM note_index")
            .map_err(|e| format!("SQLite prepare notes failed: {e}"))?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, Option<String>>(4)?,
                ))
            })
            .map_err(|e| format!("SQLite query notes failed: {e}"))?;
        for row in rows {
            let (id, rel, rev, hash, fid) = row.map_err(|e| format!("SQLite row error: {e}"))?;
            existing_notes.insert(rel, (id, rev, hash, fid));
        }
    }

    let stale_note_ids: Vec<String> = existing_notes
        .iter()
        .filter(|(rel, _)| !disk_file_set.contains(*rel))
        .map(|(_, (id, _, _, _))| id.clone())
        .collect();
    for id in stale_note_ids {
        tx.execute("DELETE FROM note_index WHERE id = ?1", params![id])
            .map_err(|e| format!("SQLite delete stale note failed: {e}"))?;
        summary.removed_notes += 1;
    }

    for rel in &disk_files {
        let abs = resolve_contained_path(&ws.root_path, rel)?;
        let bytes = match fs::read(&abs) {
            Ok(b) => b,
            Err(_) => continue,
        };
        let meta = match fs::metadata(&abs) {
            Ok(m) => m,
            Err(_) => continue,
        };
        let mtime_ms = meta
            .modified()
            .map(system_time_to_ms)
            .unwrap_or_else(|_| now_epoch_ms() as i64);
        let hash = fnv1a_64_hex(&bytes);
        let parent_rel = rel.rsplit_once('/').map(|(p, _)| p.to_string());
        let folder_id = parent_rel
            .as_ref()
            .and_then(|p| folder_id_by_rel.get(p).cloned());
        let (note_type, lang) = infer_note_type_and_lang(rel).unwrap_or(("markdown", None));
        let title = extract_title_from_rel_path(rel);

        if let Some((id, rev, prev_hash, prev_folder_id)) = existing_notes.get(rel) {
            if prev_hash != &hash || prev_folder_id != &folder_id {
                let updated_at = format_epoch_ms_iso_utc(mtime_ms.max(0) as u128);
                tx.execute(
                    "UPDATE note_index SET folder_id = ?1, mtime_ms = ?2, content_hash = ?3, revision = ?4, updated_at = ?5 WHERE id = ?6",
                    params![folder_id, mtime_ms, hash, rev + 1, updated_at, id],
                )
                .map_err(|e| format!("SQLite update note index failed: {e}"))?;
                summary.updated_notes += 1;
            }
        } else {
            let id = Uuid::new_v4().to_string();
            let created_at = meta
                .created()
                .map(|t| format_epoch_ms_iso_utc(system_time_to_ms(t).max(0) as u128))
                .unwrap_or_else(|_| now.clone());
            let updated_at = format_epoch_ms_iso_utc(mtime_ms.max(0) as u128);
            tx.execute(
                "INSERT INTO note_index (id, folder_id, rel_path, title, note_type, language, is_favorite, is_daily, daily_date, revision, mtime_ms, content_hash, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, 0, NULL, 1, ?7, ?8, ?9, ?10)",
                params![id, folder_id, rel, title, note_type, lang, mtime_ms, hash, created_at, updated_at],
            )
            .map_err(|e| format!("SQLite insert discovered note failed: {e}"))?;
            summary.added_notes += 1;
        }
    }

    tx.commit()
        .map_err(|e| format!("Failed to commit reconcile transaction: {e}"))?;

    Ok(summary)
}

fn folder_row_to_dto(
    id: String,
    rel_path: String,
    skill_id: Option<String>,
    created_at: String,
    updated_at: String,
    rel_to_id: &HashMap<String, String>,
) -> LocalFolderDto {
    let name = rel_path.rsplit('/').next().unwrap_or(&rel_path).to_string();
    let parent_id = rel_path
        .rsplit_once('/')
        .and_then(|(parent_rel, _)| rel_to_id.get(parent_rel).cloned());

    LocalFolderDto {
        id,
        name,
        parent_id,
        rel_path,
        skill_id,
        created_at,
        updated_at,
    }
}

fn list_folders_internal(ws: &ActiveLocalWorkspace) -> Result<Vec<LocalFolderDto>, String> {
    let mut stmt = ws
        .conn
        .prepare("SELECT id, rel_path, skill_id, created_at, updated_at FROM folder_index ORDER BY rel_path ASC")
        .map_err(|e| format!("SQLite prepare list_folders failed: {e}"))?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
            ))
        })
        .map_err(|e| format!("SQLite query list_folders failed: {e}"))?;

    let mut raw_items = Vec::new();
    let mut rel_to_id = HashMap::new();
    for row in rows {
        let item = row.map_err(|e| format!("SQLite row error: {e}"))?;
        rel_to_id.insert(item.1.clone(), item.0.clone());
        raw_items.push(item);
    }

    Ok(raw_items
        .into_iter()
        .map(|(id, rel_path, skill_id, created_at, updated_at)| {
            folder_row_to_dto(id, rel_path, skill_id, created_at, updated_at, &rel_to_id)
        })
        .collect())
}

fn get_folder_rel_by_id(conn: &Connection, folder_id: &str) -> Result<Option<String>, String> {
    conn.query_row(
        "SELECT rel_path FROM folder_index WHERE id = ?1",
        params![folder_id],
        |r| r.get(0),
    )
    .optional()
    .map_err(|e| format!("SQLite folder lookup failed: {e}"))
}

struct NoteIndexRow {
    id: String,
    folder_id: Option<String>,
    rel_path: String,
    title: String,
    note_type: String,
    language: Option<String>,
    is_favorite: i64,
    is_daily: i64,
    daily_date: Option<String>,
    revision: i64,
    mtime_ms: i64,
    content_hash: String,
    created_at: String,
    updated_at: String,
}

fn map_note_index_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<NoteIndexRow> {
    Ok(NoteIndexRow {
        id: r.get(0)?,
        folder_id: r.get(1)?,
        rel_path: r.get(2)?,
        title: r.get(3)?,
        note_type: r.get(4)?,
        language: r.get(5)?,
        is_favorite: r.get(6)?,
        is_daily: r.get(7)?,
        daily_date: r.get(8)?,
        revision: r.get(9)?,
        mtime_ms: r.get(10)?,
        content_hash: r.get(11)?,
        created_at: r.get(12)?,
        updated_at: r.get(13)?,
    })
}

fn read_note_dto_from_row(
    ws: &ActiveLocalWorkspace,
    row: NoteIndexRow,
) -> Result<Option<LocalNoteDto>, String> {
    let abs = resolve_contained_path(&ws.root_path, &row.rel_path)?;
    if !abs.exists() {
        return Ok(None);
    }
    let bytes = fs::read(&abs)
        .map_err(|e| format!("Failed to read physical note '{}': {e}", row.rel_path))?;
    let live_hash = fnv1a_64_hex(&bytes);
    let content = String::from_utf8_lossy(&bytes).to_string();
    let live_mtime = fs::metadata(&abs)
        .and_then(|m| m.modified())
        .map(system_time_to_ms)
        .unwrap_or(row.mtime_ms);

    Ok(Some(LocalNoteDto {
        id: row.id,
        folder_id: row.folder_id,
        rel_path: row.rel_path,
        title: row.title,
        content,
        note_type: row.note_type,
        language: row.language,
        is_favorite: row.is_favorite != 0,
        is_daily: row.is_daily != 0,
        daily_date: row.daily_date,
        revision: row.revision,
        mtime_ms: live_mtime,
        content_hash: if live_hash != row.content_hash {
            live_hash
        } else {
            row.content_hash
        },
        created_at: row.created_at,
        updated_at: row.updated_at,
    }))
}

fn get_note_internal(
    ws: &ActiveLocalWorkspace,
    note_id: &str,
) -> Result<Option<LocalNoteDto>, String> {
    let row = ws
        .conn
        .query_row(
            "SELECT id, folder_id, rel_path, title, note_type, language, is_favorite, is_daily, daily_date, revision, mtime_ms, content_hash, created_at, updated_at FROM note_index WHERE id = ?1",
            params![note_id],
            map_note_index_row,
        )
        .optional()
        .map_err(|e| format!("SQLite get_note failed: {e}"))?;

    match row {
        Some(r) => read_note_dto_from_row(ws, r),
        None => Ok(None),
    }
}

fn list_notes_internal(ws: &ActiveLocalWorkspace) -> Result<Vec<LocalNoteDto>, String> {
    let mut stmt = ws
        .conn
        .prepare(
            "SELECT id, folder_id, rel_path, title, note_type, language, is_favorite, is_daily, daily_date, revision, mtime_ms, content_hash, created_at, updated_at FROM note_index ORDER BY updated_at DESC",
        )
        .map_err(|e| format!("SQLite prepare list_notes failed: {e}"))?;
    let rows = stmt
        .query_map([], map_note_index_row)
        .map_err(|e| format!("SQLite query list_notes failed: {e}"))?;

    let mut notes = Vec::new();
    for row in rows {
        let r = row.map_err(|e| format!("SQLite row error: {e}"))?;
        if let Some(dto) = read_note_dto_from_row(ws, r)? {
            notes.push(dto);
        }
    }
    Ok(notes)
}

fn find_unique_note_rel_path(
    root: &Path,
    folder_rel: Option<&str>,
    base_name: &str,
    ext: &str,
) -> Result<(String, String), String> {
    let sanitized = sanitize_fs_name(base_name, "Untitled");
    for suffix in 1..=500 {
        let display_title = if suffix == 1 {
            sanitized.clone()
        } else {
            format!("{sanitized} ({suffix})")
        };
        let file_name = format!("{display_title}{ext}");
        let rel = match folder_rel {
            Some(dir) if !dir.is_empty() => format!("{dir}/{file_name}"),
            _ => file_name,
        };
        let abs = resolve_contained_path(root, &rel)?;
        if !abs.exists() {
            return Ok((rel, display_title));
        }
    }
    Err("Too many files with the same name in target folder".to_string())
}

fn write_atomic_file(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| "Target file has no parent directory".to_string())?;
    fs::create_dir_all(parent).map_err(|e| format!("Failed to create parent directory: {e}"))?;

    let tmp_name = format!(".tmp_nexus_{}", Uuid::new_v4());
    let tmp_path = parent.join(tmp_name);
    fs::write(&tmp_path, bytes).map_err(|e| format!("Failed to write temporary note file: {e}"))?;

    if let Err(err) = fs::rename(&tmp_path, target) {
        let _ = fs::remove_file(&tmp_path);
        // Cross-device or locked rename fallback: direct write
        fs::write(target, bytes)
            .map_err(|e2| format!("Failed to write note file ({err}; fallback: {e2})"))?;
    }
    Ok(())
}

fn create_note_internal(
    ws: &ActiveLocalWorkspace,
    input: LocalCreateNoteInput,
) -> Result<LocalNoteDto, String> {
    let folder_rel = match input.folder_id.as_deref() {
        Some(fid) => get_folder_rel_by_id(&ws.conn, fid)?,
        None => None,
    };
    let effective_folder_id = if folder_rel.is_some() {
        input.folder_id.clone()
    } else {
        None
    };

    let note_type = input
        .note_type
        .clone()
        .unwrap_or_else(|| "markdown".to_string());
    let ext = extension_for_note(&note_type, input.language.as_deref());
    let title_seed = if input.title.trim().is_empty() {
        "Untitled".to_string()
    } else {
        input.title.trim().to_string()
    };
    let (rel_path, final_title) =
        find_unique_note_rel_path(&ws.root_path, folder_rel.as_deref(), &title_seed, ext)?;
    let abs = resolve_contained_path(&ws.root_path, &rel_path)?;
    let bytes = input.content.as_bytes();
    write_atomic_file(&abs, bytes)?;

    let hash = fnv1a_64_hex(bytes);
    let mtime_ms = fs::metadata(&abs)
        .and_then(|m| m.modified())
        .map(system_time_to_ms)
        .unwrap_or_else(|_| now_epoch_ms() as i64);
    let now = now_iso_utc();
    let id = Uuid::new_v4().to_string();
    let is_daily = input.is_daily.unwrap_or(false);

    ws.conn
        .execute(
            "INSERT INTO note_index (id, folder_id, rel_path, title, note_type, language, is_favorite, is_daily, daily_date, revision, mtime_ms, content_hash, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?8, 1, ?9, ?10, ?11, ?12)",
            params![
                id,
                effective_folder_id,
                rel_path,
                final_title,
                note_type,
                input.language,
                if is_daily { 1 } else { 0 },
                input.daily_date,
                mtime_ms,
                hash,
                now,
                now
            ],
        )
        .map_err(|e| format!("SQLite insert note failed: {e}"))?;

    get_note_internal(ws, &id)?.ok_or_else(|| "Created note vanished unexpectedly".to_string())
}

fn update_note_content_internal(
    ws: &ActiveLocalWorkspace,
    note_id: &str,
    content: &str,
    expected_hash: Option<&str>,
    force: bool,
) -> Result<LocalNoteUpdateResult, String> {
    let existing = get_note_internal(ws, note_id)?
        .ok_or_else(|| format!("Local note '{note_id}' not found"))?;
    let abs = resolve_contained_path(&ws.root_path, &existing.rel_path)?;
    let disk_bytes = fs::read(&abs).map_err(|e| {
        format!(
            "Failed to read note '{}' before update: {e}",
            existing.rel_path
        )
    })?;
    let disk_hash = fnv1a_64_hex(&disk_bytes);

    if !force {
        if let Some(expected) = expected_hash {
            if !expected.is_empty() && expected != disk_hash {
                let disk_content = String::from_utf8_lossy(&disk_bytes).to_string();
                let disk_mtime_ms = fs::metadata(&abs)
                    .and_then(|m| m.modified())
                    .map(system_time_to_ms)
                    .unwrap_or(existing.mtime_ms);
                return Ok(LocalNoteUpdateResult {
                    status: "conflict".to_string(),
                    note: existing,
                    disk_content: Some(disk_content),
                    disk_hash: Some(disk_hash),
                    disk_mtime_ms: Some(disk_mtime_ms),
                });
            }
        }
    }

    let new_bytes = content.as_bytes();
    write_atomic_file(&abs, new_bytes)?;
    let new_hash = fnv1a_64_hex(new_bytes);
    let new_mtime = fs::metadata(&abs)
        .and_then(|m| m.modified())
        .map(system_time_to_ms)
        .unwrap_or_else(|_| now_epoch_ms() as i64);
    let now = now_iso_utc();

    ws.conn
        .execute(
            "UPDATE note_index SET revision = revision + 1, mtime_ms = ?1, content_hash = ?2, updated_at = ?3 WHERE id = ?4",
            params![new_mtime, new_hash, now, note_id],
        )
        .map_err(|e| format!("SQLite update_note_content failed: {e}"))?;

    let updated = get_note_internal(ws, note_id)?
        .ok_or_else(|| "Updated note vanished unexpectedly".to_string())?;
    Ok(LocalNoteUpdateResult {
        status: "ok".to_string(),
        note: updated,
        disk_content: None,
        disk_hash: None,
        disk_mtime_ms: None,
    })
}

fn rename_note_internal(
    ws: &ActiveLocalWorkspace,
    note_id: &str,
    new_title: &str,
) -> Result<LocalNoteDto, String> {
    let existing = get_note_internal(ws, note_id)?
        .ok_or_else(|| format!("Local note '{note_id}' not found"))?;
    let folder_rel = match existing.folder_id.as_deref() {
        Some(fid) => get_folder_rel_by_id(&ws.conn, fid)?,
        None => None,
    };
    let ext = extension_for_note(&existing.note_type, existing.language.as_deref());
    let sanitized = sanitize_fs_name(new_title, "Untitled");
    let candidate_rel = match folder_rel.as_deref() {
        Some(dir) if !dir.is_empty() => format!("{dir}/{sanitized}{ext}"),
        _ => format!("{sanitized}{ext}"),
    };

    let (target_rel, final_title) = if candidate_rel == existing.rel_path {
        (candidate_rel, sanitized)
    } else {
        find_unique_note_rel_path(&ws.root_path, folder_rel.as_deref(), &sanitized, ext)?
    };

    let old_abs = resolve_contained_path(&ws.root_path, &existing.rel_path)?;
    let new_abs = resolve_contained_path(&ws.root_path, &target_rel)?;
    if old_abs != new_abs {
        fs::rename(&old_abs, &new_abs)
            .map_err(|e| format!("Failed to rename file on disk: {e}"))?;
    }

    let now = now_iso_utc();
    ws.conn
        .execute(
            "UPDATE note_index SET rel_path = ?1, title = ?2, revision = revision + 1, updated_at = ?3 WHERE id = ?4",
            params![target_rel, final_title, now, note_id],
        )
        .map_err(|e| format!("SQLite rename_note failed: {e}"))?;

    get_note_internal(ws, note_id)?.ok_or_else(|| "Renamed note vanished unexpectedly".to_string())
}

fn move_note_internal(
    ws: &ActiveLocalWorkspace,
    note_id: &str,
    target_folder_id: Option<&str>,
) -> Result<LocalNoteDto, String> {
    let existing = get_note_internal(ws, note_id)?
        .ok_or_else(|| format!("Local note '{note_id}' not found"))?;
    let target_folder_rel = match target_folder_id {
        Some(fid) => {
            let rel = get_folder_rel_by_id(&ws.conn, fid)?
                .ok_or_else(|| format!("Target folder '{fid}' not found"))?;
            Some(rel)
        }
        None => None,
    };

    let ext = extension_for_note(&existing.note_type, existing.language.as_deref());
    let current_parent = existing.rel_path.rsplit_once('/').map(|(p, _)| p);
    if current_parent == target_folder_rel.as_deref() {
        return Ok(existing);
    }

    let (target_rel, final_title) = find_unique_note_rel_path(
        &ws.root_path,
        target_folder_rel.as_deref(),
        &existing.title,
        ext,
    )?;

    let old_abs = resolve_contained_path(&ws.root_path, &existing.rel_path)?;
    let new_abs = resolve_contained_path(&ws.root_path, &target_rel)?;
    if let Some(parent) = new_abs.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to prepare target folder: {e}"))?;
    }
    fs::rename(&old_abs, &new_abs).map_err(|e| format!("Failed to move file on disk: {e}"))?;

    let now = now_iso_utc();
    ws.conn
        .execute(
            "UPDATE note_index SET folder_id = ?1, rel_path = ?2, title = ?3, revision = revision + 1, updated_at = ?4 WHERE id = ?5",
            params![target_folder_id, target_rel, final_title, now, note_id],
        )
        .map_err(|e| format!("SQLite move_note failed: {e}"))?;

    get_note_internal(ws, note_id)?.ok_or_else(|| "Moved note vanished unexpectedly".to_string())
}

fn update_note_meta_internal(
    ws: &ActiveLocalWorkspace,
    note_id: &str,
    is_favorite: Option<bool>,
    language: Option<String>,
) -> Result<LocalNoteDto, String> {
    let existing = get_note_internal(ws, note_id)?
        .ok_or_else(|| format!("Local note '{note_id}' not found"))?;
    let next_fav = is_favorite.unwrap_or(existing.is_favorite);
    let next_lang = language.or_else(|| existing.language.clone());
    let mut next_rel = existing.rel_path.clone();
    let mut next_title = existing.title.clone();

    if existing.note_type == "code" && next_lang != existing.language {
        let folder_rel = match existing.folder_id.as_deref() {
            Some(fid) => get_folder_rel_by_id(&ws.conn, fid)?,
            None => None,
        };
        let new_ext = extension_for_note("code", next_lang.as_deref());
        let (candidate_rel, candidate_title) = find_unique_note_rel_path(
            &ws.root_path,
            folder_rel.as_deref(),
            &existing.title,
            new_ext,
        )?;
        let old_abs = resolve_contained_path(&ws.root_path, &existing.rel_path)?;
        let new_abs = resolve_contained_path(&ws.root_path, &candidate_rel)?;
        if old_abs != new_abs {
            fs::rename(&old_abs, &new_abs)
                .map_err(|e| format!("Failed to update file extension: {e}"))?;
        }
        next_rel = candidate_rel;
        next_title = candidate_title;
    }

    let now = now_iso_utc();
    ws.conn
        .execute(
            "UPDATE note_index SET rel_path = ?1, title = ?2, is_favorite = ?3, language = ?4, revision = revision + 1, updated_at = ?5 WHERE id = ?6",
            params![next_rel, next_title, if next_fav { 1 } else { 0 }, next_lang, now, note_id],
        )
        .map_err(|e| format!("SQLite update_note_meta failed: {e}"))?;

    get_note_internal(ws, note_id)?.ok_or_else(|| "Updated note vanished unexpectedly".to_string())
}

fn delete_note_internal(ws: &ActiveLocalWorkspace, note_id: &str) -> Result<(), String> {
    if let Some(existing) = get_note_internal(ws, note_id)? {
        let abs = resolve_contained_path(&ws.root_path, &existing.rel_path)?;
        if abs.exists() {
            fs::remove_file(&abs)
                .map_err(|e| format!("Failed to delete physical note file: {e}"))?;
        }
    }

    let attachments = list_attachments_for_note_internal(ws, note_id)?;
    for att in attachments {
        let att_abs = resolve_attachment_contained_path(&ws.root_path, &att.rel_path)?;
        if att_abs.exists() {
            let _ = fs::remove_file(att_abs);
        }
    }
    ws.conn
        .execute(
            "DELETE FROM attachment_index WHERE note_id = ?1",
            params![note_id],
        )
        .map_err(|e| format!("SQLite delete note attachments failed: {e}"))?;
    ws.conn
        .execute("DELETE FROM note_index WHERE id = ?1", params![note_id])
        .map_err(|e| format!("SQLite delete note failed: {e}"))?;
    Ok(())
}

fn create_folder_internal(
    ws: &ActiveLocalWorkspace,
    name: &str,
    parent_id: Option<&str>,
) -> Result<LocalFolderDto, String> {
    let parent_rel = match parent_id {
        Some(pid) => Some(
            get_folder_rel_by_id(&ws.conn, pid)?
                .ok_or_else(|| format!("Parent folder '{pid}' not found"))?,
        ),
        None => None,
    };

    let clean_name = sanitize_fs_name(name, "New Folder");
    let rel_path = match parent_rel.as_deref() {
        Some(p) if !p.is_empty() => format!("{p}/{clean_name}"),
        _ => clean_name.clone(),
    };

    if let Some(existing_id) = get_folder_id_by_rel(&ws.conn, &rel_path)? {
        return get_folder_dto_by_id(ws, &existing_id)?
            .ok_or_else(|| "Folder lookup error".to_string());
    }

    let abs = resolve_contained_path(&ws.root_path, &rel_path)?;
    fs::create_dir_all(&abs)
        .map_err(|e| format!("Failed to create folder directory '{}': {e}", rel_path))?;

    let id = Uuid::new_v4().to_string();
    let now = now_iso_utc();
    ws.conn
        .execute(
            "INSERT INTO folder_index (id, rel_path, skill_id, created_at, updated_at) VALUES (?1, ?2, NULL, ?3, ?4)",
            params![id, rel_path, now, now],
        )
        .map_err(|e| format!("SQLite create_folder failed: {e}"))?;

    get_folder_dto_by_id(ws, &id)?.ok_or_else(|| "Created folder missing".to_string())
}

fn get_folder_id_by_rel(conn: &Connection, rel_path: &str) -> Result<Option<String>, String> {
    conn.query_row(
        "SELECT id FROM folder_index WHERE rel_path = ?1",
        params![rel_path],
        |r| r.get(0),
    )
    .optional()
    .map_err(|e| format!("SQLite folder rel lookup failed: {e}"))
}

fn get_folder_dto_by_id(
    ws: &ActiveLocalWorkspace,
    folder_id: &str,
) -> Result<Option<LocalFolderDto>, String> {
    let all = list_folders_internal(ws)?;
    Ok(all.into_iter().find(|f| f.id == folder_id))
}

fn rename_folder_internal(
    ws: &mut ActiveLocalWorkspace,
    folder_id: &str,
    new_name: &str,
) -> Result<LocalFolderDto, String> {
    let old_rel = get_folder_rel_by_id(&ws.conn, folder_id)?
        .ok_or_else(|| format!("Folder '{folder_id}' not found"))?;
    let clean_name = sanitize_fs_name(new_name, "Folder");
    let new_rel = match old_rel.rsplit_once('/') {
        Some((parent_rel, _)) => format!("{parent_rel}/{clean_name}"),
        None => clean_name,
    };

    if new_rel == old_rel {
        return get_folder_dto_by_id(ws, folder_id)?.ok_or_else(|| "Folder missing".to_string());
    }
    if get_folder_id_by_rel(&ws.conn, &new_rel)?.is_some() {
        return Err(format!("A folder named '{new_rel}' already exists"));
    }

    let old_abs = resolve_contained_path(&ws.root_path, &old_rel)?;
    let new_abs = resolve_contained_path(&ws.root_path, &new_rel)?;
    if new_abs.exists() {
        return Err(format!(
            "Target directory '{new_rel}' already exists on disk"
        ));
    }
    if old_abs.exists() {
        fs::rename(&old_abs, &new_abs)
            .map_err(|e| format!("Failed to rename folder on disk: {e}"))?;
    }

    let now = now_iso_utc();
    let old_prefix = format!("{old_rel}/");
    let new_prefix = format!("{new_rel}/");
    let tx = ws
        .conn
        .transaction()
        .map_err(|e| format!("SQLite transaction error: {e}"))?;

    tx.execute(
        "UPDATE folder_index SET rel_path = ?1, updated_at = ?2 WHERE id = ?3",
        params![new_rel, now, folder_id],
    )
    .map_err(|e| format!("SQLite update folder failed: {e}"))?;

    // Update descendant folders and notes using exact binary prefix matching (AUD-004)
    let mut sub_folders = Vec::new();
    {
        let mut stmt = tx
            .prepare("SELECT id, rel_path FROM folder_index WHERE substr(rel_path, 1, length(?1)) = ?1")
            .map_err(|e| format!("SQLite prepare failed: {e}"))?;
        let rows = stmt
            .query_map(params![old_prefix], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
            .map_err(|e| format!("SQLite query failed: {e}"))?;
        for r in rows {
            sub_folders.push(r.map_err(|e| format!("SQLite row error: {e}"))?);
        }
    }
    for (id, rel) in sub_folders {
        if let Some(suffix) = rel.strip_prefix(&old_prefix) {
            let updated_rel = format!("{new_prefix}{suffix}");
            tx.execute(
                "UPDATE folder_index SET rel_path = ?1, updated_at = ?2 WHERE id = ?3",
                params![updated_rel, now, id],
            )
            .map_err(|e| format!("SQLite update child folder failed: {e}"))?;
        }
    }

    let mut sub_notes = Vec::new();
    {
        let mut stmt = tx
            .prepare("SELECT id, rel_path FROM note_index WHERE substr(rel_path, 1, length(?1)) = ?1")
            .map_err(|e| format!("SQLite prepare failed: {e}"))?;
        let rows = stmt
            .query_map(params![old_prefix], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
            .map_err(|e| format!("SQLite query failed: {e}"))?;
        for r in rows {
            sub_notes.push(r.map_err(|e| format!("SQLite row error: {e}"))?);
        }
    }
    for (id, rel) in sub_notes {
        if let Some(suffix) = rel.strip_prefix(&old_prefix) {
            let updated_rel = format!("{new_prefix}{suffix}");
            tx.execute(
                "UPDATE note_index SET rel_path = ?1, updated_at = ?2 WHERE id = ?3",
                params![updated_rel, now, id],
            )
            .map_err(|e| format!("SQLite update child note failed: {e}"))?;
        }
    }

    tx.commit()
        .map_err(|e| format!("SQLite commit rename_folder failed: {e}"))?;

    get_folder_dto_by_id(ws, folder_id)?.ok_or_else(|| "Renamed folder missing".to_string())
}

fn delete_folder_internal(
    ws: &mut ActiveLocalWorkspace,
    folder_id: &str,
    mode: &str,
) -> Result<(), String> {
    let target_rel = get_folder_rel_by_id(&ws.conn, folder_id)?
        .ok_or_else(|| format!("Folder '{folder_id}' not found"))?;
    let prefix = format!("{target_rel}/");

    let mut affected_folder_ids = vec![folder_id.to_string()];
    {
        let mut stmt = ws
            .conn
            .prepare("SELECT id FROM folder_index WHERE substr(rel_path, 1, length(?1)) = ?1")
            .map_err(|e| format!("SQLite prepare failed: {e}"))?;
        let rows = stmt
            .query_map(params![prefix], |r| r.get::<_, String>(0))
            .map_err(|e| format!("SQLite query failed: {e}"))?;
        for r in rows {
            affected_folder_ids.push(r.map_err(|e| format!("SQLite row error: {e}"))?);
        }
    }

    let mut affected_notes = Vec::new();
    {
        let mut stmt = ws
            .conn
            .prepare(
                "SELECT id, rel_path, title, note_type, language FROM note_index WHERE folder_id = ?1 OR substr(rel_path, 1, length(?2)) = ?2",
            )
            .map_err(|e| format!("SQLite prepare failed: {e}"))?;
        let rows = stmt
            .query_map(params![folder_id, prefix], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, Option<String>>(4)?,
                ))
            })
            .map_err(|e| format!("SQLite query failed: {e}"))?;
        for r in rows {
            affected_notes.push(r.map_err(|e| format!("SQLite row error: {e}"))?);
        }
    }

    if mode == "move_to_root" {
        for (nid, rel, title, note_type, lang) in &affected_notes {
            let ext = extension_for_note(note_type, lang.as_deref());
            let (new_rel, new_title) = find_unique_note_rel_path(&ws.root_path, None, title, ext)?;
            let old_abs = resolve_contained_path(&ws.root_path, rel)?;
            let new_abs = resolve_contained_path(&ws.root_path, &new_rel)?;
            if old_abs.exists() {
                fs::rename(&old_abs, &new_abs)
                    .map_err(|e| format!("Failed to move note to root: {e}"))?;
            }
            let now = now_iso_utc();
            ws.conn
                .execute(
                    "UPDATE note_index SET folder_id = NULL, rel_path = ?1, title = ?2, updated_at = ?3 WHERE id = ?4",
                    params![new_rel, new_title, now, nid],
                )
                .map_err(|e| format!("SQLite update moved note failed: {e}"))?;
        }
    } else {
        for (nid, _, _, _, _) in &affected_notes {
            delete_note_internal(ws, nid)?;
        }
    }

    let target_abs = resolve_contained_path(&ws.root_path, &target_rel)?;
    if target_abs.exists() {
        fs::remove_dir_all(&target_abs)
            .map_err(|e| format!("Failed to delete folder directory: {e}"))?;
    }

    let tx = ws
        .conn
        .transaction()
        .map_err(|e| format!("SQLite transaction start failed: {e}"))?;
    for fid in affected_folder_ids {
        tx.execute("DELETE FROM folder_index WHERE id = ?1", params![fid])
            .map_err(|e| format!("SQLite delete folder failed: {e}"))?;
    }
    tx.commit()
        .map_err(|e| format!("SQLite commit delete_folder failed: {e}"))?;

    Ok(())
}

fn save_attachment_internal(
    ws: &ActiveLocalWorkspace,
    note_id: &str,
    file_name: &str,
    mime_type: &str,
    base64_data: &str,
) -> Result<LocalAttachmentMetaDto, String> {
    let bytes = BASE64_STANDARD
        .decode(base64_data.as_bytes())
        .map_err(|e| format!("Invalid base64 attachment payload: {e}"))?;
    let id = Uuid::new_v4().to_string();
    let safe_name = sanitize_fs_name(file_name, "attachment");
    let rel_path = format!(".nexus/attachments/{id}_{safe_name}");
    let abs = resolve_attachment_contained_path(&ws.root_path, &rel_path)?;
    write_atomic_file(&abs, &bytes)?;

    let size = bytes.len() as i64;
    let now = now_iso_utc();
    ws.conn
        .execute(
            "INSERT INTO attachment_index (id, note_id, file_name, mime_type, size, rel_path, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![id, note_id, safe_name, mime_type, size, rel_path, now],
        )
        .map_err(|e| format!("SQLite save_attachment failed: {e}"))?;

    Ok(LocalAttachmentMetaDto {
        id,
        note_id: note_id.to_string(),
        file_name: safe_name,
        mime_type: mime_type.to_string(),
        size,
        rel_path,
        created_at: now,
    })
}

fn get_attachment_internal(
    ws: &ActiveLocalWorkspace,
    attachment_id: &str,
) -> Result<Option<LocalAttachmentDataDto>, String> {
    let row = ws
        .conn
        .query_row(
            "SELECT id, note_id, file_name, mime_type, size, rel_path, created_at FROM attachment_index WHERE id = ?1",
            params![attachment_id],
            |r| {
                Ok(LocalAttachmentMetaDto {
                    id: r.get(0)?,
                    note_id: r.get(1)?,
                    file_name: r.get(2)?,
                    mime_type: r.get(3)?,
                    size: r.get(4)?,
                    rel_path: r.get(5)?,
                    created_at: r.get(6)?,
                })
            },
        )
        .optional()
        .map_err(|e| format!("SQLite get_attachment failed: {e}"))?;

    let meta = match row {
        Some(m) => m,
        None => return Ok(None),
    };
    let abs = resolve_attachment_contained_path(&ws.root_path, &meta.rel_path)?;
    if !abs.exists() {
        return Ok(None);
    }
    let bytes = fs::read(&abs).map_err(|e| format!("Failed to read attachment file: {e}"))?;
    Ok(Some(LocalAttachmentDataDto {
        meta,
        base64_data: BASE64_STANDARD.encode(bytes),
    }))
}

fn list_attachments_for_note_internal(
    ws: &ActiveLocalWorkspace,
    note_id: &str,
) -> Result<Vec<LocalAttachmentMetaDto>, String> {
    let mut stmt = ws
        .conn
        .prepare(
            "SELECT id, note_id, file_name, mime_type, size, rel_path, created_at FROM attachment_index WHERE note_id = ?1 ORDER BY created_at ASC",
        )
        .map_err(|e| format!("SQLite prepare list_attachments failed: {e}"))?;
    let rows = stmt
        .query_map(params![note_id], |r| {
            Ok(LocalAttachmentMetaDto {
                id: r.get(0)?,
                note_id: r.get(1)?,
                file_name: r.get(2)?,
                mime_type: r.get(3)?,
                size: r.get(4)?,
                rel_path: r.get(5)?,
                created_at: r.get(6)?,
            })
        })
        .map_err(|e| format!("SQLite query list_attachments failed: {e}"))?;

    let mut items = Vec::new();
    for r in rows {
        items.push(r.map_err(|e| format!("SQLite row error: {e}"))?);
    }
    Ok(items)
}

fn validate_entity_table(table: &str) -> Result<&'static str, String> {
    ENTITY_TABLES
        .iter()
        .copied()
        .find(|allowed| *allowed == table)
        .ok_or_else(|| format!("Unsupported local workspace entity table: {table}"))
}

fn list_entities_internal(ws: &ActiveLocalWorkspace, table: &str) -> Result<Vec<String>, String> {
    let valid_table = validate_entity_table(table)?;
    let sql = format!(
        "SELECT payload_json FROM {valid_table} WHERE deleted_at IS NULL ORDER BY updated_at DESC"
    );
    let mut stmt = ws
        .conn
        .prepare(&sql)
        .map_err(|e| format!("SQLite prepare list_entities({valid_table}) failed: {e}"))?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| format!("SQLite query list_entities({valid_table}) failed: {e}"))?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| format!("SQLite row error: {e}"))?);
    }
    Ok(out)
}

fn upsert_entity_internal(
    ws: &ActiveLocalWorkspace,
    table: &str,
    id: &str,
    parent_id: Option<&str>,
    updated_at: &str,
    payload_json: &str,
) -> Result<(), String> {
    let valid_table = validate_entity_table(table)?;
    let sql = format!(
        "INSERT INTO {valid_table} (id, parent_id, updated_at, deleted_at, payload_json)
         VALUES (?1, ?2, ?3, NULL, ?4)
         ON CONFLICT(id) DO UPDATE SET
           parent_id = excluded.parent_id,
           updated_at = excluded.updated_at,
           deleted_at = NULL,
           payload_json = excluded.payload_json"
    );
    ws.conn
        .execute(&sql, params![id, parent_id, updated_at, payload_json])
        .map_err(|e| format!("SQLite upsert_entity({valid_table}) failed: {e}"))?;
    Ok(())
}

fn delete_entity_internal(ws: &ActiveLocalWorkspace, table: &str, id: &str) -> Result<(), String> {
    let valid_table = validate_entity_table(table)?;
    let sql = format!("DELETE FROM {valid_table} WHERE id = ?1");
    ws.conn
        .execute(&sql, params![id])
        .map_err(|e| format!("SQLite delete_entity({valid_table}) failed: {e}"))?;
    Ok(())
}

// =========================================================================
// Tauri Commands
// =========================================================================

#[tauri::command]
pub fn local_workspace_create(
    root_path: String,
    name: Option<String>,
    manager: State<'_, LocalWorkspaceManager>,
    watcher: State<'_, WorkspaceWatcherManager>,
) -> Result<LocalWorkspaceInfo, String> {
    let _ = watcher.stop_watch();
    manager.create_workspace(&root_path, name.as_deref())
}

#[tauri::command]
pub fn local_workspace_open(
    root_path: String,
    manager: State<'_, LocalWorkspaceManager>,
    watcher: State<'_, WorkspaceWatcherManager>,
) -> Result<LocalWorkspaceInfo, String> {
    let _ = watcher.stop_watch();
    manager.open_workspace(&root_path)
}

#[tauri::command]
pub fn local_workspace_close(
    manager: State<'_, LocalWorkspaceManager>,
    watcher: State<'_, WorkspaceWatcherManager>,
) -> Result<(), String> {
    let _ = watcher.stop_watch();
    manager.close_workspace()
}

#[tauri::command]
pub fn local_workspace_reconcile(
    manager: State<'_, LocalWorkspaceManager>,
) -> Result<ReconcileSummary, String> {
    manager.reconcile()
}

#[tauri::command]
pub fn local_workspace_list_folders(
    manager: State<'_, LocalWorkspaceManager>,
) -> Result<Vec<LocalFolderDto>, String> {
    manager.with_active(list_folders_internal)
}

#[tauri::command]
pub fn local_workspace_create_folder(
    name: String,
    parent_id: Option<String>,
    manager: State<'_, LocalWorkspaceManager>,
) -> Result<LocalFolderDto, String> {
    manager.with_active(|ws| create_folder_internal(ws, &name, parent_id.as_deref()))
}

#[tauri::command]
pub fn local_workspace_rename_folder(
    folder_id: String,
    new_name: String,
    manager: State<'_, LocalWorkspaceManager>,
) -> Result<LocalFolderDto, String> {
    manager.with_active_mut(|ws| rename_folder_internal(ws, &folder_id, &new_name))
}

#[tauri::command]
pub fn local_workspace_delete_folder(
    folder_id: String,
    mode: String,
    manager: State<'_, LocalWorkspaceManager>,
) -> Result<(), String> {
    manager.with_active_mut(|ws| delete_folder_internal(ws, &folder_id, &mode))
}

#[tauri::command]
pub fn local_workspace_set_folder_skill(
    folder_id: String,
    skill_id: Option<String>,
    manager: State<'_, LocalWorkspaceManager>,
) -> Result<LocalFolderDto, String> {
    manager.with_active(|ws| {
        let now = now_iso_utc();
        ws.conn
            .execute(
                "UPDATE folder_index SET skill_id = ?1, updated_at = ?2 WHERE id = ?3",
                params![skill_id, now, folder_id],
            )
            .map_err(|e| format!("SQLite set_folder_skill failed: {e}"))?;
        get_folder_dto_by_id(ws, &folder_id)?
            .ok_or_else(|| format!("Folder '{folder_id}' not found"))
    })
}

#[tauri::command]
pub fn local_workspace_list_notes(
    manager: State<'_, LocalWorkspaceManager>,
) -> Result<Vec<LocalNoteDto>, String> {
    manager.with_active(list_notes_internal)
}

#[tauri::command]
pub fn local_workspace_get_note(
    note_id: String,
    manager: State<'_, LocalWorkspaceManager>,
) -> Result<Option<LocalNoteDto>, String> {
    manager.with_active(|ws| get_note_internal(ws, &note_id))
}

#[tauri::command]
pub fn local_workspace_create_note(
    input: LocalCreateNoteInput,
    manager: State<'_, LocalWorkspaceManager>,
) -> Result<LocalNoteDto, String> {
    manager.with_active(|ws| create_note_internal(ws, input))
}

#[tauri::command]
pub fn local_workspace_update_note_content(
    note_id: String,
    content: String,
    expected_hash: Option<String>,
    force: Option<bool>,
    manager: State<'_, LocalWorkspaceManager>,
) -> Result<LocalNoteUpdateResult, String> {
    manager.with_active(|ws| {
        update_note_content_internal(
            ws,
            &note_id,
            &content,
            expected_hash.as_deref(),
            force.unwrap_or(false),
        )
    })
}

#[tauri::command]
pub fn local_workspace_rename_note(
    note_id: String,
    new_title: String,
    manager: State<'_, LocalWorkspaceManager>,
) -> Result<LocalNoteDto, String> {
    manager.with_active(|ws| rename_note_internal(ws, &note_id, &new_title))
}

#[tauri::command]
pub fn local_workspace_move_note(
    note_id: String,
    target_folder_id: Option<String>,
    manager: State<'_, LocalWorkspaceManager>,
) -> Result<LocalNoteDto, String> {
    manager.with_active(|ws| move_note_internal(ws, &note_id, target_folder_id.as_deref()))
}

#[tauri::command]
pub fn local_workspace_update_note_meta(
    note_id: String,
    is_favorite: Option<bool>,
    language: Option<String>,
    manager: State<'_, LocalWorkspaceManager>,
) -> Result<LocalNoteDto, String> {
    manager.with_active(|ws| update_note_meta_internal(ws, &note_id, is_favorite, language))
}

#[tauri::command]
pub fn local_workspace_delete_note(
    note_id: String,
    manager: State<'_, LocalWorkspaceManager>,
) -> Result<(), String> {
    manager.with_active(|ws| delete_note_internal(ws, &note_id))
}

#[tauri::command]
pub fn local_workspace_save_attachment(
    note_id: String,
    file_name: String,
    mime_type: String,
    base64_data: String,
    manager: State<'_, LocalWorkspaceManager>,
) -> Result<LocalAttachmentMetaDto, String> {
    manager.with_active(|ws| {
        save_attachment_internal(ws, &note_id, &file_name, &mime_type, &base64_data)
    })
}

#[tauri::command]
pub fn local_workspace_get_attachment(
    attachment_id: String,
    manager: State<'_, LocalWorkspaceManager>,
) -> Result<Option<LocalAttachmentDataDto>, String> {
    manager.with_active(|ws| get_attachment_internal(ws, &attachment_id))
}

#[tauri::command]
pub fn local_workspace_list_attachments_for_note(
    note_id: String,
    manager: State<'_, LocalWorkspaceManager>,
) -> Result<Vec<LocalAttachmentMetaDto>, String> {
    manager.with_active(|ws| list_attachments_for_note_internal(ws, &note_id))
}

#[tauri::command]
pub fn local_workspace_delete_attachment(
    attachment_id: String,
    manager: State<'_, LocalWorkspaceManager>,
) -> Result<(), String> {
    manager.with_active(|ws| {
        let rel_path: Option<String> = ws
            .conn
            .query_row(
                "SELECT rel_path FROM attachment_index WHERE id = ?1",
                params![attachment_id],
                |r| r.get(0),
            )
            .ok();
        if let Some(rel) = rel_path {
            let abs = resolve_attachment_contained_path(&ws.root_path, &rel)?;
            if abs.exists() {
                let _ = fs::remove_file(abs);
            }
        }
        ws.conn
            .execute(
                "DELETE FROM attachment_index WHERE id = ?1",
                params![attachment_id],
            )
            .map_err(|e| format!("SQLite delete_attachment failed: {e}"))?;
        Ok(())
    })
}

#[tauri::command]
pub fn local_workspace_list_entities(
    table: String,
    manager: State<'_, LocalWorkspaceManager>,
) -> Result<Vec<String>, String> {
    manager.with_active(|ws| list_entities_internal(ws, &table))
}

#[tauri::command]
pub fn local_workspace_upsert_entity(
    table: String,
    id: String,
    parent_id: Option<String>,
    updated_at: String,
    payload_json: String,
    manager: State<'_, LocalWorkspaceManager>,
) -> Result<(), String> {
    manager.with_active(|ws| {
        upsert_entity_internal(
            ws,
            &table,
            &id,
            parent_id.as_deref(),
            &updated_at,
            &payload_json,
        )
    })
}

#[tauri::command]
pub fn local_workspace_delete_entity(
    table: String,
    id: String,
    manager: State<'_, LocalWorkspaceManager>,
) -> Result<(), String> {
    manager.with_active(|ws| delete_entity_internal(ws, &table, &id))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_workspace_dir(label: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("nexus_local_ws_test_{label}_{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn creates_opens_and_reconciles_external_files() {
        let root = temp_workspace_dir("reconcile");
        let manager = LocalWorkspaceManager::default();

        let info = manager
            .create_workspace(&root.to_string_lossy(), Some("My Research"))
            .unwrap();
        assert_eq!(info.name, "My Research");
        assert!(root.join(".nexus/workspace.json").exists());
        assert!(root.join(".nexus/workspace.db").exists());

        // Create external folder and markdown note directly on disk
        fs::create_dir_all(root.join("Papers")).unwrap();
        fs::write(root.join("Papers/Draft.md"), "# Draft\nHello disk").unwrap();
        fs::write(root.join("solver.py"), "print('ok')\n").unwrap();

        let summary = manager.reconcile().unwrap();
        assert_eq!(summary.added_folders, 1);
        assert_eq!(summary.added_notes, 2);

        let notes = manager.with_active(list_notes_internal).unwrap();
        assert_eq!(notes.len(), 2);
        let py_note = notes.iter().find(|n| n.title == "solver").unwrap();
        assert_eq!(py_note.note_type, "code");
        assert_eq!(py_note.language.as_deref(), Some("python"));

        manager.close_workspace().unwrap();
        let reopened = manager.open_workspace(&root.to_string_lossy()).unwrap();
        assert_eq!(reopened.id, info.id);
        assert_eq!(reopened.note_count, 2);
        assert_eq!(reopened.folder_count, 1);

        manager.close_workspace().unwrap();
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_path_traversal_and_internal_nexus_escapes() {
        let root = temp_workspace_dir("traversal");
        let canonical = fs::canonicalize(&root).unwrap();

        assert!(resolve_contained_path(&canonical, "../secret.md").is_err());
        assert!(resolve_contained_path(&canonical, ".nexus/workspace.db").is_err());
        assert!(resolve_contained_path(&canonical, ".git/config").is_err());
        assert!(resolve_contained_path(&canonical, "sub/../../../escape.txt").is_err());
        assert!(resolve_contained_path(&canonical, "Folder/Note.md").is_ok());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn detects_external_modification_conflict_and_preserves_disk() {
        let root = temp_workspace_dir("conflict");
        let manager = LocalWorkspaceManager::default();
        manager
            .create_workspace(&root.to_string_lossy(), Some("ConflictTest"))
            .unwrap();

        let created = manager
            .with_active(|ws| {
                create_note_internal(
                    ws,
                    LocalCreateNoteInput {
                        folder_id: None,
                        title: "Design Doc".to_string(),
                        content: "v1".to_string(),
                        note_type: Some("markdown".to_string()),
                        language: None,
                        is_daily: None,
                        daily_date: None,
                    },
                )
            })
            .unwrap();

        // Simulate external editor modifying the physical file on disk
        let abs = root.join(&created.rel_path);
        fs::write(&abs, "external disk edit").unwrap();

        // Attempting to save with stale expected_hash returns conflict without overwriting disk
        let conflict_res = manager
            .with_active(|ws| {
                update_note_content_internal(
                    ws,
                    &created.id,
                    "stale app edit",
                    Some(&created.content_hash),
                    false,
                )
            })
            .unwrap();
        assert_eq!(conflict_res.status, "conflict");
        assert_eq!(
            conflict_res.disk_content.as_deref(),
            Some("external disk edit")
        );
        assert_eq!(fs::read_to_string(&abs).unwrap(), "external disk edit");

        // Force overwrite succeeds
        let forced = manager
            .with_active(|ws| {
                update_note_content_internal(ws, &created.id, "forced app edit", None, true)
            })
            .unwrap();
        assert_eq!(forced.status, "ok");
        assert_eq!(fs::read_to_string(&abs).unwrap(), "forced app edit");

        manager.close_workspace().unwrap();
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn crud_notes_folders_attachments_and_structured_entities() {
        let root = temp_workspace_dir("crud");
        let manager = LocalWorkspaceManager::default();
        manager
            .create_workspace(&root.to_string_lossy(), Some("FullCrud"))
            .unwrap();

        let folder = manager
            .with_active(|ws| create_folder_internal(ws, "Projects", None))
            .unwrap();
        let note = manager
            .with_active(|ws| {
                create_note_internal(
                    ws,
                    LocalCreateNoteInput {
                        folder_id: Some(folder.id.clone()),
                        title: "Plan".to_string(),
                        content: "step 1".to_string(),
                        note_type: Some("markdown".to_string()),
                        language: None,
                        is_daily: None,
                        daily_date: None,
                    },
                )
            })
            .unwrap();
        assert!(root.join("Projects/Plan.md").exists());

        let renamed_folder = manager
            .with_active_mut(|ws| rename_folder_internal(ws, &folder.id, "Work"))
            .unwrap();
        assert_eq!(renamed_folder.rel_path, "Work");
        assert!(root.join("Work/Plan.md").exists());

        let moved_note = manager
            .with_active(|ws| move_note_internal(ws, &note.id, None))
            .unwrap();
        assert_eq!(moved_note.rel_path, "Plan.md");
        assert!(root.join("Plan.md").exists());

        // Attachment round-trip
        let att_b64 = BASE64_STANDARD.encode(b"hello-attachment");
        let att = manager
            .with_active(|ws| {
                save_attachment_internal(ws, &note.id, "diagram.png", "image/png", &att_b64)
            })
            .unwrap();
        let loaded_att = manager
            .with_active(|ws| get_attachment_internal(ws, &att.id))
            .unwrap()
            .unwrap();
        assert_eq!(
            BASE64_STANDARD.decode(&loaded_att.base64_data).unwrap(),
            b"hello-attachment"
        );

        // Structured entity CRUD & allowlist check
        manager
            .with_active(|ws| {
                upsert_entity_internal(
                    ws,
                    "tasks",
                    "t-1",
                    None,
                    "2026-12-20T00:00:00.000Z",
                    r#"{"id":"t-1","title":"Offline task"}"#,
                )
            })
            .unwrap();
        let tasks = manager
            .with_active(|ws| list_entities_internal(ws, "tasks"))
            .unwrap();
        assert_eq!(tasks.len(), 1);
        assert!(manager
            .with_active(|ws| list_entities_internal(ws, "users; DROP TABLE tasks;"))
            .is_err());

        manager
            .with_active(|ws| delete_entity_internal(ws, "tasks", "t-1"))
            .unwrap();
        assert!(manager
            .with_active(|ws| list_entities_internal(ws, "tasks"))
            .unwrap()
            .is_empty());

        manager.close_workspace().unwrap();
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn folder_rename_and_delete_ignore_sql_like_wildcards_and_utf8() {
        let root = temp_workspace_dir("like_wildcard_utf8");
        let manager = LocalWorkspaceManager::default();
        manager
            .create_workspace(&root.to_string_lossy(), Some("WildcardTest"))
            .unwrap();

        let make_folder_with_note = |name: &str, note_title: &str| {
            let folder = manager
                .with_active(|ws| create_folder_internal(ws, name, None))
                .unwrap();
            let note = manager
                .with_active(|ws| {
                    create_note_internal(
                        ws,
                        LocalCreateNoteInput {
                            folder_id: Some(folder.id.clone()),
                            title: note_title.to_string(),
                            content: format!("content in {name}"),
                            note_type: Some("markdown".to_string()),
                            language: None,
                            is_daily: None,
                            daily_date: None,
                        },
                    )
                })
                .unwrap();
            (folder, note)
        };

        let (f_a_underscore_1, n_a_underscore_1) = make_folder_with_note("A_1", "Target");
        let (f_a21, n_a21) = make_folder_with_note("A21", "Sibling");
        let (f_pct, _n_pct) = make_folder_with_note("100%", "PctNote");
        let (f_1000, n_1000) = make_folder_with_note("1000", "ThousandNote");
        let (f_utf8, n_utf8) = make_folder_with_note("100é", "Utf8Note");

        // Deleting A_1 must NOT match A21 via '_' wildcard
        manager
            .with_active_mut(|ws| delete_folder_internal(ws, &f_a_underscore_1.id, "delete_all"))
            .unwrap();
        assert!(!root.join(&n_a_underscore_1.rel_path).exists());
        assert!(root.join(&n_a21.rel_path).exists());
        assert!(manager
            .with_active(|ws| get_folder_dto_by_id(ws, &f_a21.id))
            .unwrap()
            .is_some());

        // Renaming 100% must NOT match 1000 or 100é via '%' wildcard or panic on UTF-8 boundary
        let renamed = manager
            .with_active_mut(|ws| rename_folder_internal(ws, &f_pct.id, "PercentRenamed"))
            .unwrap();
        assert_eq!(renamed.rel_path, "PercentRenamed");
        assert!(root.join(&n_1000.rel_path).exists());
        assert!(root.join(&n_utf8.rel_path).exists());
        assert_eq!(
            manager
                .with_active(|ws| get_folder_dto_by_id(ws, &f_1000.id))
                .unwrap()
                .unwrap()
                .rel_path,
            "1000"
        );
        assert_eq!(
            manager
                .with_active(|ws| get_folder_dto_by_id(ws, &f_utf8.id))
                .unwrap()
                .unwrap()
                .rel_path,
            "100é"
        );

        manager.close_workspace().unwrap();
        let _ = fs::remove_dir_all(&root);
    }
}
