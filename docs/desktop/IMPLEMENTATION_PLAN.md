# Nexus Desktop Implementation Plan (Phases 1–5)

> **Prerequisite:** Phase 0 Architecture Audit approved (`docs/desktop/*`).  
> **Guiding Rule:** Every phase must keep Web (`npm run build`, `npm test`), Capacitor Android (`npm run cap:sync`), and `mcp-server/` (`npm test` inside `mcp-server/`) green.

```mermaid
flowchart LR
    P0["Phase 0: Architecture Audit (Complete)"] --> P1["Phase 1: Platform Adapters & Tauri 2 Shell"]
    P1 --> P2["Phase 2: Desktop OAuth Loopback & Edge Allowlist"]
    P2 --> P3["Phase 3: Native FS, Notifications, Keychain & Lifecycle"]
    P3 --> P4["Phase 4: Backup v2 & Desktop UX Polish"]
    P4 --> P5["Phase 5: Packaging, Signing & Release CI"]
```

---

## Phase 1 — Foundation, Platform Adapters & Tauri 2 Shell *(Implemented — Pending Rust Toolchain Verification)*

**Goal:** Boot the existing React 19 + Dexie v9 frontend inside Tauri 2 on Windows and Linux with strict CSP, single-instance lock, and zero Web/Android regressions.

> **Implementation Status:** Scaffolded `src/platform/` (`types.ts`, `runtime.ts`, `web.ts`, `android.ts`, `desktop.ts`, `index.ts`, `__tests__/platform.test.ts`), wired `src/main.tsx` and `src/app/providers/AppProviders.tsx`, updated `package.json`, `vite.config.ts`, and `.gitignore`, and created `src-tauri/` (`Cargo.toml`, `build.rs`, `tauri.conf.json`, `capabilities/default.json`, `src/main.rs`, `src/lib.rs`, `icons/*`). See [SETUP.md](file:///d:/Project/Dagon/docs/desktop/SETUP.md) for prerequisites and verification commands.

### Tasks

1. **Create `src/platform/` Abstraction Scaffold:**
   - `src/platform/types.ts`: Define `PlatformKind`, `AuthAdapter`, `FilesystemAdapter`, `NotificationAdapter`, `SecretStorageAdapter`, `LifecycleAdapter`.
   - `src/platform/index.ts`: Implement `getPlatformKind()` (`desktop` via `'__TAURI_INTERNALS__' in window`, `android` via `isNativeCapacitorApp()`, else `web`) and export singleton `platform`.
   - `src/platform/web/`: Default browser implementations matching current behavior.
   - `src/platform/android/`: Wrap `src/services/native/capacitor.service.ts` without altering Android behavior.
   - `src/platform/desktop/`: Initial Tauri lifecycle stub (`registerServiceWorkerIfSupported()` no-op).
2. **Gate Service Worker & Native Boot:**
   - `src/main.tsx`: Replace direct `navigator.serviceWorker.register('/sw.js')` with `platform.lifecycle.registerServiceWorkerIfSupported()`.
   - `src/app/providers/AppProviders.tsx`: Route `configureNativeStatusBar()` and `registerNativeOAuthListener()` cleanly through `platform`.
3. **Initialize `src-tauri/` (Tauri 2):**
   - Add `@tauri-apps/cli`, `@tauri-apps/api`, and `tauri:*` npm scripts to `package.json`.
   - Create `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, `src-tauri/src/main.rs`, `src-tauri/src/lib.rs`, `src-tauri/capabilities/default.json`.
   - Permanently lock `identifier` (e.g., `com.minh.nexus`), `useHttpsScheme: false`, and strict `app.security.csp` (`worker-src 'self' blob:`, `'wasm-unsafe-eval'`).
   - Register `tauri-plugin-single-instance` in `src-tauri/src/lib.rs` to focus `"main"` on second launch.

### Exit / Acceptance Criteria

- `npm run typecheck`, `npm run build`, and `npm test` pass with zero regressions.
- `npm run cap:sync` succeeds with unchanged `dist/` compatibility for Android.
- `npm run tauri dev` boots Nexus on **both Windows (WebView2) and Linux (WebKitGTK 4.1)** with Local Mode (`Enter local workspace`), Monaco (`CodeNoteEditor`), CodeMirror (`MarkdownEditor`), Excalidraw (`CanvasNoteEditor`), KaTeX, and `sql.js` (`runSqlInSandbox`) all functional.
- Service worker registration is verified **skipped** on Desktop and **active** on Web `PROD` builds.

---

## Phase 2 — Desktop OAuth Loopback & Edge Function Allowlist *(Implemented — Pending Rust & Live OAuth Verification)*

**Goal:** Enable full Supabase Google Sign-In, Google Drive sync, and Google Calendar two-way sync on Desktop via RFC 8252 `127.0.0.1:<port>` loopback + system browser, multi-account IndexedDB isolation, and graceful close/sleep-resume sync lifecycle.

> **Implementation Status:** Implemented [oauth_loopback.rs](file:///d:/Project/Dagon/src-tauri/src/oauth_loopback.rs), Edge Function loopback allowlists, `startDesktopLoopback` & `installBeforeCloseHandler` in `src/platform/desktop.ts`, Desktop OAuth flows in `supabase-auth.service.ts` / `useDriveStore.ts` / `useGoogleCalendarStore.ts`, [accountIsolation.service.ts](file:///d:/Project/Dagon/src/services/storage/accountIsolation.service.ts), `flushBeforeClose` + sleep-resume sync in `syncEngine.ts`, and [desktopPhase2Integration.test.ts](file:///d:/Project/Dagon/src/services/sync/__tests__/desktopPhase2Integration.test.ts). See [PHASE2_INTEGRATION_REPORT.md](file:///d:/Project/Dagon/docs/desktop/PHASE2_INTEGRATION_REPORT.md) for test results and unresolved edge cases.

### Tasks

1. **Rust Loopback OAuth Listener (`src-tauri/src/oauth_loopback.rs`):**
   - Implement `oauth_start_loopback(expected_path)` binding `127.0.0.1:0` via `std::net::TcpListener` / Tokio.
   - Validate `expected_path` against exact allowlist (`/auth/callback`, `/auth/google-drive/callback`, `/auth/google-calendar/callback`).
   - Parse single GET callback request, return clean HTML completion page (`200 OK`), emit parsed `{ code, state, error, errorDescription }` over Tauri event or command future, and shut down immediately (with 5-minute TTL + `oauth_cancel_loopback`).
2. **Edge Function Redirect Allowlist:**
   - Update `resolveRedirectUri(requested)` in `supabase/functions/google-drive-oauth/index.ts` and `supabase/functions/google-calendar-oauth/index.ts` so valid `http://127.0.0.1:<port>/auth/.../callback` URIs are accepted even when `GOOGLE_*_REDIRECT_URI` is set in production secrets.
   - Update Supabase Auth **Redirect URLs** and Google Cloud OAuth **Authorized redirect URIs** to permit `http://127.0.0.1/auth/callback` (and Drive/Calendar callback paths per RFC 8252).
3. **Frontend Auth, Drive & Calendar Adapters:**
   - `src/platform/desktop/authAdapter.ts`: Implement `openExternalAuthUrl` (`@tauri-apps/plugin-opener`) + `awaitDesktopLoopbackCallback`.
   - `src/services/auth/supabase-auth.service.ts`: Add Desktop branch in `signInWithGoogle()` using loopback `redirectTo` + `skipBrowserRedirect: true` + `exchangeCodeForSession(code)`.
   - `src/services/google-drive/google-drive.service.ts` & `src/stores/useDriveStore.ts`: Pass dynamic `redirectUri` for Desktop into `startOAuthAuthorization` and `completeOAuthAuthorization`.
   - `src/services/google-calendar/google-calendar.service.ts` & `src/stores/useGoogleCalendarStore.ts`: Pass dynamic `redirectUri` for Desktop into `createConnectAuthUrl` and `exchangeOAuthCode`.
   - Call `focus_main_window` upon callback completion.

### Exit / Acceptance Criteria

- User completes Google Sign-In via system browser on Windows and Linux and returns authenticated to Nexus Desktop.
- Google Drive `Nexus/` sync and Google Calendar two-way sync authorize, exchange PKCE state, and sync end-to-end on Desktop.
- Web (`/auth/callback`, `/auth/google-drive/callback`, `/auth/google-calendar/callback`) and Android (`com.minh.vault://login-callback`) OAuth flows remain completely unchanged.

---

## Phase 3 — Native Desktop Experience *(Implemented — Pending Rust & Live OS Verification)*

**Goal:** Deliver system tray, global shortcuts, native notifications (tasks, calendar, focus, habits, sync errors), window state & startup, lightweight Quick Note window, and Desktop-only Settings UI without altering Web/Android UX or visual identity.

> **Implementation Status:** Implemented [tray.rs](file:///d:/Project/Dagon/src-tauri/src/tray.rs), [shortcuts.rs](file:///d:/Project/Dagon/src-tauri/src/shortcuts.rs), updated [lib.rs](file:///d:/Project/Dagon/src-tauri/src/lib.rs), [Cargo.toml](file:///d:/Project/Dagon/src-tauri/Cargo.toml), [capabilities/default.json](file:///d:/Project/Dagon/src-tauri/capabilities/default.json), [useDesktopSettingsStore.ts](file:///d:/Project/Dagon/src/stores/useDesktopSettingsStore.ts), [QuickNoteWindowPage.tsx](file:///d:/Project/Dagon/src/features/notes/QuickNoteWindowPage.tsx), [DesktopSettingsSection.tsx](file:///d:/Project/Dagon/src/features/settings/components/DesktopSettingsSection.tsx), category-aware [notifications.ts](file:///d:/Project/Dagon/src/utils/notifications.ts) & [useNotificationScheduler.ts](file:///d:/Project/Dagon/src/hooks/useNotificationScheduler.ts), and [desktopPhase3.test.ts](file:///d:/Project/Dagon/src/features/settings/__tests__/desktopPhase3.test.ts). See [PHASE3_NATIVE_FEATURES.md](file:///d:/Project/Dagon/docs/desktop/PHASE3_NATIVE_FEATURES.md) for Linux/Wayland limitations.

### Tasks

1. **Native Filesystem & Dialogs (`src/platform/desktop/filesystemAdapter.ts`):**
   - Integrate `@tauri-apps/plugin-dialog` + `@tauri-apps/plugin-fs` with capability-scoped permissions.
   - Wire `src/services/storage/backup.service.ts` (`downloadFullBackupZip`), `src/services/storage/importExport.service.ts` (`triggerDownload`), `src/features/calendar/utils/icsCalendar.ts` (`triggerIcsDownload`), and `src/features/notes/components/MarkdownPreview.tsx` (`AttachmentDownloadLink`) to `platform.filesystem.saveFile()`.
   - Wire `src/features/notes/components/NotesExplorer.tsx` folder import to `platform.filesystem.pickDirectory()` on Desktop (keeping `webkitdirectory` on Web).
2. **Native OS Notifications (`src/platform/desktop/notificationAdapter.ts`):**
   - Integrate `@tauri-apps/plugin-notification` in `src/utils/notifications.ts`.
   - Preserve `useNotificationScheduler.ts` 30s scheduling and `NOTIFIED_ITEMS_KEY` deduplication.
3. **OS Keychain for Gemini BYOK Key (`src-tauri/src/secrets.rs`, `src/platform/desktop/storageAdapter.ts`):**
   - Implement `secret_get`, `secret_set`, `secret_delete` using Rust `keyring` crate scoped strictly to `"gemini_api_key"`.
   - Update `src/services/geminiService.ts` (and Settings UI callers) to read/write via `platform.secrets`, migrating any existing `localStorage` `nexus_gemini_api_key` on first access.
4. **Lifecycle, Close-Flush & External Link Guard:**
   - Add Rust `on_navigation` guard blocking off-origin WebView navigation and routing external `http(s):`/`mailto:` links to `tauri-plugin-opener`.
   - Hook `onCloseRequested` to `NexusSyncEngine` so pending debounced edits flush cleanly (bounded timeout) before window exit.

### Exit / Acceptance Criteria

- Backup `.zip`, Markdown/Code/Canvas/Text exports, `.ics` calendar exports, and note attachments open native Save dialogs and write valid files on Windows and Linux.
- Folder import recursively imports `.md`, `.txt`, `.canvas`, code files, and attachments via native folder picker.
- Due tasks/events trigger native Windows Toast / Linux `libnotify` notifications.
- `nexus_gemini_api_key` is absent from WebView `localStorage` after migration and persists in OS Credential Manager / Secret Service.

---

## Phase 4 — Desktop-Exclusive Tools & Local Capabilities *(Implemented — Pending Rust & Live OS Verification)*

**Goal:** Deliver native filesystem import/export, opt-in local C/C++/Python code execution, scheduled local ZIP backups with retention & integrity validation, and safe research folder/attachment utilities while keeping IndexedDB (`nexus_db` v9) as the primary writable store.

> **Implementation Status:** Implemented [local_fs.rs](file:///d:/Project/Dagon/src-tauri/src/local_fs.rs), [code_runner.rs](file:///d:/Project/Dagon/src-tauri/src/code_runner.rs), [local_backup.rs](file:///d:/Project/Dagon/src-tauri/src/local_backup.rs), updated `src/platform/` (`desktop.ts`, `web.ts`, `android.ts`, `types.ts`), wired [importExport.service.ts](file:///d:/Project/Dagon/src/services/storage/importExport.service.ts), [backup.service.ts](file:///d:/Project/Dagon/src/services/storage/backup.service.ts), [icsCalendar.ts](file:///d:/Project/Dagon/src/features/calendar/utils/icsCalendar.ts), [MarkdownPreview.tsx](file:///d:/Project/Dagon/src/features/notes/components/MarkdownPreview.tsx), [NotesExplorer.tsx](file:///d:/Project/Dagon/src/features/notes/components/NotesExplorer.tsx), [codeRunner.ts](file:///d:/Project/Dagon/src/features/notes/utils/codeRunner.ts), [NoteEditorWorkspace.tsx](file:///d:/Project/Dagon/src/features/notes/components/NoteEditorWorkspace.tsx), [localBackup.service.ts](file:///d:/Project/Dagon/src/services/storage/localBackup.service.ts), [DesktopSettingsSection.tsx](file:///d:/Project/Dagon/src/features/settings/components/DesktopSettingsSection.tsx), and [desktopPhase4.test.ts](file:///d:/Project/Dagon/src/services/storage/__tests__/desktopPhase4.test.ts). See [PHASE4_LOCAL_CAPABILITIES.md](file:///d:/Project/Dagon/docs/desktop/PHASE4_LOCAL_CAPABILITIES.md).

### Tasks

1. **Backup Schema v2 (`src/services/storage/backup.service.ts`):**
   - Add `habits`, `habit_logs`, `focus_sessions`, `skills`, and `skill_topics` JSON snapshots to `data/` in exported `.zip` backups (`schemaVersion: 2`), while keeping full backward compatibility when importing `schemaVersion: 1` backups.
2. **Offline Font Bundling:**
   - Install `@fontsource/inter`, `@fontsource/be-vietnam-pro`, `@fontsource/newsreader`, `@fontsource/plus-jakarta-sans` (or local `.woff2` assets) so Desktop renders editorial typography identically with zero internet access.
3. **Linux Wayland/WebKitGTK & Window Polish:**
   - Test Wayland + X11 rendering, keyboard shortcuts (`Ctrl/Cmd+K` Command Palette, `Ctrl+S`), and optional `tauri-plugin-window-state` persistence.
   - Document Linux runtime troubleshooting (`WEBKIT_DISABLE_DMABUF_RENDERER=1`) in release docs.

### Exit / Acceptance Criteria

- Exporting a backup from Web and importing into a fresh Desktop instance restores all 19 Dexie domain datasets cleanly (notes, folders, attachments, tasks, calendar events, habits, habit logs, focus sessions, skills, skill topics).
- App launches cold offline with zero console errors or external font network failures.

---

## Phase 5 — Performance, Quality Assurance & Desktop Release *(Implemented — Pending CI Binary Build & Live OS Release Gate)*

**Goal:** Optimize bundle chunking, stabilize all regression tests, automate Windows/Linux packaging & checksummed draft releases via GitHub Actions, and finalize Desktop documentation.

> **Implementation Status:** Fixed date-sensitive test flakiness in [readTools.test.ts](file:///d:/Project/Dagon/mcp-server/tests/readTools.test.ts), optimized [vite.config.ts](file:///d:/Project/Dagon/vite.config.ts) (`vendor-codemirror`, `vendor-supabase`), added [performanceBenchmarks.test.ts](file:///d:/Project/Dagon/src/__tests__/performanceBenchmarks.test.ts), completed [tauri.conf.json](file:///d:/Project/Dagon/src-tauri/tauri.conf.json) bundle metadata, created [desktop-release.yml](file:///d:/Project/Dagon/.github/workflows/desktop-release.yml), updated [README.md](file:///d:/Project/Dagon/README.md), [ARCHITECTURE.md](file:///d:/Project/Dagon/ARCHITECTURE.md), and [RELEASE_NOTES.md](file:///d:/Project/Dagon/RELEASE_NOTES.md), and published [INSTALLATION.md](file:///d:/Project/Dagon/docs/desktop/INSTALLATION.md), [TROUBLESHOOTING.md](file:///d:/Project/Dagon/docs/desktop/TROUBLESHOOTING.md), [SECURITY.md](file:///d:/Project/Dagon/docs/desktop/SECURITY.md), and [RELEASE_REPORT.md](file:///d:/Project/Dagon/docs/desktop/RELEASE_REPORT.md).

### Tasks

1. **GitHub Actions Build Matrix (`.github/workflows/desktop-release.yml`):**
   - `windows-latest`: `npm test`, `cargo test`, `tauri build --bundles nsis,msi`.
   - `ubuntu-22.04` (broad glibc compatibility): `npm test`, `cargo test`, `tauri build --bundles deb,appimage`.
2. **Code Signing & Checksums:**
   - Configure Windows Authenticode signing (secrets stored exclusively in GitHub Actions / CI vault, never in repo).
   - Generate SHA-256 checksums for all release artifacts.
3. **Updater Evaluation (`tauri-plugin-updater`):**
   - Sign update manifests with Tauri offline Ed25519 signing key; keep public key in `tauri.conf.json` and private signing key strictly in CI secrets.

### Exit / Acceptance Criteria

- Tagged release produces verified Windows (`.exe` NSIS / `.msi`) and Linux (`.deb` / `.AppImage`) installers.
- Clean install, upgrade over previous version (preserving `nexus_db` IndexedDB), and uninstall verified on fresh Windows 11 and Ubuntu 22.04/24.04 VMs.
