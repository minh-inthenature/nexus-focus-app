# Nexus Desktop Phase 3 — Native Desktop Features & Platform Limitations

> **Baseline:** `nexus@2.1.0` | **Tauri 2 Plugins:** `opener`, `single-instance`, `notification`, `global-shortcut`, `autostart`, `window-state`

---

## 1. Implemented Native Capabilities

### 1.1 System Tray ([tray.rs](file:///d:/Project/Dagon/src-tauri/src/tray.rs))
- **Menu Items:**
  - `Show / Hide Nexus` (also left-click on tray icon restores/focuses `"main"`).
  - `New Quick Note` (opens or focuses the `"quick-note"` window).
  - `Start Focus Timer` / `Pause Focus Timer` (live-updated from `useFocusStore` via `desktop_update_tray_state`).
  - `Sync: <status>` (disabled status line live-updated from `useSyncStore`: `Synced`, `Syncing…`, `Offline`, `X pending`, `Attention Needed`, `Local Mode`).
  - `Quit Nexus` (sets `is_quitting = true`, emits `"desktop-action"` `request_quit` so `syncEngine.flushBeforeClose(2000)` completes before calling `desktop_quit_app`).
- **Close vs. Quit Semantics:** Clicking the window close button hides `"main"` to the tray when `minimizeToTray` is enabled (`api.prevent_close(); window.hide()`). Selecting `Tray -> Quit Nexus` (or closing when `minimizeToTray` is disabled) flushes pending sync operations and exits the process cleanly.

### 1.2 Global Keyboard Shortcuts ([shortcuts.rs](file:///d:/Project/Dagon/src-tauri/src/shortcuts.rs), [useDesktopSettingsStore.ts](file:///d:/Project/Dagon/src/stores/useDesktopSettingsStore.ts))
- Configurable defaults:
  - Open / Focus Nexus: `CommandOrControl+Shift+N`
  - Open Quick Note: `CommandOrControl+Alt+N`
  - Start / Pause Focus Timer: `CommandOrControl+Shift+F`
  - Open Global Search: `CommandOrControl+Shift+K`
- Validates modifier/key syntax and intra-app duplicates client-side (`validateDesktopShortcuts`) and in Rust (`validate_shortcut_config`), and catches OS-level registration conflicts (`"Shortcut is already in use by the operating system or another application."`).

### 1.3 Native Notifications ([notifications.ts](file:///d:/Project/Dagon/src/utils/notifications.ts), [useNotificationScheduler.ts](file:///d:/Project/Dagon/src/hooks/useNotificationScheduler.ts))
- Supports 5 user-configurable categories (`tasks`, `calendar`, `focus`, `habits`, `syncErrors`) plus master permission/enable state.
- Uses `NOTIFIED_ITEMS_KEY` (`localStorage` 7-day TTL) to prevent duplicate notifications across 30s scheduler ticks and `visibilitychange` checks.
- Routes delivery through `@tauri-apps/plugin-notification` on Desktop while preserving Web `window.Notification` on browsers.

### 1.4 Window Management & Startup ([lib.rs](file:///d:/Project/Dagon/src-tauri/src/lib.rs))
- `tauri-plugin-window-state` persists size, position, maximize, and fullscreen state across restarts (denylisting `"quick-note"` so it always opens centered at `560x420`).
- `tauri-plugin-single-instance` restores/focuses `"main"` when launched again.
- `tauri-plugin-autostart` toggles OS login startup (Windows Registry Run key / Linux XDG `~/.config/autostart/*.desktop`).

### 1.5 Quick Note Window ([QuickNoteWindowPage.tsx](file:///d:/Project/Dagon/src/features/notes/QuickNoteWindowPage.tsx))
- Runs as a dedicated lightweight `/quick-note` window sharing the exact same Tauri origin and Dexie `nexus_db` IndexedDB database — zero separate note store.
- Supports offline note capture, configurable default folder (`quickNoteDefaultFolderId`), `Ctrl/Cmd+Enter` save & close, `Esc` dismiss, and immediate sync + main-window refresh via `desktop-action` (`quick_note_saved`) and `BroadcastChannel`.

### 1.6 Desktop Settings ([DesktopSettingsSection.tsx](file:///d:/Project/Dagon/src/features/settings/components/DesktopSettingsSection.tsx))
- Rendered inside [SettingsPage.tsx](file:///d:/Project/Dagon/src/features/settings/SettingsPage.tsx) **only when `getPlatform().runtime.isDesktop` is true** (completely hidden on Web and Android).

---

## 2. Scoped Tauri 2 Capabilities Audit ([capabilities/default.json](file:///d:/Project/Dagon/src-tauri/capabilities/default.json))

- Scoped exclusively to `"windows": ["main", "quick-note"]`.
- Grants only `core:default`, `core:window` show/hide/focus/unminimize/close/destroy/maximize/fullscreen, `opener:allow-open-url`, `notification:default`, `global-shortcut:default`, and `autostart` enable/disable/is-enabled. No unrestricted filesystem or shell execution permissions are granted.

---

## 3. Platform-Specific Limitations (Windows & Linux / Wayland)

| Area | Windows (WebView2) | Linux X11 | Linux Wayland |
| :--- | :--- | :--- | :--- |
| **System Tray** | Native Windows notification area icon & menu. | Requires `libayatana-appindicator3` / StatusNotifier support. | GNOME Shell requires the *AppIndicator and KStatusNotifierItem Support* extension for tray icons to appear. |
| **Global Shortcuts** | Registers system-wide via Win32 `RegisterHotKey`; conflicts reported cleanly. | Works via X11 key grabs; conflicts with WM shortcuts return error. | **Major Wayland Limitation:** Native Wayland compositors isolate global keystrokes from apps unless using the XDG GlobalShortcuts portal (`xdg-desktop-portal`). Under Wayland without XWayland/portal support, `global-shortcut` registration may fail or only fire when focused. |
| **Window Size & Position** | Size, coordinates, maximize, and fullscreen restore reliably via `tauri-plugin-window-state`. | Restores size and coordinates reliably. | Wayland clients cannot read or set absolute screen `(x, y)` coordinates (`window-state` restores inner size/maximized state, while placement is controlled by the compositor). |
| **Startup (`autostart`)** | Writes per-user `HKCU\...\Run` entry cleanly. | Writes XDG `~/.config/autostart/Nexus.desktop`. | Same XDG `.desktop` entry; flatpak/sandboxed environments would require Portal Background/Autostart. |
| **Notifications** | Windows Toast notifications; OS requires Start Menu shortcut / AppUserModelID in packaged builds (`tauri build`) for click/attribution reliability. | Uses `libnotify` D-Bus (`notify-osd` / `dunst` / DE daemon). | Uses `libnotify` D-Bus cleanly on GNOME/KDE/wlroots. |
| **WebKitGTK + NVIDIA GPU** | N/A | Generally works; older drivers may need `WEBKIT_DISABLE_COMPOSITING_MODE=1`. | Known WebKitGTK DMABUF black-window issue on some NVIDIA/Wayland drivers; launch with `WEBKIT_DISABLE_DMABUF_RENDERER=1` if affected. |
