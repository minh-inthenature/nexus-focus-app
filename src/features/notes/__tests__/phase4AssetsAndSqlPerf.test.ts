import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_SQL_RESULT_ROWS,
  runSqlInSandbox,
} from '@/features/notes/utils/sqlRunner';
import {
  MAX_OBJECT_URL_CACHE_ENTRIES,
  useLocalAssetsStore,
} from '@/stores/useLocalAssetsStore';
import * as platformModule from '@/platform';

const readRepoFile = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

describe('AUD-020 & AUD-021 — Binary IPC, LRU Blob URL cache, and SQL Worker caps', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses tauri::ipc::Response for binary asset reads and handles ArrayBuffer on desktop adapter', () => {
    const rust = readRepoFile('src-tauri/src/local_assets.rs');
    expect(rust).toContain('Result<tauri::ipc::Response, String>');
    expect(rust).toContain('Ok(tauri::ipc::Response::new(bytes))');

    const desktop = readRepoFile('src/platform/desktop.ts');
    expect(desktop).toContain('if (raw instanceof ArrayBuffer) return new Uint8Array(raw);');
  });

  it('deduplicates concurrent getAssetObjectUrl calls and evicts/revokes oldest URLs beyond LRU cap', async () => {
    const total = MAX_OBJECT_URL_CACHE_ENTRIES + 5;
    const assets = Array.from({ length: total }, (_, idx) => ({
      id: `asset-${idx}`,
      fileName: `img-${idx}.png`,
      relativePath: `images/img-${idx}.png`,
      folderId: null,
      category: 'image' as const,
      mimeType: 'image/png',
      sizeBytes: 16,
      createdAt: '2026-12-21T00:00:00.000Z',
      updatedAt: '2026-12-21T00:00:00.000Z',
      missing: false,
    }));

    const readBytes = vi.fn(async ({ relativePath }: { relativePath: string }) => {
      await new Promise((r) => setTimeout(r, 10));
      return new Uint8Array([relativePath.length, 1, 2, 3]);
    });

    const createObjectURL = vi.fn((_blob: Blob) => `blob:mock-${Math.random()}`);
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL,
      revokeObjectURL,
    });

    vi.spyOn(platformModule, 'getPlatform').mockReturnValue({
      kind: 'desktop',
      runtime: { isDesktop: true, isAndroid: false, isWeb: false, isNative: true },
      desktop: {
        localAssets: {
          readBytes,
        },
      },
    } as never);

    useLocalAssetsStore.setState({
      activeScopeKey: 'cloud:test-lru',
      buckets: {
        'cloud:test-lru': {
          rootDir: 'C:\\Assets',
          assets,
          pdfLastPageByAssetId: {},
          lastBackupAt: null,
          lastBackupPath: null,
        },
      },
      rootDir: 'C:\\Assets',
      assets,
    });

    const store = useLocalAssetsStore.getState();
    const [u1, u2] = await Promise.all([
      store.getAssetObjectUrl('asset-0'),
      store.getAssetObjectUrl('asset-0'),
    ]);
    expect(u1).toBeTruthy();
    expect(u1).toBe(u2);
    expect(readBytes).toHaveBeenCalledTimes(1);
    expect(createObjectURL).toHaveBeenCalledTimes(1);

    for (let i = 1; i < total; i += 1) {
      await store.getAssetObjectUrl(`asset-${i}`);
    }

    expect(revokeObjectURL).toHaveBeenCalledTimes(5);
  });

  it('caps SQL sandbox results at MAX_SQL_RESULT_ROWS and flags truncated results', async () => {
    const query = `
      WITH RECURSIVE cnt(x) AS (
        SELECT 1
        UNION ALL
        SELECT x + 1 FROM cnt WHERE x < 1205
      )
      SELECT x, printf('%0600d', x) AS big FROM cnt;
    `;
    const res = await runSqlInSandbox(query);
    expect(res.ok).toBe(true);
    expect(res.tables).toHaveLength(1);
    expect(res.tables[0]?.rows).toHaveLength(MAX_SQL_RESULT_ROWS);
    expect(res.tables[0]?.totalRows).toBe(1205);
    expect(res.tables[0]?.truncated).toBe(true);
    expect(String(res.tables[0]?.rows[0]?.[1]).length).toBeLessThanOrEqual(501);
  });

  it('uses a dedicated Web Worker with terminate() timeout in sqlRunner.ts', () => {
    const runner = readRepoFile('src/features/notes/utils/sqlRunner.ts');
    expect(runner).toContain("new Worker(new URL('./sqlWorker.ts', import.meta.url)");
    expect(runner).toContain('worker.terminate()');
    expect(runner).toContain('DEFAULT_SQL_TIMEOUT_MS = 5_000');
  });
});
