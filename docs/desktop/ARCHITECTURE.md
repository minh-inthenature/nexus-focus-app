# Nexus Desktop Architecture Specification (Tauri 2)

> **Status:** Phase 0 — Architecture Audit (Design Only)  
> **App Version Baseline:** `nexus@2.1.0` (`package.json`)  
> **Primary Desktop Targets:** Windows (x64, WebView2 Evergreen) and Linux (x64, WebKitGTK 4.1)  
> **Preserved Targets:** Web/PWA and Capacitor Android (`com.minh.vault`)

---

## 1. Executive Overview & Architectural Principles

Nexus is a local-first workspace combining Markdown/Code/Canvas/Text notes, tasks, calendar events, habits, focus sessions, skills, Gemini AI assistance, and hybrid cloud synchronization across Supabase Postgres and Google Drive/Calendar.

This specification defines a **shared-core, single-frontend Tauri 2 desktop extension** that reuses the existing React 19 + TypeScript + Vite codebase (`src/`), Dexie.js (`nexus_db` v9), and `NexusSyncEngine` while isolating OS-specific differences behind a lightweight `src/platform/` adapter boundary.

### Non-Negotiable Constraints

1. **Single Frontend Codebase:** Preserve `src/` (React 19, Vite 6, Tailwind CSS 4, Zustand 5, React Router 7) across Web/PWA, Android, and Desktop.
2. **Local-First Storage Continuity:** Preserve `Dexie` (`nexus_db` v9, 19 tables in `src/services/storage/db.ts`) and `NexusSyncEngine` (`src/services/sync/syncEngine.ts`). Do not introduce a duplicate SQLite domain database or rewrite the sync engine.
3. **Zero Schema Disruption:** Keep all existing Supabase Postgres tables, RLS policies, and Dexie table schemas intact.
4. **Zero Regressions on Web, Android, and MCP:** Keep `npm run build`, `npm run cap:sync`, `public/sw.js` (Web/PWA), and `mcp-server/` (remote Streamable HTTP MCP server) fully operational.
5. **Zero Secret Bundling:** Never embed `SUPABASE_SERVICE_ROLE_KEY`, `GOOGLE_CLIENT_SECRET`, `DRIVE_TOKEN_ENCRYPTION_KEY`, or user API keys in Vite bundles or Rust binaries.

---

## 2. High-Level Shared-Core System Architecture

```mermaid
flowchart TD
    UI["React 19 UI + Zustand Stores (src/features, src/stores)"] --> Sync["NexusSyncEngine + Repositories (src/services/sync, src/services/storage)"]
    Sync --> Dexie["Dexie.js v4.4.7 (nexus_db v9 - 19 IndexedDB Tables)"]
    UI --> Editors["Editors & Local Runtimes (CodeMirror 6, Monaco, Excalidraw, KaTeX, sql.js WASM)"]
    UI --> Platform["Platform Adapter Layer (src/platform/)"]
    Sync --> Platform

    Platform --> WebAdapter["Web / PWA Adapter (Service Worker, Web Notification, Browser OAuth, Blob Anchor)"]
    Platform --> AndroidAdapter["Capacitor Android Adapter (src/services/native/capacitor.service.ts)"]
    Platform --> DesktopAdapter["Tauri 2 Desktop Adapter (IPC invoke, Loopback OAuth, OS Keychain, FS/Dialog)"]

    DesktopAdapter --> RustCore["Tauri 2 Rust Core (src-tauri/)"]
    RustCore --> WinWebView["Windows 10/11 (WebView2 Evergreen)"]
    RustCore --> LinuxWebKit["Linux x64 (WebKitGTK 4.1)"]

    Sync --> Supabase["Supabase (Auth PKCE, Postgres + RLS, Edge Functions)"]
    Supabase --> GDrive["Google Drive (Nexus/Notes, Attachments, Backups)"]
    Supabase --> GCal["Google Calendar (Two-Way Event Sync)"]
    UI --> ExternalAPIs["Direct HTTPS Integrations (Gemini API, Wandbox C/C++ Runner)"]
    MCP["Remote MCP Server (mcp-server/ - Vercel/Node)"] --> Supabase
```

### Key Architectural Observations from Repository Audit

1. **Capacitor Is Already Isolated:** `@capacitor/core`, `@capacitor/app`, `@capacitor/browser`, and `@capacitor/status-bar` are imported exclusively in `src/services/native/capacitor.service.ts` and consumed only by `src/app/providers/AppProviders.tsx` and `src/services/auth/supabase-auth.service.ts`. Wrapping this boundary into `src/platform/` requires minimal refactoring.
2. **Database Version Baseline:** `src/services/storage/db.ts` is currently at **v9** (19 tables including `habits`, `habit_logs`, `focus_sessions`, `skills`, `skill_topics` added after v5). The root `ARCHITECTURE.md` references v5 and should be treated as historical context only.
3. **Edge Function Redirect Constraint:** `supabase/functions/google-drive-oauth/index.ts` and `supabase/functions/google-calendar-oauth/index.ts` contain `resolveRedirectUri(requested)` which unconditionally prefers `Deno.env.get('GOOGLE_*_REDIRECT_URI')` when configured, ignoring `requested` even for `http://127.0.0.1:<port>/...`. Desktop Google Drive and Google Calendar OAuth require updating `resolveRedirectUri` to honor allowlisted loopback URIs.
4. **Remote MCP Server Isolation:** `mcp-server/` communicates directly with Supabase Postgres using OAuth bearer tokens (`src/auth/oauth.ts`, `src/httpApp.ts`) and web consent (`src/features/auth/OAuthConsentPage.tsx`). Because Desktop keeps the same Supabase schema and sync contract, MCP remains 100% compatible without desktop-side changes.

---

## 3. Tauri 2 Runtime & Origin Design

### 3.1 Application Identity & Origin Stability

Dexie stores `nexus_db` in WebView **IndexedDB**, which is strictly scoped to the WebView's origin:

| Target | Tauri 2 Production Origin | Backing Storage Directory |
| :--- | :--- | :--- |
| Windows (WebView2) | `http://tauri.localhost` (default in Tauri 2) | `%LOCALAPPDATA%\com.minh.nexus\EBWebView` |
| Linux (WebKitGTK 4.1) | `tauri://localhost` | `$XDG_DATA_HOME/com.minh.nexus` (`~/.local/share/com.minh.nexus`) |
| Dev Mode (`vite`) | `http://localhost:5173` (or configured port) | Separate dev WebView profile |

> [!IMPORTANT]
> **Lock `identifier` in `src-tauri/tauri.conf.json` before Phase 1 ships.** Changing `identifier` (e.g., `com.minh.nexus`) or toggling `useHttpsScheme` on Windows after release changes the WebView origin/data directory and causes existing users to lose local IndexedDB visibility. Note: Android uses `appId: 'com.minh.vault'` in `capacitor.config.ts`; desktop should pick a single immutable identifier (`com.minh.nexus` or `com.minh.vault`) and never alter it post-release.

### 3.2 Vite & Router Integration

- **Dev Workflow:** `tauri.conf.json` sets `build.beforeDevCommand: "npm run dev"`, `build.devUrl: "http://localhost:5173"`, `build.beforeBuildCommand: "npm run build"`, and `build.frontendDist: "../dist"`.
- **Router (`src/app/router.tsx`):** `createBrowserRouter` works cleanly under both `http://tauri.localhost/` and `tauri://localhost/` because Tauri serves `dist/index.html` as the SPA fallback for unknown paths, provided no hardcoded `https://` origin assumptions exist.
- **Asset & Worker Resolution:** `vite.config.ts` bundles Monaco workers (`?worker`), `sql-wasm-browser.wasm?url`, KaTeX fonts, and Excalidraw assets as relative `/assets/*` paths, which Tauri's embedded asset protocol serves without network requests.

---

## 4. Platform Adapter Layer (`src/platform/`)

All runtime-specific behavior is centralized under `src/platform/` with a thin factory resolved at runtime.

```text
src/platform/
├── index.ts                 # Exports singleton `platform` adapter + `getPlatformKind()`
├── types.ts                 # PlatformKind, AuthAdapter, FilesystemAdapter, NotificationAdapter, StorageAdapter, LifecycleAdapter
├── web/                     # Standard browser / PWA implementations (default fallback)
├── android/                 # Delegates to existing `src/services/native/capacitor.service.ts`
└── desktop/                 # Lazy or tree-shaken Tauri 2 IPC + plugin implementations
```

### 4.1 Runtime Detection (`PlatformKind`)

```ts
export type PlatformKind = 'web' | 'android' | 'desktop';

export function getPlatformKind(): PlatformKind {
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    return 'desktop';
  }
  if (isNativeCapacitorApp()) {
    return 'android';
  }
  return 'web';
}
```

### 4.2 Authentication Adapter (`AuthAdapter` — RFC 8252 Loopback OAuth)

Google blocks OAuth 2.0 authorization inside embedded WebViews (`403 disallowed_useragent`), and custom URI schemes (`nexus://`) on Windows/Linux have inconsistent OS registration in portable/AppImage builds and can be hijacked by another installed app. Therefore, **Desktop uses RFC 8252 ephemeral localhost loopback (`http://127.0.0.1:<ephemeral_port>/...`) combined with the user's system browser**.

```ts
export interface LoopbackCallbackResult {
  readonly code: string | null;
  readonly state: string | null;
  readonly error: string | null;
  readonly errorDescription: string | null;
}

export interface AuthAdapter {
  readonly kind: PlatformKind;
  openExternalAuthUrl(url: string): Promise<void>;
  closeExternalAuthOverlay(): Promise<void>;
  getSupabaseRedirectUrl(loopbackPort?: number): string;
  getDriveRedirectUrl(loopbackPort?: number): string;
  getCalendarRedirectUrl(loopbackPort?: number): string;
  awaitDesktopLoopbackCallback(params: {
    expectedPath: '/auth/callback' | '/auth/google-drive/callback' | '/auth/google-calendar/callback';
    expectedState?: string;
    timeoutMs?: number;
  }): Promise<{ port: number; waitForResult: Promise<LoopbackCallbackResult> }>;
}
```

#### Desktop OAuth Sequence (Supabase, Google Drive, Google Calendar)

```mermaid
sequenceDiagram
    actor User
    participant UI as Nexus WebView (React)
    participant Rust as Rust Loopback Server (127.0.0.1:0)
    participant Browser as System Browser
    participant Auth as Supabase / Google OAuth + Edge Fn

    User->>UI: Click Sign In / Connect Drive / Connect Calendar
    UI->>Rust: invoke("oauth_start_loopback", { expectedPath })
    Rust-->>UI: Bind 127.0.0.1:<ephemeralPort>, return port
    UI->>Auth: Request OAuth URL with redirectUri = http://127.0.0.1:<port><expectedPath>
    Auth-->>UI: Signed/PKCE OAuth URL
    UI->>Rust: invoke("open_external_url", { url })
    Rust->>Browser: Launch OS default browser
    User->>Browser: Authenticate & grant consent
    Browser->>Rust: GET http://127.0.0.1:<port><expectedPath>?code=...&state=...
    Rust-->>Browser: 200 OK HTML ("Sign-in complete, you may close this tab")
    Rust-->>UI: Emit single-use callback payload & shut down HTTP listener
    UI->>Auth: Exchange code + PKCE verifier (or Edge Function /exchange with same redirectUri)
    Auth-->>UI: Session / Connection established
    UI->>Rust: invoke("focus_main_window")
```

**Edge Function Allowlist Requirement (`google-drive-oauth` & `google-calendar-oauth`):**
Update `resolveRedirectUri(requested)` in both Edge Functions so that if `requested` matches `^http://127\.0\.0\.1:\d{1,5}/auth/(google-drive|google-calendar)/callback$`, it is accepted even when `GOOGLE_DRIVE_REDIRECT_URI` / `GOOGLE_CALENDAR_REDIRECT_URI` is set in production secrets, while rejecting arbitrary third-party domains. Register `http://127.0.0.1/auth/callback` in Supabase Auth Redirect URLs (Supabase supports wildcard ports for `127.0.0.1` loopback per RFC 8252).

### 4.3 Notification Adapter (`NotificationAdapter`)

Replaces direct `window.Notification` calls in `src/utils/notifications.ts`:

```ts
export interface NotificationAdapter {
  isSupported(): Promise<boolean>;
  getPermission(): Promise<'granted' | 'denied' | 'default' | 'unsupported'>;
  requestPermission(): Promise<'granted' | 'denied' | 'default' | 'unsupported'>;
  showNotification(payload: {
    title: string;
    body: string;
    routeOnClick?: string;
  }): Promise<void>;
}
```

- **Web / Android:** Retains `window.Notification` behavior (`src/utils/notifications.ts`).
- **Desktop:** Uses `@tauri-apps/plugin-notification` (`isPermissionGranted`, `requestPermission`, `sendNotification`). Clicking/activating focuses the main window and navigates via `router.navigate(routeOnClick)`.
- **Scheduler (`src/hooks/useNotificationScheduler.ts`):** Continues running the 30s interval in the active WebView. On Linux/Windows, desktop notifications fire reliably while the app window is open or minimized.

### 4.4 Filesystem & Dialog Adapter (`FilesystemAdapter`)

Replaces `<a download>` + `URL.createObjectURL()` (used in `backup.service.ts`, `importExport.service.ts`, `icsCalendar.ts`, `MarkdownPreview.tsx`) and `<input webkitdirectory>` (`NotesExplorer.tsx`):

```ts
export interface SelectedFile {
  readonly name: string;
  readonly path?: string;
  readonly mimeType?: string;
  readBytes(): Promise<Uint8Array>;
  readText(): Promise<string>;
}

export interface FilesystemAdapter {
  saveFile(options: {
    defaultFileName: string;
    filters?: Array<{ name: string; extensions: string[] }>;
    data: Blob | Uint8Array | string;
  }): Promise<{ saved: boolean; path?: string }>;

  pickFiles(options: {
    multiple?: boolean;
    acceptExtensions?: string[];
  }): Promise<SelectedFile[]>;

  pickDirectory(): Promise<Array<{ relativePath: string; file: SelectedFile }> | null>;
}
```

- **Web / Android:** Keeps existing `<a download>` and `<input type="file">` flows untouched.
- **Desktop:** Uses `@tauri-apps/plugin-dialog` (`save`, `open` with `directory: true` / `multiple`) and `@tauri-apps/plugin-fs` (`writeFile`, `readFile`, `readDir`) strictly on user-selected paths (automatically granted by Tauri's dialog capability scope).

### 4.5 Storage & Secret Adapter (`StorageAdapter`)

- **Domain Data:** `Dexie` (`nexus_db` v9) remains the single source of truth across all platforms. No SQLite dual-write layer is added.
- **Sensitive Local Preferences (`nexus_gemini_api_key`):**
  ```ts
  export interface SecretStorageAdapter {
    getSecret(key: 'gemini_api_key'): Promise<string | null>;
    setSecret(key: 'gemini_api_key', value: string): Promise<void>;
    deleteSecret(key: 'gemini_api_key'): Promise<void>;
  }
  ```
  - **Web / Android:** Continues using `localStorage` (`nexus_gemini_api_key`) with existing fallback behavior.
  - **Desktop:** Stores `gemini_api_key` in the OS Credential Store via the Rust `keyring` crate (Windows Credential Manager / Linux Secret Service `libsecret` with graceful fallback notice if a minimal Linux DE lacks a keyring daemon). Migrates any pre-existing `localStorage` key into the OS keychain on first read and deletes the plaintext `localStorage` entry.

### 4.6 Lifecycle Adapter (`LifecycleAdapter`)

```ts
export interface LifecycleAdapter {
  registerServiceWorkerIfSupported(): Promise<void>;
  openExternalUrl(url: string): Promise<void>;
  onBeforeClose(handler: () => Promise<void>): () => void;
  onNetworkOrFocusChange(callbacks: {
    onOnline: () => void;
    onOffline: () => void;
    onFocus: () => void;
  }): () => void;
}
```

- **Service Worker (`src/main.tsx`):** `registerServiceWorkerIfSupported()` is a **no-op on Desktop and Android**, running `navigator.serviceWorker.register('/sw.js')` only on Web/PWA.
- **External Links:** Intercepts `target="_blank"` or external `https://` anchor clicks (e.g., inside `MarkdownPreview.tsx`) and routes them through `@tauri-apps/plugin-opener` (`openUrl`) after validating `https:`/`http:`/`mailto:` schemes, preventing the Tauri WebView from navigating away from the app origin.
- **Close Flush:** Intercepts Tauri `onCloseRequested` to pause new edits, flush pending `NexusSyncEngine` cycles (bounded to a short 1.5–2s timeout when online), and wait for any active Dexie write transaction before closing the window.
- **Single Instance:** Uses `tauri-plugin-single-instance` so launching a second Nexus process focuses the existing window instead of opening two WebViews contending on IndexedDB locks.

---

## 5. Tauri 2 Security Architecture

### 5.1 Minimal Rust IPC Command Surface (`src-tauri/src/lib.rs`)

Custom Tauri commands must be minimal, typed, and strictly validated:

| Command Name | Parameters | Validation / Guardrails | Purpose |
| :--- | :--- | :--- | :--- |
| `oauth_start_loopback` | `expected_path: String` | Allowlist only `/auth/callback`, `/auth/google-drive/callback`, `/auth/google-calendar/callback`; bind `127.0.0.1:0` only; 5-minute TTL; single request then shutdown | Ephemeral RFC 8252 OAuth listener |
| `oauth_cancel_loopback` | `session_id: String` | Cancels active listener token | Cleanup on user cancel/unmount |
| `secret_get` | `key: AllowedSecretKey` | Enum allowlist (`"gemini_api_key"` only) | Read BYOK key from OS keyring |
| `secret_set` | `key: AllowedSecretKey, value: String` | Enum allowlist; max length `512` bytes | Store BYOK key in OS keyring |
| `secret_delete` | `key: AllowedSecretKey` | Enum allowlist | Remove BYOK key from OS keyring |
| `focus_main_window` | *(none)* | Targets `"main"` window label only | Bring app to foreground after browser OAuth |

**Forbidden IPC Patterns:**
- No arbitrary `run_command` / `shell:allow-execute` commands.
- No unrestricted `fs:allow-read-file` or `fs:allow-write-file` outside paths explicitly returned by `tauri-plugin-dialog` or `$APPDATA`.
- No embedded `SUPABASE_SERVICE_ROLE_KEY`, `GOOGLE_CLIENT_SECRET`, or `DRIVE_TOKEN_ENCRYPTION_KEY` in Rust source or `tauri.conf.json`.

### 5.2 Tauri 2 Capabilities (`src-tauri/capabilities/default.json`)

```json
{
  "$schema": "../gen/schemas/desktop-schema.json",
  "identifier": "default",
  "description": "Least-privilege capabilities for Nexus main desktop window",
  "windows": ["main"],
  "permissions": [
    "core:default",
    "core:window:allow-set-focus",
    "core:window:allow-close",
    "dialog:allow-open",
    "dialog:allow-save",
    "fs:allow-read-file",
    "fs:allow-write-file",
    "fs:allow-read-dir",
    "notification:default",
    "opener:allow-open-url"
  ]
}
```

### 5.3 Content Security Policy (`app.security.csp` in `tauri.conf.json`)

Nexus requires specific CSP allowances for Monaco Web Workers, `sql.js` WebAssembly, KaTeX/Excalidraw inline styles, and cloud endpoints:

```text
default-src 'self' http://tauri.localhost tauri://localhost;
script-src 'self' 'wasm-unsafe-eval';
worker-src 'self' blob:;
style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;
font-src 'self' data: https://fonts.gstatic.com;
img-src 'self' data: blob: https:;
connect-src 'self' https://*.supabase.co wss://*.supabase.co https://generativelanguage.googleapis.com https://wandbox.org;
object-src 'none';
base-uri 'self';
frame-ancestors 'none';
```

> [!NOTE]
> - `'wasm-unsafe-eval'` is required by `sql.js` (`sql-wasm-browser.wasm`) without enabling `'unsafe-eval'` for JavaScript.
> - `worker-src 'self' blob:` supports Monaco's bundled `editor.worker.js` and `ts.worker.js`.
> - Once fonts are bundled locally (Phase 4), `https://fonts.googleapis.com` and `https://fonts.gstatic.com` can be removed from CSP for full air-gapped strictness.
> - If `VITE_WANDBOX_API_URL` is customized, update `connect-src` accordingly or disable remote C/C++ execution via build config.

---

## 6. Target Platform Matrix

| Dimension | Windows (Primary) | Linux (Primary) |
| :--- | :--- | :--- |
| **Architecture** | `x86_64` (Windows 10 1809+ / Windows 11) | `x86_64` (Ubuntu 22.04+ / Fedora 40+ / Arch) |
| **WebView Engine** | Microsoft Edge WebView2 (Chromium Evergreen) | WebKitGTK 4.1 (`libwebkit2gtk-4.1-0`, `libsoup3`) |
| **Installers / Formats** | NSIS `.exe` installer (primary), MSI (enterprise) | `.deb` (Ubuntu/Debian primary), `.AppImage` (portable) |
| **OAuth Loopback** | `127.0.0.1:<port>` + default browser | `127.0.0.1:<port>` + `xdg-open` default browser |
| **Keychain Backend** | Windows Credential Manager (`keyring` crate) | Secret Service D-Bus (`gnome-keyring` / `kwallet`) |
| **Known Runtime Quirks** | SmartScreen warning without EV/OV code signing | Wayland + NVIDIA DMABUF black screen (`WEBKIT_DISABLE_DMABUF_RENDERER=1` fallback); AppImage FUSE2 dependency on Ubuntu 24.04+ |

---

## 7. Data Migration, Backup & Synchronization Strategy

1. **Zero Local Schema Rewrite:** Desktop boots directly against `NexusDatabase` (`nexus_db` v9) in IndexedDB. No custom SQLite-to-IndexedDB bridge is needed.
2. **Cloud-First Migration (Recommended User Path):** Users signed in with Google on Web/Android simply sign in on Nexus Desktop; `NexusSyncEngine` + `useDriveStore` + `useGoogleCalendarStore` pull `folders`, `notes`, `attachments`, `drive_note_mappings`, `tasks`, `calendar_events`, `habits`, `habit_logs`, `focus_sessions`, `skills`, and `skill_topics`.
3. **Offline / Local-Mode Migration (Backup ZIP):** Users in Local Mode export a `.zip` from Web (`Settings -> Data & Backup -> Export Backup`) and import it on Desktop.
   - **Audit Gap Identified:** `src/services/storage/backup.service.ts` (`NEXUS_BACKUP_SCHEMA_VERSION = 1`) currently backs up only 5 tables (`folders`, `notes`, `attachments`, `tasks`, `calendar_events`) and omits `habits`, `habit_logs`, `focus_sessions`, `skills`, and `skill_topics`. Phase 4 introduces **Backup Schema v2** (backward-compatible with v1 imports) to guarantee lossless offline Web-to-Desktop migration across all 19 tables.
4. **Sync Safety on Desktop:** `NexusSyncEngine` keeps its single-flight lock, `recoverStuckSyncingChanges()`, coalesced outbox (`sync_changes`), and conflict preservation (`sync_conflicts`). Desktop adds `onCloseRequested` graceful flush so edits made right before closing the window are persisted and queued cleanly.

---

## 8. Exact Affected Files & New Module Map

### New Files (Future Phases)

| Path | Phase | Purpose |
| :--- | :--- | :--- |
| `src/platform/types.ts` | Phase 1 | Platform adapter interfaces |
| `src/platform/index.ts` | Phase 1 | Runtime selector (`web` / `android` / `desktop`) |
| `src/platform/web/*` | Phase 1–3 | Web/PWA implementations |
| `src/platform/android/*` | Phase 1–3 | Capacitor wrappers delegating to `capacitor.service.ts` |
| `src/platform/desktop/*` | Phase 1–3 | Tauri 2 IPC & plugin adapters |
| `src-tauri/Cargo.toml` | Phase 1 | Rust crate manifest (`tauri` v2, plugins, `keyring`) |
| `src-tauri/tauri.conf.json` | Phase 1 | Bundle ID, CSP, window config, build hooks |
| `src-tauri/capabilities/default.json` | Phase 1 | Least-privilege Tauri 2 permissions |
| `src-tauri/src/main.rs`, `src-tauri/src/lib.rs` | Phase 1–3 | App bootstrap, single-instance, loopback OAuth, keyring |

### Existing Files Requiring Targeted Updates

| Existing File | Reason for Change | Phase |
| :--- | :--- | :--- |
| `package.json` | Add `@tauri-apps/cli`, `@tauri-apps/api`, Tauri plugins, `tauri:*` scripts | Phase 1 |
| `src/main.tsx` | Gate `navigator.serviceWorker.register('/sw.js')` via `platform.lifecycle` | Phase 1 |
| `src/app/providers/AppProviders.tsx` | Route native boot hooks through `platform` adapter | Phase 1 |
| `src/services/auth/supabase-auth.service.ts` | Add desktop loopback OAuth flow alongside Web & Capacitor | Phase 2 |
| `src/services/google-drive/google-drive.service.ts` | Accept dynamic `redirectUri` for desktop loopback | Phase 2 |
| `src/stores/useDriveStore.ts` | Open Drive OAuth via `platform.auth` & await loopback | Phase 2 |
| `src/services/google-calendar/google-calendar.service.ts` | Already accepts `redirectUri`; integrate desktop flow | Phase 2 |
| `src/stores/useGoogleCalendarStore.ts` | Open Calendar OAuth via `platform.auth` & await loopback | Phase 2 |
| `supabase/functions/google-drive-oauth/index.ts` | Allow `127.0.0.1:<port>` loopback in `resolveRedirectUri()` | Phase 2 |
| `supabase/functions/google-calendar-oauth/index.ts` | Allow `127.0.0.1:<port>` loopback in `resolveRedirectUri()` | Phase 2 |
| `src/utils/notifications.ts` | Delegate notification permission & display to `platform.notifications` | Phase 3 |
| `src/services/storage/backup.service.ts` | Use `platform.filesystem.saveFile()`; add Backup Schema v2 in Phase 4 | Phase 3–4 |
| `src/services/storage/importExport.service.ts` | Replace `<a download>` `triggerDownload()` with `platform.filesystem` | Phase 3 |
| `src/features/calendar/utils/icsCalendar.ts` | Replace `triggerIcsDownload()` with `platform.filesystem` | Phase 3 |
| `src/features/notes/components/MarkdownPreview.tsx` | Replace attachment `<a download>` & external links with `platform` adapters | Phase 3 |
| `src/features/notes/components/NotesExplorer.tsx` | Replace `webkitdirectory` folder import with `platform.filesystem.pickDirectory()` on Desktop | Phase 3 |
| `src/services/geminiService.ts` | Support async OS keychain lookup via `platform.secrets` | Phase 3 |
| `src/services/sync/syncEngine.ts` | Hook desktop `onBeforeClose` flush cleanly | Phase 3 |
| `index.html` / `src/styles/` | Bundle local `@fontsource` fonts for offline editorial typography | Phase 4 |
