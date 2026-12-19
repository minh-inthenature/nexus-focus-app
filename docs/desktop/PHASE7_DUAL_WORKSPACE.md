# Phase 7 — Dual Workspace Architecture (Cloud & Local)

## Overview

Nexus Desktop supports two completely independent workspace modes inside a single shared React + Vite + TypeScript frontend:

1. **Cloud Workspace (Default on Web & Android; selectable on Desktop)**
   - Preserves the existing Dexie (`nexus_db` v9 IndexedDB) + Supabase PostgreSQL + transactional outbox (`syncEngine`) + Google Drive + Google Calendar + Gemini AI + MCP server architecture unchanged.
2. **Local Workspace (Desktop-exclusive)**
   - Opens or creates a directory on the user's filesystem where physical files (`.md`, `.txt`, `.c`, `.cpp`, `.py`, `.ts`, `.js`, `.sql`, `.excalidraw`) are the **authoritative source** for notes and folders.
   - Stores workspace metadata, physical-file mappings, attachments, and structured productivity entities (tasks, calendar events, habits, habit logs, focus sessions, skills, skill topics) inside `<root>/.nexus/workspace.db` (SQLite in WAL mode via `rusqlite` `bundled`).
   - Operates 100% offline with zero Supabase account requirement and **zero writes to Dexie `nexus_db` or sync outbox queues**.

```mermaid
flowchart TD
    UI["Shared React UI & Zustand Stores"]
    REPOS["Workspace-Aware Storage Repositories"]
    WS["useWorkspaceStore (mode: 'cloud' | 'local')"]

    UI --> REPOS
    WS --> REPOS

    REPOS -- "mode === 'cloud' (Web / Android / Desktop)" --> DEXIE["Dexie nexus_db (IndexedDB)"]
    DEXIE <--> SYNC["NexusSyncEngine <-> Supabase / Drive / Calendar"]

    REPOS -- "mode === 'local' (Desktop only)" --> IPC["Tauri IPC: local_workspace_*"]
    IPC --> FILES["Physical Files (.md, .txt, .py, .cpp, .excalidraw...)"]
    IPC --> SQLITE["<root>/.nexus/workspace.db (SQLite WAL)"]
    WATCH["notify Filesystem Watcher"] -- "local-workspace-fs-event" --> UI
```

---

## On-Disk Local Workspace Layout

Given a user-selected directory `<root>`:

```text
<root>/
├── .nexus/
│   ├── workspace.json          # Workspace UUID, display name, schemaVersion, createdAt
│   ├── workspace.db            # SQLite (WAL mode) index + structured tables
│   └── attachments/
│       └── <id>_<filename>     # Binary attachments linked to local notes
├── Notes/                      # Physical subdirectories map 1:1 to Nexus folders
│   ├── Architecture.md         # Markdown note (type: 'markdown')
│   ├── Quick Scratch.txt       # Plain text note (type: 'text')
│   ├── solver.py               # Code note (type: 'code', language: 'python')
│   └── System Diagram.excalidraw # Canvas note (type: 'canvas')
└── Journal.md
```

### Supported Physical Extensions

| Note Type | Extension(s) |
| :--- | :--- |
| `markdown` | `.md`, `.markdown` |
| `text` | `.txt` |
| `canvas` | `.excalidraw`, `.canvas.json` |
| `code` | `.c`, `.cpp`, `.cc`, `.cxx`, `.h`, `.hpp`, `.py`, `.ts`, `.tsx`, `.js`, `.jsx`, `.sql` |

Hidden directories and tool directories (`.nexus`, `.git`, `node_modules`, `.DS_Store`, dot-prefixed entries) are ignored during folder/note scanning and filesystem watching.

---

## SQLite Schema (`<root>/.nexus/workspace.db`, v1)

Opened with `PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;`:

1. `folder_index`:
   - `(id TEXT PRIMARY KEY, rel_path TEXT NOT NULL UNIQUE, skill_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`
2. `note_index`:
   - `(id TEXT PRIMARY KEY, folder_id TEXT, rel_path TEXT NOT NULL UNIQUE, title TEXT NOT NULL, note_type TEXT NOT NULL, language TEXT, is_favorite INTEGER NOT NULL DEFAULT 0, is_daily INTEGER NOT NULL DEFAULT 0, daily_date TEXT, revision INTEGER NOT NULL DEFAULT 1, mtime_ms INTEGER NOT NULL DEFAULT 0, content_hash TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`
3. `attachment_index`:
   - `(id TEXT PRIMARY KEY, note_id TEXT NOT NULL, file_name TEXT NOT NULL, mime_type TEXT NOT NULL, size INTEGER NOT NULL, rel_path TEXT NOT NULL, created_at TEXT NOT NULL)`
4. Structured entity tables (strictly allowlisted: `tasks`, `calendar_events`, `habits`, `habit_logs`, `focus_sessions`, `skills`, `skill_topics`):
   - `(id TEXT PRIMARY KEY, parent_id TEXT, updated_at TEXT NOT NULL, deleted_at TEXT, payload_json TEXT NOT NULL)`
   - Storing serialized JSON payloads alongside indexed `id`, `parent_id`, `updated_at`, and `deleted_at` columns guarantees lossless 1:1 compatibility with Nexus's TypeScript entity types (`TaskRecord`, `CalendarEventRecord`, etc.).

---

## Isolation & Security Guarantees

1. **Strict Cloud/Local Isolation:**
   - When `isLocalWorkspaceActive()` is `true`, `syncEngine` receives `{ userId: null, isDriveConnected: false, notesFolderId: null }` and does not push, pull, or enqueue changes.
   - Switching between Local and Cloud Workspaces never uploads, imports, or merges local files into Dexie or Supabase.
   - Dexie `nexus_db` is never written to during Local Workspace operations.
2. **Path Containment & Filename Sanitization:**
   - All Rust filesystem operations validate relative paths through `resolve_contained_path(root, rel_path)`, rejecting `..` traversal, absolute paths, drive prefixes, control characters, NUL bytes, and `.nexus` escapes.
   - All filenames pass `sanitize_fs_name()` before creating files or directories.
3. **Table Allowlist:**
   - SQLite structured entity commands validate `table` against an explicit allowlist of the 7 entity table names before formatting any SQL statement.

---

## Filesystem Watching & Conflict Detection

- Rust `WorkspaceWatcherManager` (`notify` recursive watcher) watches `<root>` while a Local Workspace is active, ignoring `.nexus/`, `.git/`, and `node_modules/`.
- Events are debounced (~300ms) and emitted to the frontend on `"local-workspace-fs-event"`.
- Every note save from the editor passes the last known `expectedHash` (FNV-1a 64-bit hex digest of disk bytes).
  - If the file on disk changed since the editor loaded or last saved it, `local_workspace_update_note_content` returns `{ status: "conflict", diskContent, diskHash, diskMtimeMs, note }` **without overwriting disk**.
  - On external fs events or save conflicts, if the user's open note has unsaved/conflicting changes, `NoteEditorWorkspace` surfaces a non-destructive conflict banner offering three explicit choices:
    1. **Reload from disk**
    2. **Keep my edits** (overwrites disk with `force: true`)
    3. **Save conflict copy** (creates `<title> (Conflict <timestamp>)` and reloads original from disk)
