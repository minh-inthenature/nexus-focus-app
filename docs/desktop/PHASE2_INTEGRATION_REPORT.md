# Nexus Desktop Phase 2 — Data, Authentication & Synchronization Report

> **Baseline:** `nexus@2.1.0` | **Database:** Dexie `nexus_db` v9 (19 tables) | **Sync Engine:** `NexusSyncEngine`

---

## 1. Architecture & Persistence Verification

- **Dexie & IndexedDB Continuity:** `nexus_db` v9 ([db.ts](file:///d:/Project/Dagon/src/services/storage/db.ts)) and all 19 object stores remain untouched. Desktop WebViews (`http://tauri.localhost` on Windows WebView2, `tauri://localhost` on Linux WebKitGTK 4.1) maintain isolated local IndexedDB storage independent of any browser profile.
- **Browser-to-Desktop Data Migration:**
  1. **Cloud-First Sync (Recommended):** Signing in with the same Google account on Desktop pulls folders, notes, Drive mappings, attachments, tasks, calendar events, habits, habit logs, focus sessions, skills, and skill topics automatically.
  2. **Offline / Local Mode Backup Restore:** Users export a `.zip` backup on Web (`Settings -> Data & Backup -> Export Backup`) via [backup.service.ts](file:///d:/Project/Dagon/src/services/storage/backup.service.ts) and import it into Nexus Desktop (`merge` or `replace`).
- **Sync Engine Preservation:** Transactional outbox (`sync_changes`), coalescing (`computeCoalescedOperation`), conflict snapshots (`sync_conflicts`), crash recovery (`recoverStuckSyncingChanges`), single-flight locking, exponential backoff, Drive sync, and Google Calendar two-way sync were preserved without architectural replacement.

---

## 2. Authentication & Security Changes

- **Rust Loopback OAuth ([oauth_loopback.rs](file:///d:/Project/Dagon/src-tauri/src/oauth_loopback.rs)):** Binds exclusively to `127.0.0.1:0` (ephemeral port), validates callback paths strictly against `/auth/callback`, `/auth/google-drive/callback`, and `/auth/google-calendar/callback`, emits a single-use `"oauth-loopback-callback"` event, focuses `"main"`, and closes the listener immediately.
- **Edge Function Allowlists ([google-drive-oauth](file:///d:/Project/Dagon/supabase/functions/google-drive-oauth/index.ts), [google-calendar-oauth](file:///d:/Project/Dagon/supabase/functions/google-calendar-oauth/index.ts)):** Updated `resolveRedirectUri()` to accept strict `http://(127.0.0.1|localhost):<1..65535>/auth/.../callback` URIs before falling back to `GOOGLE_*_REDIRECT_URI` secrets.
- **Zero Embedded Secrets:** `GOOGLE_CLIENT_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, and `DRIVE_TOKEN_ENCRYPTION_KEY` remain exclusively on Supabase Edge Functions.
- **Multi-Account Isolation ([accountIsolation.service.ts](file:///d:/Project/Dagon/src/services/storage/accountIsolation.service.ts)):** Persists `active_user_id` inside existing `db.sync_meta`. Switching from User A to User B atomically clears all 19 IndexedDB tables and refreshes all 6 Zustand feature stores inside [AppProviders.tsx](file:///d:/Project/Dagon/src/app/providers/AppProviders.tsx) before any sync runs.
- **Lifecycle Hardening ([syncEngine.ts](file:///d:/Project/Dagon/src/services/sync/syncEngine.ts), [desktop.ts](file:///d:/Project/Dagon/src/platform/desktop.ts)):** Added OS sleep/resume detection in the periodic heartbeat and `flushBeforeClose(2000)` hooked into Tauri `onCloseRequested`.

---

## 3. Mandatory Scenario Verification Results

All 9 mandatory scenarios plus Desktop loopback OAuth and `flushBeforeClose` were automated in [desktopPhase2Integration.test.ts](file:///d:/Project/Dagon/src/services/sync/__tests__/desktopPhase2Integration.test.ts) using Vitest with mocked Tauri/Supabase/Dexie transport boundaries where browser IndexedDB or live OS sockets are absent in Node:

| # | Scenario | Verification Status | Evidence / Mechanism |
| :--- | :--- | :--- | :--- |
| **1** | Offline note on Desktop -> sync to Web | **Verified (Unit/Integration)** | `computeCoalescedOperation` + `buildSyncPlan` (`push_cloud_note` -> `pull_remote_cloud_note`) |
| **2** | Simultaneous Desktop & Android edit | **Verified (Unit/Integration)** | `buildSyncPlan` emits `record_conflict` (`both_modified`) without silent overwrite |
| **3** | Recurring calendar events create/modify | **Verified (Unit/Integration)** | `expandRecurringEventsForWindow` (`RRULE` + `EXDATE`) + `planGoogleCalendarTwoWaySync` |
| **4** | Tasks, habits, skills & focus sync | **Verified (Unit/Integration)** | `buildSyncPlan` (`push_task`), `habitLogEntityId`, UUID links |
| **5** | Mid-sync crash / termination recovery | **Verified (Unit/Integration)** | `recoverStuckSyncingChanges()` resets `'syncing'` -> `'pending'` |
| **6** | Expired auth token & `invalid_grant` | **Verified (Unit/Integration)** | Silent `refreshSession()`, local sign-out preserves `db.notes` |
| **7** | Google Drive + Cloud Notes coexistence | **Verified (Unit/Integration)** | Clean no-op convergence on matching UUID + checksum + revision |
| **8** | Multi-account isolation (User A -> User B) | **Verified (Unit/Integration)** | `ensureAccountIsolation` clears all 19 tables atomically on account switch |
| **9** | Backup ZIP import & restore | **Verified (Unit/Integration)** | `buildFullBackupZipBlob` -> `inspectBackupArchive` round-trip |

---

## 4. Unresolved Edge Cases & External Prerequisites

1. **Backup v1 Table Coverage (Deferred to Phase 4):** `NEXUS_BACKUP_SCHEMA_VERSION = 1` in [backup.service.ts](file:///d:/Project/Dagon/src/services/storage/backup.service.ts) exports/restores `folders`, `notes`, `attachments`, `tasks`, and `calendar_events`, omitting `habits`, `habit_logs`, `focus_sessions`, `skills`, and `skill_topics` during offline Local Mode migration (these sync cleanly when signed in via Supabase).
2. **External OAuth Provider Registration Required:** Before live Desktop OAuth testing in Phase 2/3 QA:
   - Register `http://127.0.0.1/auth/callback` (and `http://localhost/auth/callback`) in **Supabase Dashboard -> Authentication -> URL Configuration -> Redirect URLs**.
   - Ensure the **Google Cloud Console OAuth 2.0 Client** allows loopback redirect URIs for Drive & Calendar (note: Google treats `Web application` OAuth clients strictly for exact redirect URI port matching unless configured as a `Desktop app` client or matching ports, so verify whether Google Cloud requires a dedicated Desktop OAuth client or dynamic port support on the Edge Function).
   - Deploy updated `google-drive-oauth` and `google-calendar-oauth` Supabase Edge Functions.
3. **Rust / Live Desktop Binary Untested Locally:** Because `rustc`/`cargo` are not installed on this Windows host, `cargo test` (including `oauth_loopback::tests::handles_single_use_loopback_http_round_trip`) and live system-browser OAuth round-trips on Windows/Linux must be executed on a Rust-enabled build host.
