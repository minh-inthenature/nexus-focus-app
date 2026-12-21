import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (rel: string) =>
  fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');

describe('AUD-010, AUD-033 & AUD-041 — Native desktop & Android security hardening', () => {
  it('separates quick-note capabilities and removes unused opener:allow-open-path from default.json', () => {
    const def = JSON.parse(read('src-tauri/capabilities/default.json')) as {
      windows: string[];
      permissions: string[];
    };
    const qn = JSON.parse(read('src-tauri/capabilities/quick-note.json')) as {
      windows: string[];
      permissions: string[];
    };
    expect(def.windows).toEqual(['main']);
    expect(def.permissions).not.toContain('opener:allow-open-path');
    expect(qn.windows).toEqual(['quick-note']);
    expect(qn.permissions).not.toContain('fs:allow-write-file');
  });

  it('hardens AndroidManifest.xml against backup extraction and cleartext traffic', () => {
    const manifest = read('android/app/src/main/AndroidManifest.xml');
    expect(manifest).toContain('android:allowBackup="false"');
    expect(manifest).toContain('android:usesCleartextTraffic="false"');
  });

  it('enforces toolchain allowlist, asset caps, and target_dir containment in Rust commands', () => {
    const runner = read('src-tauri/src/code_runner.rs');
    expect(runner).toContain('pub fn is_allowed_toolchain_executable(');
    expect(runner).toContain('rejects_non_toolchain_executable_overrides');

    const assets = read('src-tauri/src/local_assets.rs');
    expect(assets).toContain('MAX_ASSET_READ_BYTES');
    expect(assets).toContain('.min(MAX_ASSET_READ_BYTES)');
    expect(assets).toContain('canon_target_dir.starts_with(&root)');
    expect(assets).toContain('fs::remove_file(&tmp_path)');
  });

  it('hardens local_fs, local_workspace, oauth_loopback, and desktop.ts', () => {
    const localFs = read('src-tauri/src/local_fs.rs');
    expect(localFs).toContain('"lnk"');
    expect(localFs).toContain('"svg"');
    expect(localFs).toContain('is_windows_reserved_name');
    expect(localFs).toContain('app_cache_dir()');

    const ws = read('src-tauri/src/local_workspace.rs');
    expect(ws).toContain('eq_ignore_ascii_case(".nexus")');
    expect(ws).toContain('PRAGMA busy_timeout = 5000;');
    expect(ws).toContain('SELECT rel_path FROM attachment_index WHERE id = ?1');

    const loopback = read('src-tauri/src/oauth_loopback.rs');
    expect(loopback).toContain('Referrer-Policy: no-referrer');
    expect(loopback).toContain('payload.code.is_none() && payload.error.is_none()');

    const desktop = read('src/platform/desktop.ts');
    expect(desktop).toContain('.split(/[/\\\\]+/)');
    expect(desktop).toContain('callbackPromise');
  });
});
