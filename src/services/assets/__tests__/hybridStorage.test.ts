import { beforeEach, describe, expect, it } from 'vitest';
import {
  classifyFileStoragePolicy,
  formatBytes,
} from '@/services/assets/storagePolicy';
import { extractLocalAssetIds } from '@/features/notes/utils/markdown';
import { MARKDOWN_SANITIZE_SCHEMA } from '@/features/notes/utils/markdownSanitize';
import {
  buildLocalAssetScopeKey,
  useLocalAssetsStore,
} from '@/stores/useLocalAssetsStore';

describe('classifyFileStoragePolicy', () => {
  it('routes notes, canvases, and code files to cloud storage', () => {
    expect(classifyFileStoragePolicy('notes.md').behavior).toBe('cloud');
    expect(classifyFileStoragePolicy('sketch.canvas').behavior).toBe('cloud');
    expect(classifyFileStoragePolicy('main.py').behavior).toBe('cloud');
    expect(classifyFileStoragePolicy('solver.cpp').behavior).toBe('cloud');
    expect(classifyFileStoragePolicy('app.tsx').behavior).toBe('cloud');
    expect(classifyFileStoragePolicy('query.sql').behavior).toBe('cloud');
  });

  it('routes binaries, images, PDFs, office docs, datasets, archives, and model weights to local storage', () => {
    expect(classifyFileStoragePolicy('screenshot.png')).toMatchObject({
      behavior: 'local',
      category: 'image',
      mimeType: 'image/png',
    });
    expect(classifyFileStoragePolicy('paper.pdf')).toMatchObject({
      behavior: 'local',
      category: 'pdf',
      mimeType: 'application/pdf',
    });
    expect(classifyFileStoragePolicy('report.docx')).toMatchObject({
      behavior: 'local',
      category: 'document',
    });
    expect(classifyFileStoragePolicy('metrics.parquet')).toMatchObject({
      behavior: 'local',
      category: 'dataset',
    });
    expect(classifyFileStoragePolicy('dataset.zip')).toMatchObject({
      behavior: 'local',
      category: 'archive',
    });
    expect(classifyFileStoragePolicy('weights.safetensors')).toMatchObject({
      behavior: 'local',
      category: 'model',
    });
  });

  it('formats byte sizes readably', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.50 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.00 MB');
  });
});

describe('portable nexus-asset:// URIs', () => {
  it('allows nexus-asset protocol in Markdown sanitize schema', () => {
    expect(MARKDOWN_SANITIZE_SCHEMA.protocols?.href).toContain('nexus-asset');
    expect(MARKDOWN_SANITIZE_SCHEMA.protocols?.src).toContain('nexus-asset');
  });

  it('extracts unique nexus-asset IDs without absolute paths or Base64', () => {
    const md = [
      '![shot](nexus-asset://11111111-2222-3333-4444-555555555555)',
      '[paper](nexus-asset://asset-abc-123)',
      '![dup](nexus-asset://asset-abc-123)',
    ].join('\n');
    expect(extractLocalAssetIds(md)).toEqual([
      '11111111-2222-3333-4444-555555555555',
      'asset-abc-123',
    ]);
  });
});

describe('useLocalAssetsStore isolation and metadata lifecycle', () => {
  beforeEach(() => {
    useLocalAssetsStore.setState({
      activeScopeKey: buildLocalAssetScopeKey('cloud', 'user-a'),
      buckets: {},
      rootDir: null,
      assets: [],
      pdfLastPageByAssetId: {},
      lastBackupAt: null,
      lastBackupPath: null,
      verifying: false,
      lastError: null,
    });
  });

  it('isolates local asset registries across accounts and workspaces', () => {
    useLocalAssetsStore.setState((state) => ({
      buckets: {
        ...state.buckets,
        [state.activeScopeKey]: {
          rootDir: 'D:/Assets/UserA',
          assets: [
            {
              id: 'asset-a1',
              fileName: 'diagram.png',
              relativePath: 'clipboard/2026-12/diagram.png',
              folderId: 'folder-1',
              category: 'image',
              mimeType: 'image/png',
              sizeBytes: 2048,
              createdAt: '2026-12-20T00:00:00.000Z',
              updatedAt: '2026-12-20T00:00:00.000Z',
              missing: false,
            },
          ],
          pdfLastPageByAssetId: { 'pdf-a': 7 },
          lastBackupAt: null,
          lastBackupPath: null,
        },
      },
    }));

    // Switch to another account -> completely isolated
    useLocalAssetsStore.getState().setActiveScope('cloud', 'user-b');
    expect(useLocalAssetsStore.getState().assets).toEqual([]);
    expect(useLocalAssetsStore.getState().rootDir).toBeNull();
    expect(useLocalAssetsStore.getState().pdfLastPageByAssetId).toEqual({});

    // Switch to local workspace -> completely isolated
    useLocalAssetsStore.getState().setActiveScope('local', 'ws-local-1');
    expect(useLocalAssetsStore.getState().assets).toEqual([]);

    // Switch back to user-a -> restored intact
    useLocalAssetsStore.getState().setActiveScope('cloud', 'user-a');
    expect(useLocalAssetsStore.getState().rootDir).toBe('D:/Assets/UserA');
    expect(useLocalAssetsStore.getState().assets).toHaveLength(1);
    expect(useLocalAssetsStore.getState().assets[0]?.id).toBe('asset-a1');
    expect(useLocalAssetsStore.getState().pdfLastPageByAssetId['pdf-a']).toBe(7);
  });

  it('preserves stable assetId when moving logical folder or renaming without disk adapter', async () => {
    useLocalAssetsStore.setState({
      assets: [
        {
          id: 'stable-id-1',
          fileName: 'paper.pdf',
          relativePath: 'files/2026-12/paper.pdf',
          folderId: 'folder-a',
          category: 'pdf',
          mimeType: 'application/pdf',
          sizeBytes: 4096,
          createdAt: '2026-12-20T00:00:00.000Z',
          updatedAt: '2026-12-20T00:00:00.000Z',
          missing: false,
        },
      ],
    });

    await useLocalAssetsStore.getState().moveAssetToFolder('stable-id-1', 'folder-b');
    await useLocalAssetsStore.getState().renameAsset('stable-id-1', 'renamed.pdf');
    useLocalAssetsStore.getState().setPdfLastPage('stable-id-1', 12);

    const updated = useLocalAssetsStore.getState().assets[0];
    expect(updated?.id).toBe('stable-id-1');
    expect(updated?.folderId).toBe('folder-b');
    expect(updated?.fileName).toBe('renamed.pdf');
    expect(updated?.relativePath).toBe('files/2026-12/paper.pdf');
    expect(useLocalAssetsStore.getState().pdfLastPageByAssetId['stable-id-1']).toBe(12);
  });
});
