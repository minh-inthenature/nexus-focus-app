# Nexus Desktop Compatibility Matrix

> **Audit Scope:** All frontend subsystems, editors, workers, WASM modules, browser APIs, cloud integrations, and backend services verified against `nexus@2.1.0`.  
> **Desktop Engines Evaluated:** Tauri 2 on Windows (`WebView2` / Chromium) and Linux (`WebKitGTK 4.1`).

---

## Status Legend

- **Compatible:** Works identically with zero code changes.
- **Compatible w/ Config:** Works natively once Tauri CSP, Vite config, or Linux runtime flags are configured.
- **Requires Adapter:** Needs `src/platform/` abstraction (`tauri-plugin-*` or Rust IPC) for Desktop parity.
- **Disable on Desktop:** Web-only PWA behavior that must be gated off in Tauri.

---

## 1. Core Application & Storage Matrix

| Subsystem | Source Files | Web/PWA | Android (Capacitor) | Windows (WebView2) | Linux (WebKitGTK 4.1) | Notes & Required Action |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **React 19 + TypeScript + Tailwind 4** | `package.json`, `src/app/App.tsx` | Compatible | Compatible | Compatible | Compatible | Standard DOM/CSS; verify Tailwind v4 `@layer` support in WebKitGTK 4.1 (supported in modern WebKit 2.40+). |
| **React Router 7 (`createBrowserRouter`)** | `src/app/router.tsx` | Compatible | Compatible | Compatible | Compatible | Uses History API; Tauri serves `index.html` fallback for SPA routes. |
| **Zustand 5 Stores** | `src/stores/*`, `src/features/*/stores/*` | Compatible | Compatible | Compatible | Compatible | Pure in-memory state + `localStorage` persistence where used. |
| **Dexie.js 4 (`nexus_db` v9, 19 tables)** | `src/services/storage/db.ts` | Compatible | Compatible | Compatible w/ Config | Compatible w/ Config | IndexedDB persists across restarts as long as `identifier` in `tauri.conf.json` is locked permanently (`http://tauri.localhost` on Win, `tauri://localhost` on Linux). |
| **IndexedDB Binary `Blob` Attachments (`<=10 MB`)** | `src/services/storage/attachment.service.ts`, `db.ts` | Compatible | Compatible | Compatible | Compatible w/ Config | WebView2 stores Blobs natively; WebKitGTK supports IndexedDB Blobs but should be smoke-tested for 10 MB attachment round-trips. |
| **Hybrid Sync Engine (`NexusSyncEngine`)** | `src/services/sync/syncEngine.ts` | Compatible | Compatible | Requires Adapter | Requires Adapter | `online`/`offline`/`visibilitychange`/timers work, but needs Desktop `onCloseRequested` flush to avoid mid-flight writes on app quit. |

---

## 2. Editors, Workers, WASM & Media Matrix

| Subsystem | Source Files | Web/PWA | Android (Capacitor) | Windows (WebView2) | Linux (WebKitGTK 4.1) | Notes & Required Action |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **CodeMirror 6 (Markdown & Text)** | `src/features/notes/components/MarkdownEditor.tsx`, `TextNoteEditor.tsx` | Compatible | Compatible | Compatible | Compatible | Pure JS/DOM; no Web Workers or WASM. |
| **Monaco Editor (`0.58.0`) + `?worker`** | `src/features/notes/components/CodeNoteEditor.tsx` (L16–66) | Compatible | Compatible | Compatible w/ Config | Compatible w/ Config | Uses local bundled `loader.config({ monaco })` (zero CDN) + Vite `?worker` (`editorWorker`, `tsWorker`). Requires CSP `worker-src 'self' blob:`. Verify `tsWorker` instantiation on WebKitGTK `tauri://localhost`. |
| **Excalidraw (`0.18.1`)** | `CanvasNoteEditor.tsx`, `ExcalidrawModal.tsx`, `SkillMindmapWidget.tsx` | Compatible | Compatible | Compatible w/ Config | Compatible w/ Config | Canvas rendering & bundled fonts work; however, `UIOptions.canvasActions.saveAsImage: true` triggers browser blob download which can fail silently on WebKitGTK unless intercepted or bridged. |
| **KaTeX (`0.16.47`)** | `MarkdownPreview.tsx`, `package.json` | Compatible | Compatible | Compatible | Compatible w/ Config | Local `.woff2`/`.woff`/`.ttf` fonts bundled in `dist/assets/`; CSP must allow `style-src 'self' 'unsafe-inline'` and `font-src 'self' data:`. |
| **`sql.js` (`1.17.0`) WebAssembly** | `src/features/notes/utils/sqlRunner.ts` (L28–34) | Compatible | Compatible | Compatible w/ Config | Compatible w/ Config | Loads `sql.js/dist/sql-wasm-browser.wasm?url` via Vite asset URL. Requires CSP `script-src 'self' 'wasm-unsafe-eval'`. Note: `public/sql-wasm.wasm` is an unused duplicate and can be audited for cleanup later. |
| **C/C++ Remote Runner (Wandbox)** | `src/features/notes/utils/codeRunner.ts` | Compatible | Compatible | Compatible w/ Config | Compatible w/ Config | Uses `fetch('https://wandbox.org/api/compile.json')`. CSP `connect-src` must include `https://wandbox.org` (or configured `VITE_WANDBOX_API_URL`). |
| **Web Audio API (`focusAudio.ts`)** | `src/features/focus/utils/focusAudio.ts` | Compatible | Compatible | Compatible | Compatible w/ Config | Synthesizes Rain/Forest/Brown noise offline via `AudioContext`. User gesture requirement matches browser rules; on Linux requires PulseAudio/PipeWire in target environment. |

---

## 3. Authentication, OAuth & Cloud Integrations Matrix

| Subsystem | Source Files | Web/PWA | Android (Capacitor) | Windows (WebView2) | Linux (WebKitGTK 4.1) | Notes & Required Action |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Supabase Auth (Google PKCE)** | `src/services/auth/supabase-auth.service.ts`, `supabase.client.ts` | Compatible | Compatible (Custom Tabs + `com.minh.vault://`) | Requires Adapter | Requires Adapter | Google blocks OAuth in embedded WebViews (`disallowed_useragent`). Desktop must open system browser + bind `127.0.0.1:<port>/auth/callback` loopback server. |
| **Google Drive OAuth** | `src/services/google-drive/google-drive.service.ts`, `src/stores/useDriveStore.ts`, `supabase/functions/google-drive-oauth/index.ts` | Compatible | Compatible (Web origin) | Requires Adapter | Requires Adapter | Currently calls `window.location.assign(authUrl)` with `${window.location.origin}/auth/google-drive/callback` AND Edge Function `resolveRedirectUri()` overrides `requested` whenever `GOOGLE_DRIVE_REDIRECT_URI` is set. Must use system browser + loopback + Edge Function allowlist. |
| **Google Calendar OAuth** | `src/services/google-calendar/google-calendar.service.ts`, `src/stores/useGoogleCalendarStore.ts`, `supabase/functions/google-calendar-oauth/index.ts` | Compatible | Compatible (Web origin) | Requires Adapter | Requires Adapter | Same blocker as Drive OAuth: `window.location.assign(authUrl)` + Edge Function `resolveRedirectUri()` ignoring loopback when `GOOGLE_CALENDAR_REDIRECT_URI` is set. |
| **Google Drive & Calendar API Proxy** | `google-drive.service.ts`, `google-calendar.service.ts` | Compatible | Compatible | Compatible w/ Config | Compatible w/ Config | Pure `fetch()` to `https://<project>.supabase.co/functions/v1/*` with `Authorization` + `apikey` headers. Requires `connect-src https://*.supabase.co`. |
| **Gemini AI BYOK Integration** | `src/services/geminiService.ts` | Compatible | Compatible | Requires Adapter | Requires Adapter | Direct `fetch` to `https://generativelanguage.googleapis.com` works with CSP `connect-src`, but `nexus_gemini_api_key` in `localStorage` should migrate to OS keyring via `platform.secrets`. |
| **Remote MCP Server (`mcp-server/`)** | `mcp-server/src/httpApp.ts`, `src/features/auth/OAuthConsentPage.tsx` | Compatible | N/A | Compatible | Compatible | Deployed independently on Vercel/Node against Supabase Postgres. No desktop changes needed; `/oauth/consent` stays on the Web deployment. |

---

## 4. Browser APIs, PWA & Native Capabilities Matrix

| Subsystem | Source Files | Web/PWA | Android (Capacitor) | Windows (WebView2) | Linux (WebKitGTK 4.1) | Notes & Required Action |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Service Worker (`public/sw.js`)** | `src/main.tsx` (L12–18), `public/sw.js` | Compatible | Disabled / Unused | Disable on Desktop | Disable on Desktop | Unnecessary inside Tauri bundled assets; can fail or cache stale chunks on custom protocols. Gate behind `platform.kind === 'web'`. |
| **Web Notifications & Scheduler** | `src/utils/notifications.ts`, `src/hooks/useNotificationScheduler.ts` | Compatible | Limited in WebView | Requires Adapter | Requires Adapter | `window.Notification` permission prompts are inconsistent in WebView2 and unsupported/blocked on WebKitGTK `tauri://`. Use `tauri-plugin-notification`. |
| **File Exports (`<a download>`)** | `backup.service.ts` (L314), `importExport.service.ts` (L38–47), `icsCalendar.ts` (L664), `MarkdownPreview.tsx` (L179) | Compatible | Compatible | Requires Adapter | Requires Adapter | `<a download="file">` on `blob:` URLs often fails silently or lacks save-location feedback in WebKitGTK. Replace with `platform.filesystem.saveFile()` (`tauri-plugin-dialog` + `tauri-plugin-fs`). |
| **File Inputs (`<input type="file">`)** | `NotesExplorer.tsx` (L540), `EditorToolbar.tsx` (L231), `DataBackupSection.tsx` (L185), `CalendarHeader.tsx` (L151), `QuickAiChatWidget.tsx` (L911) | Compatible | Compatible | Compatible w/ Config | Compatible w/ Config | Native OS file picker opens cleanly in both WebView2 and WebKitGTK; optionally enhance via `tauri-plugin-dialog` for native filters. |
| **Folder Import (`webkitdirectory`)** | `src/features/notes/components/NotesExplorer.tsx` (L549–551) | Compatible | Limited | Compatible | Requires Adapter | WebKitGTK `webkitdirectory` behavior varies by distro/GTK portal. Use `platform.filesystem.pickDirectory()` via `tauri-plugin-dialog` (`directory: true`) on Desktop. |
| **Clipboard API (`navigator.clipboard`)** | `CodeToolbar.tsx`, `MarkdownPreview.tsx`, `MarkdownEditor.tsx`, `TextNoteEditor.tsx`, `QuickAiChatWidget.tsx` | Compatible | Compatible | Compatible | Compatible w/ Config | Works in secure contexts (`http://tauri.localhost`, `tauri://localhost`); test read/write under Wayland/X11. |
| **External Links (`target="_blank"` / `href`)** | `MarkdownPreview.tsx`, `QuickChatMarkdown.tsx` | Compatible | Compatible | Requires Adapter | Requires Adapter | Clicking external links inside Tauri without interception can navigate the main app WebView off-origin. Intercept and call `tauri-plugin-opener`. |
| **Capacitor Plugins (`@capacitor/*`)** | `src/services/native/capacitor.service.ts` | No-op guarded | Compatible | No-op guarded | No-op guarded | Already guarded by `Capacitor.isNativePlatform()`; formally isolate inside `src/platform/android/` in Phase 1. |
| **Google Fonts (`index.html`)** | `index.html` (L15–25) | Compatible | Compatible | Compatible w/ Config | Compatible w/ Config | External `<link>` fails offline, falling back to system fonts. Phase 4 bundles local `@fontsource` WOFF2 assets so Desktop is 100% offline-faithful. |
