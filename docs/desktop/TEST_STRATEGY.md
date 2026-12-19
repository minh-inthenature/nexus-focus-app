# Nexus Desktop Test Strategy

> **Baseline:** 28 frontend Vitest suites (`src/**/__tests__/*.test.ts`) + 3 MCP server Vitest suites (`mcp-server/tests/*.test.ts`).  
> **Goal:** Preserve 100% Web, Android, and MCP test coverage while validating Windows (WebView2) and Linux (WebKitGTK 4.1) desktop behavior across every phase.

---

## 1. Test Pyramid & Layer Responsibilities

| Layer | Runner | Scope | Target Environment |
| :--- | :--- | :--- | :--- |
| **L1: Frontend & Platform Adapter Unit Tests** | `vitest run` | Pure TypeScript logic, Dexie repositories, `NexusSyncEngine`, `src/platform/` runtime detection & mocked adapters, Edge Function `resolveRedirectUri()` unit checks | Node / jsdom (every commit) |
| **L2: Rust IPC & Security Unit Tests** | `cargo test` (`src-tauri/`) | Loopback HTTP parser, path allowlist enforcement, single-use token shutdown, timeout handling, `AllowedSecretKey` validation, navigation URL scheme allowlist | Windows & Linux CI (every desktop PR) |
| **L3: Desktop WebView Integration / Smoke Tests** | Tauri WebDriver / Playwright / Manual QA checklist | Real WebView2 & WebKitGTK 4.1 rendering: Monaco workers, `sql.js` WASM, Excalidraw, KaTeX, IndexedDB persistence across restart, native file dialogs, notifications, loopback OAuth | `windows-latest` + `ubuntu-22.04` / `ubuntu-24.04` (`xvfb-run`) |
| **L4: Non-Regression Gates** | `npm run typecheck`, `npm run build`, `npm run cap:sync`, `mcp-server` Vitest | Ensures Web/PWA, Capacitor Android bundle sync, and Remote MCP server never regress | Every PR |

---

## 2. Detailed Test Suites & Scenarios

### 2.1 Platform Adapter & Web/Android Non-Regression (`vitest run`)

- **`src/platform/__tests__/platformDetection.test.ts` (New in Phase 1):**
  - Verifies `getPlatformKind()` returns `'desktop'` when `__TAURI_INTERNALS__` is present, `'android'` when `Capacitor.isNativePlatform()` is true, and `'web'` otherwise.
  - Verifies `registerServiceWorkerIfSupported()` calls `navigator.serviceWorker.register('/sw.js')` only in Web `PROD` and never on Desktop or Android.
- **Preserved Existing Suites:**
  - `src/__tests__/serviceWorker.test.ts`
  - `src/services/native/__tests__/capacitorAuth.test.ts`
  - `src/services/storage/__tests__/backupAndSecurity.test.ts`
  - `src/services/sync/__tests__/*.test.ts` (all 7 sync test suites)
  - `mcp-server/tests/*.test.ts` (`auth.test.ts`, `readTools.test.ts`, `writeToolsAndSync.test.ts`)

### 2.2 Rust IPC & Loopback OAuth Security Tests (`cargo test`)

- **Loopback Server (`oauth_loopback.rs`):**
  - Binds `127.0.0.1:0` (rejects `0.0.0.0` binding).
  - Rejects disallowed callback paths (e.g., `/evil`, `/../auth/callback`).
  - Parses `code`, `state`, `error`, and `error_description` query params accurately, including URL-encoded characters.
  - Shuts down listener immediately after handling one valid callback (second request fails/refused).
  - Respects `oauth_cancel_loopback` and TTL timeout without leaking sockets.
- **Secret Allowlist (`secrets.rs`):**
  - Rejects any key other than `gemini_api_key` at deserialization time.
  - Enforces payload size bounds (`<= 512` bytes).
- **Navigation Guard:**
  - Allows only app origin (`http://tauri.localhost`, `tauri://localhost`, or `http://localhost:5173` in dev); blocks `file://`, `javascript:`, `data:`, and external `https://` navigations inside the WebView (routing `http(s):`/`mailto:` to opener).

### 2.3 Edge Function OAuth Allowlist Tests

- Test `resolveRedirectUri(requested)` in `supabase/functions/google-drive-oauth/index.ts` and `supabase/functions/google-calendar-oauth/index.ts`:
  - Accepts `http://127.0.0.1:<port>/auth/google-drive/callback` (and `/auth/google-calendar/callback`) even when `GOOGLE_*_REDIRECT_URI` env var is set.
  - Rejects non-loopback `http://` hosts, mismatched paths, and `127.0.0.1` redirects without matching callback path, falling back or returning `400`/`500` as designed.

### 2.4 Desktop WebView Feature Verification Matrix (Windows WebView2 & Linux WebKitGTK 4.1)

| Test Case | Verification Steps | Expected Pass Criteria |
| :--- | :--- | :--- |
| **T-01: Cold Start & Local Mode** | Launch Desktop offline -> click "Enter local workspace" -> create folder + Markdown note | Renders cleanly with zero console errors; note persists after full app quit & relaunch (`nexus_db` v9 intact). |
| **T-02: Monaco + Workers** | Open a TypeScript/C++ Code Note (`CodeNoteEditor.tsx`) -> introduce a type error | Syntax highlighting, autocomplete, and `tsWorker` diagnostics appear (`CodeDiagnosticsSummary` updates); zero CSP `worker-src` errors. |
| **T-03: `sql.js` WASM Sandbox** | Open a SQL note -> execute `CREATE TABLE t(x INT); INSERT INTO t VALUES (42); SELECT * FROM t;` | `runSqlInSandbox()` loads `sql-wasm-browser.wasm` and renders `42` in `SqlOutputPanel` with zero CSP WASM errors. |
| **T-04: Excalidraw & KaTeX** | Open Canvas note + inline `ExcalidrawModal` + Markdown note with `$$E=mc^2$$` | Canvas draws/saves cleanly, KaTeX renders math symbols using local fonts, and `saveAsImage` triggers native Save dialog (Phase 3). |
| **T-05: Web Audio Focus Timer** | Start Focus timer with Rain/Forest/Brown soundscape (`focusAudio.ts`) | Audio plays smoothly without distortion and stops cleanly on pause/end. |
| **T-06: Desktop OAuth (3 Flows)** | Complete Supabase Google Sign-In, Google Drive Connect, and Google Calendar Connect | System browser opens, `127.0.0.1:<port>` receives callback, main window refocuses, and Drive `Nexus/` + Calendar sync succeed. |
| **T-07: Native File Export & Import** | Export Backup `.zip`, `.md`, `.ics`, attachment; import folder via `pickDirectory()` | Native OS save/open dialogs appear on both Windows and Linux; exported `.zip` passes `inspectBackupArchive()` and restores cleanly. |
| **T-08: Backup v1 -> v2 Migration** | Export Backup v1 from Web, import into Desktop; export Backup v2 with Habits/Focus/Skills and restore | Zero data loss across all 19 Dexie tables (`folders` through `skill_topics`). |
| **T-09: Offline-to-Online Sync & Close Flush** | Disconnect network -> edit note, task, habit, event -> close & reopen app -> reconnect | `recoverStuckSyncingChanges()` clears any interrupted entries; `NexusSyncEngine` syncs queued mutations cleanly on reconnect. |
| **T-10: Keychain Secret Storage** | Save Gemini API key in Settings -> inspect WebView DevTools `localStorage` -> restart app | Key is NOT in `localStorage`; AI chat continues authenticating via OS keyring (`gemini_api_key`). |
| **T-11: External Link Isolation** | Click `https://example.com` inside `MarkdownPreview` | Opens in OS default browser; Tauri main WebView remains on Nexus app URL. |
| **T-12: Single Instance Guard** | Launch Nexus binary a second time while first instance is running | Existing window focuses; no second process or IndexedDB lock error occurs. |

---

## 3. CI/CD Verification Matrix

| Pipeline Job | Runner | Commands | Trigger |
| :--- | :--- | :--- | :--- |
| **Frontend & MCP Checks** | `ubuntu-latest` | `npm ci && npm run typecheck && npm test && npm run build`; `cd mcp-server && npm ci && npm run typecheck && npm test` | Every PR |
| **Android Sync Check** | `ubuntu-latest` | `npx cap sync android` (dry/verify bundle sync) | PRs touching `src/` or `package.json` |
| **Windows Desktop Build & Test** | `windows-latest` | `npm ci && cargo test --manifest-path src-tauri/Cargo.toml && npx tauri build --bundles nsis` | Desktop PRs & Release tags |
| **Linux Desktop Build & Test** | `ubuntu-22.04` | Install `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`; `npm ci && cargo test --manifest-path src-tauri/Cargo.toml && xvfb-run -a npx tauri build --bundles deb,appimage` | Desktop PRs & Release tags |
| **Config Guard** | `ubuntu-latest` | Verify `src-tauri/tauri.conf.json` `identifier` and `useHttpsScheme` are unchanged and no `VITE_*` secret keys exist | Every PR |

---

## 4. Phase Gate & Release Acceptance Criteria

A Desktop release is **approved** only when all of the following hold:
1. All 28 frontend Vitest suites + 3 MCP server suites + all Rust `cargo test` suites pass at 100%.
2. Zero `console.error` / CSP violations across T-01 through T-12 on **both** Windows 11 (WebView2) and Ubuntu 22.04/24.04 (WebKitGTK 4.1).
3. In-place installer upgrade (vN -> vN+1) preserves existing `nexus_db` IndexedDB data on both Windows and Linux.
4. Security audit confirms zero embedded secrets in compiled binaries and `dist/`, strict CSP, and least-privilege `capabilities/default.json`.
