# Nexus Release Notes — v2.2.2

## Summary

Patch release improving Desktop notification permissions and removing the unnecessary browser notification prompt inside the Tauri desktop app.

## Bug Fixes & UX Improvements

- **Suppressed Browser Notification Prompt on Desktop (`NotificationPromptBanner.tsx`):** Desktop (Tauri) uses native OS notifications managed in Settings rather than browser site permissions. Previously, the synchronous permission check always returned `'default'` on Desktop, causing the browser prompt banner to appear persistently.
- **Native Desktop Notification Copy (`SettingsPage.tsx`):** Updated the **Notifications** section copy on Desktop to refer to **Desktop notifications** and **OS notification settings** while preserving browser copy on Web and Android.

---

# Nexus Release Notes — v2.2.1

## Summary

Patch release fixing Cloud Workspace Google Sign-In in GitHub-built desktop installers (`Windows` and `Ubuntu`).

## Bug Fixes

- **Desktop CI Environment Configuration (`.github/workflows/desktop-release.yml`):** Passed `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_GOOGLE_CLIENT_ID` from GitHub Actions secrets into `tauri-apps/tauri-action@v0` so release installers ship with Cloud Workspace sign-in enabled.
- Added a pre-build fail-fast guard to prevent future desktop release builds from succeeding with missing client-side OAuth/Supabase environment variables.

---

# Nexus Release Notes — v2.2.0

## Summary

Nexus `v2.2.0` adds the shared **Visual Folder Explorer** across Web and Desktop, introduces **Unified Hybrid Storage & Local File Management** for Nexus Desktop (Windows & Linux), includes an offline **PDF viewer**, and fixes desktop Google Sign-In issues while preserving full upgrade compatibility (`com.minh.nexus` on Desktop, `com.minh.vault` on Android, `nexus_db` schema, sync engine, and independent Local Workspaces unchanged).

---

## New Features

- **Visual Folder Explorer (`src/features/notes/components/VaultFolderExplorer.tsx`):** Replaces the empty editor placeholder when no note is selected across both desktop-sized Web and native Desktop.
  - Responsive folder **Grid** and **List** views (preference persisted) with item counts and files shown separately below folders.
  - Unlimited nested folder navigation, clickable drag-drop breadcrumbs (`Vault / Folder / Subfolder`), and back navigation.
  - Local in-folder search (preserves Global Search `Ctrl+K`), sorting by **Name** or **Modified** date (`asc` / `desc`), and empty states for empty vaults, empty folders, and no search matches.
  - Drag-and-drop moves onto folder cards and breadcrumbs, plus folder/note context menus and inline rename.
- **Unified Hybrid Storage & Local Asset Library (Desktop):** Extends Cloud Workspace with a device-local asset library (`src-tauri/src/local_assets.rs`, `src/stores/useLocalAssetsStore.ts`).
  - **Cloud Synced:** Markdown/plain-text/code/canvas notes, tasks, calendar, habits, skills, and focus sessions continue syncing via Dexie/Supabase.
  - **Local Only:** Images, screenshots, PDFs, Office docs, datasets, archives, model weights, and general binaries stay directly on disk and are never automatically uploaded to Supabase or Google Drive.
  - **Hybrid References:** Cloud notes reference local files via portable `nexus-asset://<id>` URIs without embedding Base64 blobs or machine-specific absolute paths.
  - Unified explorer displays cloud notes and local files in the same logical folder with `All` / `Cloud` / `Local` filtering, lazy image thumbnails, `Local` and `Missing` indicators, smart import auto-routing, OS file drag-and-drop, and safe external-app opening (executable extensions blocked).
- **Clipboard Image Paste (`Ctrl+V`):** Pasting screenshots/images into Markdown notes on Desktop Cloud Workspace saves the binary image locally under `clipboard/YYYY-MM/`, inserts a portable `![name](nexus-asset://<id>)` reference, and renders inline on the current device. Devices without the local file display a non-breaking placeholder (with manual **Relink** on Desktop).
- **Lazy-Loaded Offline PDF Viewer (`pdfjs-dist`):** Integrated 100% offline PDF reader code-split into a lazy chunk (`LocalPdfViewer-*.js`) with bundled local worker, page navigation, zoom, embedded text search, and persisted last-viewed page per asset.
- **Integrated File Preview Modal (`LocalAssetViewerModal.tsx`):** Zoomable image preview, offline PDF viewer, bounded UTF-8 text preview (5 MB cap), and safe external-app handoff for unsupported binaries.
- **Storage Management Settings (`Settings -> Storage Management`):** Displays the local asset directory (change / open in file manager), storage usage, missing-file verification & per-file relinking, default file storage policies, cloud sync ownership notice, local asset directory backup, and opt-in combined `.zip` export (`workspace-notes.json` + local assets + manifest).

## UI Improvements

- Added a **Back to folder** button in the editor top bar showing the containing folder name (or `Vault`) and restoring the previous folder on return.
- Synchronized the active folder between the collapsible Vault sidebar (`FolderTree`) and the main Visual Folder Explorer, highlighting the active folder and allowing the `Vault` title to jump back to root overview.
- Removed the `GraduationCap` icon and `"Link to Skill"` hover/context-menu action from the Notes/Vault folder tree to reclaim horizontal space for folder names. Underlying `skill_id` relationships, passive dot indicator, database schema, and the Skills module remain intact.
- Long folder names in the Vault tree now truncate with an ellipsis (`title` tooltip shows the full name on hover).

## Bug Fixes

- Added `"opener:allow-default-urls"` to `src-tauri/capabilities/default.json` so Desktop Google OAuth properly opens `https://` sign-in URLs in the system browser.
- Preserved non-`Error` string rejections from Tauri IPC in `src/platform/desktop.ts` and `src/stores/useAuthStore.ts` instead of masking them as `"Google sign-in failed."`.
- Fixed **Sign in with Google** in Settings silently redirecting back to Home when inside a Desktop Local Workspace (`SettingsPage.tsx` now switches out of the local workspace before navigating to `/login`).

## Storage & Portability Improvements

- Device-local asset registry persisted separately per `${workspaceMode}:${accountId ?? 'offline'}` scope (strictly isolated across accounts and workspaces; zero writes to Supabase or Dexie sync outbox).
- Portable `.nexus-assets/manifest.json` written atomically inside the asset directory with forward-slash relative paths so libraries can be moved across drives or between Windows and Ubuntu without losing asset IDs.
- Strict Rust relative-path validation preventing path traversal (`..`), absolute paths, drive prefixes, and null bytes, plus symlink skipping during scans and backups.

## Upgrade Compatibility

- Preserves application identifiers (`com.minh.nexus` on Desktop, `com.minh.vault` on Android), installation paths, IndexedDB databases (`nexus_db`), cloud sync state, local workspaces, local asset directories, user settings, and existing notes/attachments.

## Known Limitations

- Windows desktop binaries are currently unsigned (SmartScreen prompt may appear on first install).
- Local binary assets are intentionally not synchronized across devices; Web/Android and other Desktop devices show a clear placeholder where local files are unavailable.
- PDF text search searches embedded text layers only (scanned image-only PDFs without OCR are not searchable).
- Existing `npm audit` upstream advisories via `remark-math`/`rehype-katex` remain unchanged.

---

# Nexus Release Notes — v2.1.0 Desktop Extension (Release Candidate)

## Desktop Extension Summary (Phases 0–5)

Nexus `v2.1.0` extends the existing Web/PWA and Capacitor Android application to **Windows (`WebView2`)** and **Linux (`WebKitGTK 4.1`)** via **Tauri 2** while preserving `nexus_db` v9, `NexusSyncEngine`, and the remote MCP server:

- **Shared-Core Platform Layer (`src/platform/`):** Type-safe runtime detection (`web`, `android`, `desktop`), Service Worker gating (Web-only), and safe external URL handling via `tauri-plugin-opener` + Rust `on_navigation` origin guards.
- **Desktop Auth & Sync:** RFC 8252 `127.0.0.1` loopback OAuth (`oauth_loopback.rs`) with Edge Function loopback allowlists for Supabase Sign-In, Google Drive, and Google Calendar; multi-account IndexedDB isolation (`accountIsolation.service.ts`); OS sleep/resume detection and bounded `flushBeforeClose`.
- **Native Desktop Experience:** System tray (`Show/Hide`, `New Quick Note`, `Focus Timer`, live `Sync` status, explicit `Quit`), global shortcuts with OS conflict detection, category-aware native notifications (`tasks`, `calendar`, `focus`, `habits`, `syncErrors`), persistent window state, optional startup launch, lightweight `/quick-note` window sharing `nexus_db`, and Desktop-only Settings.
- **Desktop-Exclusive Local Capabilities:** Native OS file/folder import & export dialogs, attachment viewing in system apps (blocking executables), opt-in local C/C++/Python execution in isolated temp directories (no shell interpolation), scheduled local ZIP backups with pre-write integrity verification & `retention >= 1`, and VS Code / file manager project opening.
- **Quality & Release Automation:** Deterministic `Date` clock pinning for `mcp-server/tests/readTools.test.ts`, expanded `vite.config.ts` vendor chunking (`vendor-codemirror`, `vendor-supabase`), automated performance benchmark suite, and `.github/workflows/desktop-release.yml` (manual approval + `SHA256SUMS.txt` draft release).

> **Release Gate Status:** Pending Rust CI build (`windows-latest`, `ubuntu-22.04`) and live Windows/Linux installer + OAuth QA. See [docs/desktop/RELEASE_REPORT.md](docs/desktop/RELEASE_REPORT.md).

---

# Nexus Release Notes — v1.0.0 (Phases 0–8)

## Summary

Nexus v1.0.0 completes the 8-phase roadmap for a minimalist, desktop-first, local-first personal productivity and knowledge management web application unifying **Notes**, **Calendar**, and **Tasks**.

---

## Features Included

- **Unified Home Dashboard (`/`)**: Local-time greeting, live today overview metrics, chronological Today's Schedule, capped Task Overview (`Overdue`, `Due today`, `Upcoming`, `Recently completed`), Upcoming 7-day Events, Recent Notes, derived Recent Activity feed, Quick Actions, and persistent section show/hide + reordering.
- **Markdown Knowledge Base (`/notes`)**: CodeMirror 6 editor with GFM + KaTeX math preview, collapsible nested folders, `#tags`, `[[wiki-links]]` with ambiguity resolution & rename rewrites, backlinks, favorites, Daily Notes, IndexedDB attachments, single-note & ZIP vault export/import, and inline `Linked Tasks` / `Linked Events` panels.
- **Task Management (`/tasks`)**: Quick add & modal editor, statuses, priorities, start/due date validation, tags/categories, preset & search filters, List / Board (Kanban) / Schedule views, and bidirectional Note & Calendar linking.
- **Calendar Management (`/calendar`)**: Month, Week (overlap-safe columns), Day, and Agenda views, timed & timezone-neutral all-day events, category accents, multi-criteria filtering, `CalendarProvider` abstraction, and integrated Task due-date visibility & Note links.
- **Offline Global Search (`Ctrl+K` / `Cmd+K`)**: Instant offline debounced search across Note titles/content/tags, Task titles/descriptions, Calendar event titles/descriptions/locations, and workspace commands with highlighted match snippets.
- **Hybrid Synchronization**: Transactional Dexie (`nexus_db` v5) outbox coalescing, crash recovery, deletion tombstones, conflict detection & 3-way resolution UI (`Keep local`, `Keep remote`, `Keep both`), Supabase Postgres RLS for Tasks, Calendar Events, and sync metadata, and Edge Function–proxied Google Drive storage (`drive.file`).

---

## Phase 8 Security, Data Integrity & Performance Improvements

- **Portable Backup & Recovery (`Settings -> Data Backup & Recovery`)**: Full `.zip` export (`manifest.json` + portable `notes/` + `attachments/` + `data/*.json` + UI settings, zero credentials) and validated `merge`/`replace` restore requiring explicit confirmation.
- **Upload & Markdown Hardening**: Local attachment size (`<= 10 MB`), empty-file, directory-traversal filename sanitization, and executable/HTML MIME/extension rejection matching backend limits, plus safe URI decoding guards in Markdown preview and importer.
- **Performance Optimization**: Route-based lazy loading for Notes, Calendar, Tasks, Settings, Auth/Login, and manual Vite chunking separating initial app shell (`index` `~75 kB` gzip) from lazy-loaded CodeMirror 6 and Markdown/KaTeX chunks.
- **PWA Offline Shell & Vercel Config**: Added `public/manifest.webmanifest`, monochrome SVG icons, safe Service Worker (`public/sw.js` caching static shell only and strictly bypassing cross-origin APIs and `/auth/*`), and `vercel.json` with SPA rewrites and security headers.

---

## Architectural Decisions & Known Limitations

- **Local-First Boundaries**: Core Notes, Tasks, Calendar, Global Search, and Backup Export/Restore work completely offline. Google Sign-In, Google Drive operations, and multi-device Supabase sync require network connectivity and provisioned `.env.local` + Supabase Edge Function credentials.
- **Deferred Beyond v1.0.0**: Recurring calendar rules (`RRULE`), Google Calendar two-way sync, team/collaborative sharing, AI features, and cross-device syncing of device-local UI preferences (`nexus-theme`, dashboard section order).
- **Dependency Advisory Note**: `npm audit --omit=dev` flags 4 upstream low-severity `katex` advisory notices via `remark-math`/`rehype-katex` (`katex <= 0.18.1` vs direct `katex` `^0.19.1`; resolving requires breaking downgrades suggested by `npm audit`). `MarkdownPreview` avoids raw HTML injection and `dangerouslySetInnerHTML`.
- **Live Cloud QA Pending Environment Credentials**: Hosted Supabase two-user RLS isolation and live Preview/Production Vercel deployment require real project credentials and manual provisioning via `DEPLOYMENT.md`.
