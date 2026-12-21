import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/app/router', () => ({
  router: {
    state: { location: { pathname: '/' } },
    subscribe: () => () => undefined,
  },
}));

import { computeDocumentTitle } from '@/hooks/useDocumentTitle';

const readRepoFile = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

describe('AUD-015 — Focus timer root re-render & tray IPC storm prevention', () => {
  it('computes identical formatted titles across 4Hz ticks within the same second', () => {
    const titles = [0, 250, 500, 750].map((elapsedMs) =>
      computeDocumentTitle('/notes', {
        status: 'running',
        mode: 'countdown',
        phase: 'focus',
        targetMinutes: 25,
        elapsedMs,
      }),
    );

    expect(new Set(titles).size).toBe(1);
    expect(titles[0]).toBe('25:00 · Nexus Focus');
    expect(titles[1]).toBe('25:00 · Nexus Focus');
    expect(titles[2]).toBe('25:00 · Nexus Focus');
    expect(titles[3]).toBe('25:00 · Nexus Focus');
  });

  it('uses imperative subscriptions in useDocumentTitle with zero React state/selectors', () => {
    const source = readRepoFile('src/hooks/useDocumentTitle.ts');
    expect(source).not.toContain('useState');
    expect(source).not.toContain('useFocusStore((s)');
    expect(source).toContain('useFocusStore.subscribe(syncTitle)');
    expect(source).toContain('if (nextTitle !== lastTitle)');
  });

  it('deduplicates tray IPC updates in AppProviders on unchanged syncLabel and focusRunning', () => {
    const source = readRepoFile('src/app/providers/AppProviders.tsx');
    expect(source).toContain('if (syncLabel === lastSyncLabel && focusRunning === lastFocusRunning)');
    expect(source).toContain('lastSyncLabel = syncLabel;');
    expect(source).toContain('lastFocusRunning = focusRunning;');
  });
});
