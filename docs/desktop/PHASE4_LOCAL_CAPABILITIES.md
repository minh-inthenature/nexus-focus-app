# Nexus Desktop Phase 4 — Local Capabilities & Security Model

> **Baseline:** `nexus@2.1.0` | **Tauri 2 Plugins:** `dialog`, `fs`, `opener`, `notification`, `global-shortcut`, `autostart`, `window-state`, `single-instance`

---

## 1. Implemented Capabilities

### 1.1 Native Filesystem ([desktop.ts](file:///d:/Project/Dagon/src/platform/desktop.ts), [local_fs.rs](file:///d:/Project/Dagon/src-tauri/src/local_fs.rs))
IndexedDB (`nexus_db` v9) remains the **single primary writable database** across all platforms. Local filesystem access is strictly user-initiated through OS dialogs:
- **Imports:** `NotesExplorer.tsx` invokes `platform.filesystem.pickFiles()` and `pickDirectoryFiles()` (walking max depth 8, max 500 files, skipping `.git`/`node_modules`/`target`/`dist`) and feeds into `importMarkdownFiles()`.
- **Exports:** Individual note exports (`exportNoteAsMarkdown`), vault ZIP exports (`exportVaultAsZip`), full backup ZIPs (`downloadFullBackupZip`), ICS calendar exports (`triggerIcsDownload`), attachment downloads, and desktop vault-to-folder export (`exportVaultToFolder`) use native Save/Folder dialogs via `tauri-plugin-dialog` + `tauri-plugin-fs`.
- **Opening Attachments:** `MarkdownPreview.tsx` adds an **Open** button on Desktop that writes attachments to `$TEMP/nexus-attachments/<safe_name>` via `desktop_open_attachment_temp` and launches the OS default viewer (`pdf`, images, docs). Executable/script extensions (`.exe`, `.msi`, `.bat`, `.cmd`, `.ps1`, `.sh`, `.js`, `.jar`, etc.) are explicitly blocked.

### 1.2 Local Code Execution ([code_runner.rs](file:///d:/Project/Dagon/src-tauri/src/code_runner.rs), [codeRunner.ts](file:///d:/Project/Dagon/src/features/notes/utils/codeRunner.ts))
- **Languages:** C (`gcc` / `clang`, `-std=c17 -Wall -Wextra`), C++ (`g++` / `clang++`, `-std=c++20 -Wall -Wextra`), and Python (`python3` / `python` with `-I` isolated mode).
- **Web & SQL Continuity:** Web/Android continue using Wandbox for C/C++ and `sql.js` WASM for SQL. Even on Desktop, local execution is **disabled by default** (`localCodeExecutionEnabled: false`) and runs **only** when explicitly enabled in Settings and triggered via the editor **Run** button.
- **Safety Controls:**
  - Structured `Command::new(exe).args([...])` arguments (zero `cmd /c` or `sh -c` shell interpolation).
  - Isolated per-run `$TEMP/nexus-code-run-<id>/` directory cleaned up via RAII `Drop`.
  - Configurable execution timeout (`1s–60s`, default `10s`), explicit user cancellation (`desktop_cancel_code_run`), `1 MB` source cap, and `256 KB` stdout/stderr stream cap.

### 1.3 Automatic Local Backups ([local_backup.rs](file:///d:/Project/Dagon/src-tauri/src/local_backup.rs), [localBackup.service.ts](file:///d:/Project/Dagon/src/services/storage/localBackup.service.ts))
- Configurable user-approved backup directory, `daily` / `weekly` schedule, and retention count (`>= 1` enforced in both TypeScript and Rust `select_backups_to_prune`).
- Every snapshot runs `buildFullBackupZipBlob()` + `inspectBackupArchive()` integrity validation **before** atomic `.tmp` -> `.zip` write.
- Restore lists local `nexus-auto-backup-*.zip` files, inspects the selected archive first, and requires explicit user confirmation (`merge` or `replace`).

### 1.4 Research Workflow Evaluation
- **Implemented:** Opening PDF/image attachments with the OS default viewer (`desktop_open_attachment_temp`), exporting vault notes to standard Markdown/code folders (`exportVaultToFolder`), and opening external research/project folders in VS Code or the OS file manager (`desktop_open_in_external_editor`).
- **Deferred (Incompatible with current constraints):** Two-way filesystem vault watching/syncing (would violate the "no second independently writable note storage system" constraint) and BibTeX/DOI metadata scrapers (deferred to avoid unnecessary parser dependencies).

---

## 2. Security Model & Limitations of Local Process Isolation

1. **No OS Container / VM Sandbox:** Locally compiled C/C++ binaries and Python scripts execute under the **signed-in desktop user's OS account privileges**. While Nexus isolates temp working directories, disables Python user-site/env imports (`-I`), enforces timeouts, and blocks shell strings, local execution does **not** use seccomp/AppArmor/JobObject network or filesystem sandboxing. Users should only enable `Local code execution` for trusted code they author.
2. **Never Auto-Executed:** Imported files, cloud-synced notes, and AI-generated code snippets are never compiled or executed automatically; explicit clicks on the Code Note **Run** button are mandatory.
3. **No AI / MCP / Generic Shell IPC:** `nexusAgentTools.ts` and `mcp-server/` have zero access to `desktop_run_local_code`, `desktop_open_in_external_editor`, or arbitrary process spawning.
4. **Least-Privilege Capabilities ([capabilities/default.json](file:///d:/Project/Dagon/src-tauri/capabilities/default.json)):** `fs` and `dialog` permissions are limited to user-selected paths; `opener:allow-open-path` is invoked only from Rust commands validating temp non-executable attachments or existing directories.
