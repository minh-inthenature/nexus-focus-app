# Nexus Desktop Setup & Phase 1 Notes

> **Current Phase:** Phase 1 — Tauri Desktop Foundation (`nexus@2.1.0`)  
> **Primary Targets:** Windows (x64, WebView2 Evergreen) and Linux (x64, WebKitGTK 4.1)

---

## 1. Prerequisites

### Shared (All Platforms)
- **Node.js:** `>= 20` (verified on `v26.13.1` / `npm 11.20.0`)
- **Rust Toolchain:** `rustc` & `cargo` (stable, edition `2021` via [rustup](https://rustup.rs/))

### Windows
- Microsoft Visual Studio C++ Build Tools (Desktop development with C++ workload)
- Microsoft Edge WebView2 Runtime (preinstalled on Windows 11; Evergreen bootstrapper configured in `src-tauri/tauri.conf.json`)

### Linux (Ubuntu / Debian)
```bash
sudo apt-get update
sudo apt-get install -y \
  libwebkit2gtk-4.1-dev \
  build-essential \
  curl \
  wget \
  file \
  libxdo-dev \
  libssl-dev \
  libayatana-appindicator3-dev \
  librsvg2-dev
```

---

## 2. Development & Build Commands

| Command | Purpose |
| :--- | :--- |
| `npm install` | Install frontend + `@tauri-apps/cli`, `@tauri-apps/api`, `@tauri-apps/plugin-opener` |
| `npm run tauri:dev` | Start Vite (`http://localhost:5173`) and launch the Tauri 2 desktop window |
| `npm run tauri:build` | Build Vite `dist/` and compile native installers (`nsis`/`msi` on Windows, `deb`/`appimage` on Linux) |
| `npm run tauri:icon` | Regenerate `src-tauri/icons/*` from `public/apple-touch-icon.png` |
| `cargo test --manifest-path src-tauri/Cargo.toml` | Run Rust unit tests for WebView navigation and external scheme validation |
| `npm run typecheck && npm test && npm run build` | Verify TypeScript, Vitest, and Web production bundle |
| `npm run cap:sync` | Verify Capacitor Android bundle compatibility |

---

## 3. What Was Implemented in Phase 1

- **Tauri 2 Shell (`src-tauri/`):**
  - [Cargo.toml](file:///d:/Project/Dagon/src-tauri/Cargo.toml): `tauri` v2, `tauri-plugin-opener` v2, `tauri-plugin-single-instance` v2 (desktop cfg), `url` v2.
  - [tauri.conf.json](file:///d:/Project/Dagon/src-tauri/tauri.conf.json): Locked `identifier` (`com.minh.nexus`), `useHttpsScheme: false`, `1280x820` (`960x640` min) window with `#0A0E0C` background, Vite dev/build integration, strict CSP (`worker-src 'self' blob:` for Monaco, `'wasm-unsafe-eval'` for `sql.js`), and Windows/Linux bundle targets.
  - [capabilities/default.json](file:///d:/Project/Dagon/src-tauri/capabilities/default.json): Least-privilege permissions (`core:default`, `core:window:allow-set-focus`, `opener:allow-open-url`).
  - [lib.rs](file:///d:/Project/Dagon/src-tauri/src/lib.rs): Single-instance window focus, Rust-level `on_navigation` origin guard (`http://tauri.localhost`, `tauri://localhost`, debug `localhost:5173`), and safe external scheme handoff (`http`, `https`, `mailto`).
  - `src-tauri/icons/*`: Generated from `public/apple-touch-icon.png`.
- **Platform Adapter Layer (`src/platform/`):**
  - [types.ts](file:///d:/Project/Dagon/src/platform/types.ts), [runtime.ts](file:///d:/Project/Dagon/src/platform/runtime.ts), [web.ts](file:///d:/Project/Dagon/src/platform/web.ts), [android.ts](file:///d:/Project/Dagon/src/platform/android.ts), [desktop.ts](file:///d:/Project/Dagon/src/platform/desktop.ts), [index.ts](file:///d:/Project/Dagon/src/platform/index.ts).
  - [main.tsx](file:///d:/Project/Dagon/src/main.tsx): Gates `/sw.js` registration to Web `PROD` only and attaches Desktop external link click interception.
  - [AppProviders.tsx](file:///d:/Project/Dagon/src/app/providers/AppProviders.tsx): Routes native status bar and OAuth listeners through `getPlatform()`.

---

## 4. Known Phase 1 Limitations (Scheduled for Phases 2–4)

1. **Google OAuth Flows (Phase 2):** Desktop runs cleanly in **Local Mode** (`Enter local workspace`), but Supabase Google Sign-In, Google Drive OAuth, and Google Calendar OAuth still require Phase 2's RFC 8252 `127.0.0.1:<port>` loopback listener + Edge Function `resolveRedirectUri()` update.
2. **Native File Save/Import Dialogs (Phase 3):** Backup `.zip`, `.md`/`.ics` exports, attachment downloads, and `webkitdirectory` folder imports still use browser `<a download>` / `<input>` behavior until Phase 3 wires `tauri-plugin-dialog` + `tauri-plugin-fs`.
3. **OS Notifications & Keychain (Phase 3):** Notifications (`window.Notification`) and Gemini API key storage (`localStorage`) retain Web behavior until Phase 3 integrates `tauri-plugin-notification` and OS keyring storage.
4. **Offline Fonts & Backup v2 (Phase 4):** `index.html` still links Google Fonts externally when online, and Backup v1 covers 5 tables (`folders`, `notes`, `attachments`, `tasks`, `calendar_events`).
