# Nexus Desktop Troubleshooting Guide

---

## 1. Linux & Wayland Issues

### Blank or Black Window on NVIDIA + Wayland
Some NVIDIA proprietary driver + Wayland + WebKitGTK 4.1 configurations produce a blank WebView surface due to DMABUF compositing. Launch Nexus with:
```bash
WEBKIT_DISABLE_DMABUF_RENDERER=1 nexus
```
*(Or `WEBKIT_DISABLE_COMPOSITING_MODE=1` on older X11 drivers.)*

### System Tray Icon Missing on GNOME
GNOME Shell does not display AppIndicator / StatusNotifier tray icons out of the box. Install and enable the **AppIndicator and KStatusNotifierItem Support** GNOME Shell extension (`gnome-shell-extension-appindicator`).

### Global Keyboard Shortcuts Do Not Fire Under Wayland
Native Wayland compositors restrict global key grabbing unless the XDG GlobalShortcuts portal is available and permitted. If a global shortcut fails to register or only triggers while focused:
1. Check **Settings → Desktop → Global keyboard shortcuts** for inline conflict messages.
2. Run under XWayland (`GDK_BACKEND=x11`) if your workflow requires system-wide hotkeys on an unsupported Wayland compositor.

### Window Position Not Restored on Wayland
Wayland intentionally prevents applications from reading or setting absolute screen `(x, y)` coordinates. Nexus restores window size and maximized state, while placement is controlled by your Wayland compositor.

### AppImage Fails to Launch on Ubuntu 24.04+
Ubuntu 24.04 removes `libfuse2` by default. Either install the `.deb` package (recommended) or install FUSE2:
```bash
sudo apt install libfuse2t64
```

---

## 2. Windows Issues

### SmartScreen "Windows protected your PC"
Unsigned prerelease builds trigger SmartScreen. Verify the SHA-256 hash against `SHA256SUMS.txt` before proceeding, or wait for Authenticode-signed production releases.

### WebView2 Runtime Missing
Install the Microsoft Edge WebView2 Evergreen Runtime from Microsoft if corporate firewall policies blocked the bootstrapper.

---

## 3. OAuth & Sync Issues

### Google Sign-In / Drive / Calendar Callback Times Out
1. Nexus Desktop binds an ephemeral loopback listener (`http://127.0.0.1:<port>/auth/.../callback`) and opens your OS default browser.
2. Verify your system browser opened and no local firewall blocked `127.0.0.1` loopback traffic.
3. Verify your Supabase project allows `http://127.0.0.1/auth/callback` in **Authentication → URL Configuration → Redirect URLs** and that the updated `google-drive-oauth` and `google-calendar-oauth` Edge Functions are deployed.

---

## 4. Local Code Execution Issues

### "No local C/C++/Python compiler detected"
1. Install `gcc`/`clang`, `g++`/`clang++`, or `python3` and ensure it is on your system `PATH` (restart Nexus after modifying `PATH`), **or**
2. Set the explicit executable path in **Settings → Desktop → Local code execution** and click **Detect Toolchains**.
