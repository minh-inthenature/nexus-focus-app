import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveExternalAnchorHref } from '@/platform/desktop';
import {
  DEFAULT_DESKTOP_SHORTCUTS,
  validateDesktopShortcuts,
} from '@/stores/useDesktopSettingsStore';

const readRepoFile = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

describe('Phase 5 — Architecture, dead code cleanup, and platform hardening', () => {
  it('AUD-034: removes AI/agent re-exports from @/services and lazy-imports auth/backup', () => {
    const servicesBarrel = readRepoFile('src/services/index.ts');
    expect(servicesBarrel).not.toContain('./geminiService');
    expect(servicesBarrel).not.toContain('./nexusAgentTools');

    const router = readRepoFile('src/app/router.tsx');
    expect(router).toContain("from '@/features/auth/ProtectedRoute'");

    const appProviders = readRepoFile('src/app/providers/AppProviders.tsx');
    expect(appProviders).toContain("import('@/services/storage/localBackup.service')");
  });

  it('AUD-042: removes dead artifacts, drops offline_operations in Dexie v10, and shares PortalContextMenu', () => {
    expect(existsSync(resolve(process.cwd(), 'public/sql-wasm.wasm'))).toBe(false);
    expect(existsSync(resolve(process.cwd(), 'supabase_skills_migration.sql'))).toBe(false);

    const dbSource = readRepoFile('src/services/storage/db.ts');
    expect(dbSource).toContain('this.version(10).stores(');
    expect(dbSource).toContain('offline_operations: null');
    expect(dbSource).not.toContain('offline_operations!: Table');

    const noteMenu = readRepoFile('src/features/notes/components/NoteContextMenu.tsx');
    expect(noteMenu).toContain('<PortalContextMenu');
  });

  it('AUD-046: normalizes modifier order and aliases in validateDesktopShortcuts', () => {
    const errors = validateDesktopShortcuts({
      ...DEFAULT_DESKTOP_SHORTCUTS,
      quickNote: 'Shift+Ctrl+N',
      globalSearch: 'Ctrl+Shift+N',
    });
    expect(errors.globalSearch).toMatch(/Conflicts with/i);
  });

  it('AUD-046: blocks same-origin _blank links from leaving the Tauri WebView', () => {
    expect(
      resolveExternalAnchorHref(
        { rawHref: '/notes', target: '_blank', hasDownload: false },
        'http://tauri.localhost/',
        'http://tauri.localhost',
      ),
    ).toBeNull();

    expect(
      resolveExternalAnchorHref(
        { rawHref: 'https://example.com', target: '_blank', hasDownload: false },
        'http://tauri.localhost/',
        'http://tauri.localhost',
      ),
    ).toBe('https://example.com/');
  });

  it('AUD-046: hardens useKeyboardShortcut, sync conflict polling, watcher, tray, lib.rs, and Android gitignore', () => {
    const hook = readRepoFile('src/hooks/useKeyboardShortcut.ts');
    expect(hook).toContain("if (typeof event.key !== 'string') return;");
    expect(hook).toContain('handlerRef.current(event);');

    const syncStore = readRepoFile('src/stores/useSyncStore.ts');
    expect(syncStore).toContain('snapshot.conflictCount > 0 || get().conflicts.length > 0');

    const watcher = readRepoFile('src-tauri/src/workspace_watcher.rs');
    expect(watcher).toContain('MAX_DEBOUNCE_WAIT');
    expect(watcher).toContain('.nexus-assets');

    const libRs = readRepoFile('src-tauri/src/lib.rs');
    expect(libRs).toContain('url.port().is_none()');

    const tray = readRepoFile('src-tauri/src/tray.rs');
    expect(tray).toContain('Duration::from_secs(4)');

    const androidIgnore = readRepoFile('android/.gitignore');
    expect(androidIgnore).toMatch(/^[*]\.jks$/m);
    expect(androidIgnore).toMatch(/^[*]\.keystore$/m);
    expect(androidIgnore).toMatch(/^google-services\.json$/m);
  });
});
