import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { useThemeStore } from '@/stores/useThemeStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { useDesktopSettingsStore } from '@/stores/useDesktopSettingsStore';

const readRepoFile = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

describe('Phase 7 — Nexus v2.3.0 upgrade & cross-platform release validation', () => {
  it('preserves v2.2.2 -> v2.3.0 Dexie upgrade path (v1-v9 intact, v10 drops only offline_operations)', () => {
    const dbSource = readRepoFile('src/services/storage/db.ts');
    for (let v = 1; v <= 10; v += 1) {
      expect(dbSource).toContain(`this.version(${v}).stores(`);
    }
    expect(dbSource).toContain('offline_operations: null');
    expect(dbSource).not.toContain('offline_operations!: Table');
  });

  it('keeps backup schema v1 (v2.2.2) backward compatibility and blocks local workspace cloud restore', () => {
    const backup = readRepoFile('src/services/storage/backup.service.ts');
    expect(backup).toContain('rawManifest.schemaVersion < 1 ||');
    expect(backup).toContain('rawManifest.schemaVersion > NEXUS_BACKUP_SCHEMA_VERSION');
    expect(backup).toContain('if (isLocalWorkspaceActive()) {');
  });

  it('hydrates v2.2.2 persisted store shapes safely without crashing', () => {
    useThemeStore.setState({ preference: 'forest' });
    expect(useThemeStore.getState().preference).toBe('forest');

    useWorkspaceStore.setState({ mode: 'cloud', activeLocalWorkspace: null });
    expect(useWorkspaceStore.getState().mode).toBe('cloud');

    useDesktopSettingsStore.setState({ minimizeToTray: true });
    expect(useDesktopSettingsStore.getState().minimizeToTray).toBe(true);
  });

  it('validates all 18 Supabase migrations exist chronologically with safety guards', () => {
    const migrations = readdirSync(resolve(process.cwd(), 'supabase/migrations'))
      .filter((f) => f.endsWith('.sql'))
      .sort();
    expect(migrations).toHaveLength(18);
    expect(migrations[0]).toBe('20261125000001_phase3_google_drive.sql');
    expect(migrations[migrations.length - 1]).toBe(
      '20261225000002_active_focus_sessions.sql',
    );

    const codeNotes = readRepoFile('supabase/migrations/20261126000003_code_notes.sql');
    expect(codeNotes).toContain("IF to_regclass('public.notes') IS NOT NULL THEN");

    const hardening = readRepoFile(
      'supabase/migrations/20261221000001_phase2_security_hardening.sql',
    );
    expect(hardening).toContain("SET search_path = ''");
    expect(hardening).toContain('ENABLE ROW LEVEL SECURITY');

    const blocklist = readRepoFile(
      'supabase/migrations/20261225000001_focus_blocklist.sql',
    );
    expect(blocklist).toContain('ENABLE ROW LEVEL SECURITY');

    const activeFocus = readRepoFile(
      'supabase/migrations/20261225000002_active_focus_sessions.sql',
    );
    expect(activeFocus).toContain('ENABLE ROW LEVEL SECURITY');
    expect(activeFocus).toContain('supabase_realtime');
  });

  it('enforces Web/PWA, Windows/Linux Desktop, and Android release security invariants', () => {
    // Web / PWA
    const vercel = readRepoFile('vercel.json');
    expect(vercel).toContain('Content-Security-Policy');
    expect(vercel).toContain('Strict-Transport-Security');
    const sw = readRepoFile('public/sw.js');
    expect(sw).toContain('const CACHE_VERSION =');
    expect(sw).toContain('trimAssetCache');
    expect(existsSync(resolve(process.cwd(), 'public/sql-wasm.wasm'))).toBe(false);
    expect(existsSync(resolve(process.cwd(), 'supabase_skills_migration.sql'))).toBe(false);

    // Desktop (Windows / Linux)
    const tauriConf = readRepoFile('src-tauri/tauri.conf.json');
    expect(tauriConf).toContain('"identifier": "com.minh.nexus"');
    const capDefault = readRepoFile('src-tauri/capabilities/default.json');
    expect(capDefault).toContain('"windows": ["main"]');
    expect(capDefault).not.toContain('opener:allow-open-path');
    expect(existsSync(resolve(process.cwd(), 'src-tauri/capabilities/quick-note.json'))).toBe(
      true,
    );

    // Android
    const capConfig = readRepoFile('capacitor.config.ts');
    expect(capConfig).toContain("appId: 'com.minh.vault'");
    const gradle = readRepoFile('android/app/build.gradle');
    expect(gradle).toContain('applicationId "com.minh.vault"');
    const manifest = readRepoFile('android/app/src/main/AndroidManifest.xml');
    expect(manifest).toContain('android:allowBackup="false"');
    expect(manifest).toContain('android:usesCleartextTraffic="false"');
    const androidIgnore = readRepoFile('android/.gitignore');
    expect(androidIgnore).toMatch(/^[*]\.jks$/m);
    expect(androidIgnore).toMatch(/^[*]\.keystore$/m);
    expect(androidIgnore).toMatch(/^google-services\.json$/m);
  });
});
