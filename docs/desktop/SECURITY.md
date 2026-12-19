# Nexus Desktop Security Audit & Architecture

> **Audit Scope:** Phase 5 Security Review of `nexus@2.1.0` (`src-tauri/`, `src/platform/`, `src/`, `supabase/functions/`, `dist/`)

---

## 1. Tauri Capabilities & IPC Surface

- **Capability Scope ([capabilities/default.json](file:///d:/Project/Dagon/src-tauri/capabilities/default.json)):** Restricted strictly to `["main", "quick-note"]`. No arbitrary shell plugin (`tauri-plugin-shell`) is installed or permitted.
- **IPC Command Inventory:**
  - `oauth_start_loopback` / `oauth_cancel_loopback` ([oauth_loopback.rs](file:///d:/Project/Dagon/src-tauri/src/oauth_loopback.rs)): Binds `127.0.0.1:0` only; allowlists 3 exact callback paths; single-use shutdown; 30s–600s bounded TTL.
  - `desktop_update_tray_state`, `desktop_set_window_behavior`, `desktop_open_quick_note`, `desktop_quit_app` ([tray.rs](file:///d:/Project/Dagon/src-tauri/src/tray.rs)).
  - `desktop_sync_shortcuts` ([shortcuts.rs](file:///d:/Project/Dagon/src-tauri/src/shortcuts.rs)).
  - `desktop_open_attachment_temp`, `desktop_open_in_external_editor` ([local_fs.rs](file:///d:/Project/Dagon/src-tauri/src/local_fs.rs)): Blocks executable/script extensions (`.exe`, `.msi`, `.bat`, `.cmd`, `.ps1`, `.sh`, `.js`, `.jar`, etc.), caps attachment preview at 10 MB, and allowlists only `"system"` / `"vscode"` directory openers.
  - `desktop_detect_toolchains`, `desktop_run_local_code`, `desktop_cancel_code_run` ([code_runner.rs](file:///d:/Project/Dagon/src-tauri/src/code_runner.rs)).
  - `desktop_write_local_backup`, `desktop_list_local_backups` ([local_backup.rs](file:///d:/Project/Dagon/src-tauri/src/local_backup.rs)): Strict filename prefix/suffix validation preventing path traversal; atomic `.tmp` write + rename; retention floor `>= 1`.

---

## 2. Content Security Policy & Navigation Isolation

- **CSP ([tauri.conf.json](file:///d:/Project/Dagon/src-tauri/tauri.conf.json)):**
  - `default-src 'self' http://tauri.localhost tauri://localhost`
  - `script-src 'self' 'wasm-unsafe-eval'` (`sql.js` WASM without enabling JS `unsafe-eval`)
  - `worker-src 'self' blob:` (Monaco `editorWorker` & `tsWorker`)
  - `connect-src 'self' https://*.supabase.co wss://*.supabase.co https://generativelanguage.googleapis.com https://wandbox.org`
  - `object-src 'none'; base-uri 'self'; frame-ancestors 'none'`
- **WebView Navigation Guard ([lib.rs](file:///d:/Project/Dagon/src-tauri/src/lib.rs)):** `on_navigation` blocks all off-origin WebView navigations, handing `http`/`https`/`mailto` URLs to `tauri-plugin-opener` and dropping `file:`, `javascript:`, and `data:` schemes.
- **Frontend Link Guard ([desktop.ts](file:///d:/Project/Dagon/src/platform/desktop.ts), [runtime.ts](file:///d:/Project/Dagon/src/platform/runtime.ts)):** Capturing click listener intercepts external/target-blank anchors and validates protocols via `isAllowedExternalUrl()`.

---

## 3. OAuth, Tokens & Secret Isolation

- **Zero Embedded Server Secrets:** Verified via `dist/` bundle scan (`0` occurrences of `SUPABASE_SERVICE_ROLE_KEY`, `GOOGLE_CLIENT_SECRET`, `DRIVE_TOKEN_ENCRYPTION_KEY`). Only public `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_GOOGLE_CLIENT_ID` exist in the client bundle.
- **OAuth PKCE & Edge Functions:** System browser + ephemeral `127.0.0.1` loopback avoids `disallowed_useragent` and custom URI scheme hijacking. Google Drive/Calendar refresh tokens remain AES-256-GCM encrypted inside Supabase `private` tables.
- **Gemini BYOK Key:** Stored locally in `localStorage` (`nexus_gemini_api_key`). *Known Limitation:* OS keychain migration (`keyring` crate) is documented in `ARCHITECTURE.md` as a follow-up hardening item and is not yet active in `v2.1.0`.

---

## 4. Local Code Execution Boundaries

- **Opt-In & Deliberate Interaction Only:** Disabled by default (`localCodeExecutionEnabled: false`). Never invoked on note open, import, cloud sync, or AI output.
- **No Shell String Interpolation:** Uses structured `Command::new(exe).args([...])` and Python `-I` isolated mode with per-run RAII temp directories, `1 MB` source cap, `256 KB` output cap, and bounded `1s–60s` timeout.
- **Explicit Limitation:** Executed code runs under the desktop user's OS privileges (not a VM/container). Only enable for trusted code.
- **Zero AI / MCP Exposure:** `nexusAgentTools.ts` and `mcp-server/` cannot invoke local execution or filesystem IPC commands.

---

## 5. Data Integrity, Backups & Multi-Account Isolation

- **Account Isolation ([accountIsolation.service.ts](file:///d:/Project/Dagon/src/services/storage/accountIsolation.service.ts)):** Signing into a different Google account atomically clears all 19 IndexedDB tables inside a single Dexie transaction and refreshes all 6 Zustand stores before any sync cycle runs.
- **Backup Integrity ([backup.service.ts](file:///d:/Project/Dagon/src/services/storage/backup.service.ts), [localBackup.service.ts](file:///d:/Project/Dagon/src/services/storage/localBackup.service.ts)):** Every restore and automatic local backup validates ZIP structure, manifest schema, attachment binaries, and date ranges via `inspectBackupArchive()` before touching disk or IndexedDB.
