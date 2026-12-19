# Nexus Desktop Installation & Upgrade Guide

> **Version:** `2.1.0` | **Targets:** Windows 10/11 (`x64`) & Linux (`x64`)

---

## 1. Windows Installation

### Installers Produced
- **NSIS Installer (Recommended):** `src-tauri/target/release/bundle/nsis/Nexus_2.1.0_x64-setup.exe` (installs per-user cleanly without requiring UAC admin rights).
- **MSI Installer (Enterprise):** `src-tauri/target/release/bundle/msi/Nexus_2.1.0_x64_en-US.msi`.

### Steps
1. Verify the downloaded installer's SHA-256 checksum against `SHA256SUMS.txt` from the GitHub Release:
   ```powershell
   Get-FileHash .\Nexus_2.1.0_x64-setup.exe -Algorithm SHA256
   ```
2. Run `Nexus_2.1.0_x64-setup.exe`. If Windows SmartScreen appears on an unsigned prerelease build, review the checksum first before choosing **More info → Run anyway**.
3. If Microsoft Edge WebView2 Runtime is missing on Windows 10, the NSIS/MSI bootstrapper downloads and installs Evergreen WebView2 automatically.

---

## 2. Linux Installation

### Packages Produced
- **Debian / Ubuntu (`.deb`):** `src-tauri/target/release/bundle/deb/Nexus_2.1.0_amd64.deb`
- **Portable AppImage (`.AppImage`):** `src-tauri/target/release/bundle/appimage/Nexus_2.1.0_amd64.AppImage`

### Ubuntu / Debian (`.deb`)
```bash
sha256sum -c SHA256SUMS.txt --ignore-missing
sudo apt update
sudo apt install ./Nexus_2.1.0_amd64.deb
```
*(Ensure `libwebkit2gtk-4.1-0` and `libayatana-appindicator3-1` are available; `apt install ./Nexus_2.1.0_amd64.deb` resolves runtime dependencies automatically.)*

### Portable AppImage
```bash
chmod +x Nexus_2.1.0_amd64.AppImage
./Nexus_2.1.0_amd64.AppImage
```

---

## 3. In-Place Upgrades & Data Persistence

- Nexus Desktop stores its local database (`nexus_db` v9) inside the WebView's IndexedDB profile scoped to `com.minh.nexus`:
  - **Windows:** `%LOCALAPPDATA%\com.minh.nexus\EBWebView`
  - **Linux:** `$XDG_DATA_HOME/com.minh.nexus` (`~/.local/share/com.minh.nexus`)
- Installing a newer version over an existing installation preserves all local notes, tasks, calendar events, habits, skills, focus sessions, and attachments.
- **Recommended Before Major Upgrades:** Export a portable backup ZIP via **Settings → Data Backup & Recovery → Export Backup** (or run **Back Up Now** under **Settings → Desktop → Automatic local ZIP backups**).

---

## 4. Migrating Data from Nexus Web / Browser to Desktop

- **Signed-in Users (Cloud Sync):** Sign in with Google on Nexus Desktop; `NexusSyncEngine` + Google Drive + Google Calendar pull your workspace automatically.
- **Local Mode / Offline Users:** Export a `.zip` backup from Web (**Settings → Data Backup & Recovery**), then import it on Nexus Desktop using **Restore Backup**.
