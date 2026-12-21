import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { getPlatform } from '@/platform';
import {
  classifyFileStoragePolicy,
  type LocalAssetCategory,
} from '@/services/assets/storagePolicy';

export const LOCAL_ASSET_REGISTRY_STORAGE_KEY = 'nexus-local-asset-registry-v1';

export interface LocalAssetRecord {
  readonly id: string;
  readonly fileName: string;
  readonly relativePath: string;
  readonly folderId: string | null;
  readonly category: LocalAssetCategory;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly missing: boolean;
}

export interface LocalAssetScopeBucket {
  readonly rootDir: string | null;
  readonly assets: LocalAssetRecord[];
  readonly pdfLastPageByAssetId: Record<string, number>;
  readonly lastBackupAt: string | null;
  readonly lastBackupPath: string | null;
}

interface PortableManifestV1 {
  version: 1;
  updatedAt: string;
  assets: Array<{
    id: string;
    fileName: string;
    relativePath: string;
    folderId: string | null;
    category: LocalAssetCategory;
    mimeType: string;
    sizeBytes: number;
    createdAt: string;
    updatedAt: string;
  }>;
}

const EMPTY_BUCKET: LocalAssetScopeBucket = {
  rootDir: null,
  assets: [],
  pdfLastPageByAssetId: {},
  lastBackupAt: null,
  lastBackupPath: null,
};

export const MAX_OBJECT_URL_CACHE_ENTRIES = 50;
export const MAX_OBJECT_URL_CACHE_BYTES = 100 * 1024 * 1024; // 100 MB

interface CachedObjectUrlEntry {
  url: string;
  bytes: number;
}

const objectUrlCache = new Map<string, CachedObjectUrlEntry>();
const inFlightObjectUrlPromises = new Map<string, Promise<string | null>>();
let objectUrlCacheBytes = 0;

function clearObjectUrlCache(): void {
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    for (const entry of objectUrlCache.values()) {
      try {
        URL.revokeObjectURL(entry.url);
      } catch {
        // ignore
      }
    }
  }
  objectUrlCache.clear();
  inFlightObjectUrlPromises.clear();
  objectUrlCacheBytes = 0;
}

function revokeObjectUrl(cacheKey: string): void {
  const existing = objectUrlCache.get(cacheKey);
  if (existing) {
    objectUrlCacheBytes = Math.max(0, objectUrlCacheBytes - existing.bytes);
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(existing.url);
      } catch {
        // ignore
      }
    }
  }
  objectUrlCache.delete(cacheKey);
}

function setCachedObjectUrl(cacheKey: string, url: string, bytes: number): void {
  if (objectUrlCache.has(cacheKey)) {
    revokeObjectUrl(cacheKey);
  }
  objectUrlCache.set(cacheKey, { url, bytes });
  objectUrlCacheBytes += bytes;

  while (
    objectUrlCache.size > MAX_OBJECT_URL_CACHE_ENTRIES ||
    (objectUrlCache.size > 1 && objectUrlCacheBytes > MAX_OBJECT_URL_CACHE_BYTES)
  ) {
    const oldestKey = objectUrlCache.keys().next().value;
    if (oldestKey === undefined) break;
    revokeObjectUrl(oldestKey);
  }
}

export function buildLocalAssetScopeKey(
  workspaceMode: 'cloud' | 'local',
  accountId: string | null,
): string {
  return `${workspaceMode}:${accountId ?? 'offline'}`;
}

function generateAssetId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `asset-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function currentMonthSlug(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

function clipboardExtensionForMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('gif')) return 'gif';
  if (lower.includes('svg')) return 'svg';
  return 'png';
}

function serializeManifest(assets: readonly LocalAssetRecord[]): string {
  const payload: PortableManifestV1 = {
    version: 1,
    updatedAt: new Date().toISOString(),
    assets: assets.map((a) => ({
      id: a.id,
      fileName: a.fileName,
      relativePath: a.relativePath,
      folderId: a.folderId,
      category: a.category,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    })),
  };
  return JSON.stringify(payload, null, 2);
}

function parseManifest(raw: string | null): PortableManifestV1 | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PortableManifestV1>;
    if (parsed && parsed.version === 1 && Array.isArray(parsed.assets)) {
      return parsed as PortableManifestV1;
    }
  } catch {
    // ignore corrupt manifest
  }
  return null;
}

interface LocalAssetsStoreState {
  activeScopeKey: string;
  buckets: Record<string, LocalAssetScopeBucket>;
  rootDir: string | null;
  assets: LocalAssetRecord[];
  pdfLastPageByAssetId: Record<string, number>;
  lastBackupAt: string | null;
  lastBackupPath: string | null;
  verifying: boolean;
  lastError: string | null;

  setActiveScope: (workspaceMode: 'cloud' | 'local', accountId: string | null) => void;
  ensureRootDirectory: () => Promise<string>;
  setRootDirectory: (dir: string) => Promise<void>;
  pickAndSetRootDirectory: () => Promise<string | null>;
  importFilePaths: (
    folderId: string | null,
    sourcePaths: readonly string[],
  ) => Promise<LocalAssetRecord[]>;
  importBrowserFiles: (
    folderId: string | null,
    files: readonly File[],
  ) => Promise<LocalAssetRecord[]>;
  saveClipboardImage: (
    file: File,
    folderId: string | null,
  ) => Promise<{ asset: LocalAssetRecord; markdown: string }>;
  renameAsset: (assetId: string, newFileName: string) => Promise<LocalAssetRecord>;
  moveAssetToFolder: (assetId: string, targetFolderId: string | null) => Promise<void>;
  relinkAsset: (assetId: string) => Promise<LocalAssetRecord | null>;
  deleteAsset: (assetId: string, deleteFromDisk?: boolean) => Promise<void>;
  openAssetExternal: (assetId: string) => Promise<void>;
  readAssetBytes: (assetId: string, maxBytes?: number) => Promise<Uint8Array>;
  getAssetObjectUrl: (assetId: string) => Promise<string | null>;
  verifyAssets: () => Promise<{ missingCount: number; totalBytes: number }>;
  backupAssetLibrary: () => Promise<{ backupPath: string; fileCount: number; totalBytes: number } | null>;
  setPdfLastPage: (assetId: string, page: number) => void;
  clearError: () => void;
}

export const useLocalAssetsStore = create<LocalAssetsStoreState>()(
  persist(
    (set, get) => {
      const readBucket = (scopeKey: string): LocalAssetScopeBucket =>
        get().buckets[scopeKey] ?? EMPTY_BUCKET;

      const writeBucket = (
        patch: Partial<LocalAssetScopeBucket>,
        targetScopeKey?: string,
      ) => {
        const scopeKey = targetScopeKey ?? get().activeScopeKey;
        const prev = readBucket(scopeKey);
        const next: LocalAssetScopeBucket = { ...prev, ...patch };
        set((state) => ({
          buckets: {
            ...state.buckets,
            [scopeKey]: next,
          },
          ...(scopeKey === state.activeScopeKey
            ? {
                rootDir: next.rootDir,
                assets: next.assets,
                pdfLastPageByAssetId: next.pdfLastPageByAssetId,
                lastBackupAt: next.lastBackupAt,
                lastBackupPath: next.lastBackupPath,
              }
            : {}),
        }));
        return next;
      };

      const syncManifestToDisk = async (
        rootDir: string | null,
        assets: readonly LocalAssetRecord[],
      ) => {
        const adapter = getPlatform().desktop?.localAssets;
        if (!adapter || !rootDir) return;
        await adapter.writeManifest(rootDir, serializeManifest(assets)).catch(() => undefined);
      };

      const DEFAULT_SCOPE = buildLocalAssetScopeKey('cloud', null);

      return {
        activeScopeKey: DEFAULT_SCOPE,
        buckets: {},
        rootDir: null,
        assets: [],
        pdfLastPageByAssetId: {},
        lastBackupAt: null,
        lastBackupPath: null,
        verifying: false,
        lastError: null,

        setActiveScope: (workspaceMode, accountId) => {
          const nextKey = buildLocalAssetScopeKey(workspaceMode, accountId);
          if (nextKey === get().activeScopeKey) return;
          clearObjectUrlCache();
          const bucket = get().buckets[nextKey] ?? EMPTY_BUCKET;
          set({
            activeScopeKey: nextKey,
            rootDir: bucket.rootDir,
            assets: bucket.assets,
            pdfLastPageByAssetId: bucket.pdfLastPageByAssetId,
            lastBackupAt: bucket.lastBackupAt,
            lastBackupPath: bucket.lastBackupPath,
            lastError: null,
          });
        },

        ensureRootDirectory: async () => {
          const scopeKey = get().activeScopeKey;
          const existing = get().rootDir;
          if (existing) return existing;
          const adapter = getPlatform().desktop?.localAssets;
          if (!adapter) {
            throw new Error('Local asset library is available on Nexus Desktop.');
          }
          const defaultDir = await adapter.getDefaultDir();
          writeBucket({ rootDir: defaultDir }, scopeKey);
          return defaultDir;
        },

        setRootDirectory: async (dir) => {
          const scopeKey = get().activeScopeKey;
          const trimmed = dir.trim();
          if (!trimmed) return;
          clearObjectUrlCache();
          const adapter = getPlatform().desktop?.localAssets;
          const currentAssets = get().assets;

          if (!adapter) {
            writeBucket({ rootDir: trimmed }, scopeKey);
            return;
          }

          set({ lastError: null });
          try {
            const scan = await adapter.scanDirectory(trimmed);
            const manifest = parseManifest(scan.manifestJson);
            const byRelPath = new Map<string, LocalAssetRecord>();
            for (const asset of currentAssets) {
              byRelPath.set(asset.relativePath, asset);
            }

            // Merge portable manifest records first to preserve asset IDs across moves / OS switches
            if (manifest) {
              for (const entry of manifest.assets) {
                if (!byRelPath.has(entry.relativePath)) {
                  byRelPath.set(entry.relativePath, {
                    ...entry,
                    missing: true,
                  });
                }
              }
            }

            const mergedById = new Map<string, LocalAssetRecord>();
            for (const rec of byRelPath.values()) {
              mergedById.set(rec.id, rec);
            }

            const diskRelPaths = new Map(scan.files.map((f) => [f.relativePath, f]));

            // Update existing records' size/modified/missing from disk scan
            for (const [id, rec] of mergedById.entries()) {
              const diskMeta = diskRelPaths.get(rec.relativePath);
              if (diskMeta) {
                mergedById.set(id, {
                  ...rec,
                  fileName: diskMeta.fileName,
                  sizeBytes: diskMeta.sizeBytes,
                  updatedAt: diskMeta.modifiedAt,
                  missing: false,
                });
                diskRelPaths.delete(rec.relativePath);
              } else {
                mergedById.set(id, { ...rec, missing: true });
              }
            }

            // Index any untracked files discovered inside the chosen directory
            for (const diskMeta of diskRelPaths.values()) {
              const classified = classifyFileStoragePolicy(diskMeta.fileName);
              const id = generateAssetId();
              mergedById.set(id, {
                id,
                fileName: diskMeta.fileName,
                relativePath: diskMeta.relativePath,
                folderId: null,
                category: classified.category,
                mimeType: classified.mimeType,
                sizeBytes: diskMeta.sizeBytes,
                createdAt: diskMeta.modifiedAt,
                updatedAt: diskMeta.modifiedAt,
                missing: false,
              });
            }

            const nextAssets = Array.from(mergedById.values());
            writeBucket({ rootDir: trimmed, assets: nextAssets }, scopeKey);
            await syncManifestToDisk(trimmed, nextAssets);
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Failed to configure local asset directory.';
            set({ lastError: msg });
            throw err;
          }
        },

        pickAndSetRootDirectory: async () => {
          const picked = await getPlatform().filesystem.pickDirectoryPath(
            'Select Local Asset Library Folder',
          );
          if (!picked) return null;
          await get().setRootDirectory(picked);
          return picked;
        },

        importFilePaths: async (folderId, sourcePaths) => {
          if (sourcePaths.length === 0) return [];
          const adapter = getPlatform().desktop?.localAssets;
          if (!adapter) {
            throw new Error('Importing local files by path requires Nexus Desktop.');
          }
          const rootDir = await get().ensureRootDirectory();
          const imported: LocalAssetRecord[] = [];
          const subdir = `files/${currentMonthSlug()}`;

          for (const sourcePath of sourcePaths) {
            const fileNameHint = sourcePath.split(/[/\\]/).pop() ?? 'asset';
            const classified = classifyFileStoragePolicy(fileNameHint);
            const meta = await adapter.importFile({
              rootDir,
              sourcePath,
              targetSubdir: subdir,
            });
            const now = new Date().toISOString();
            imported.push({
              id: generateAssetId(),
              fileName: meta.fileName,
              relativePath: meta.relativePath,
              folderId,
              category: classified.category,
              mimeType: classified.mimeType,
              sizeBytes: meta.sizeBytes,
              createdAt: now,
              updatedAt: meta.modifiedAt || now,
              missing: false,
            });
          }

          const nextAssets = [...get().assets, ...imported];
          writeBucket({ assets: nextAssets });
          await syncManifestToDisk(rootDir, nextAssets);
          return imported;
        },

        importBrowserFiles: async (folderId, files) => {
          if (files.length === 0) return [];
          const adapter = getPlatform().desktop?.localAssets;
          if (!adapter) {
            throw new Error('Local asset storage requires Nexus Desktop.');
          }
          const rootDir = await get().ensureRootDirectory();
          const imported: LocalAssetRecord[] = [];
          const subdir = `files/${currentMonthSlug()}`;

          for (const file of files) {
            const bytes = new Uint8Array(await file.arrayBuffer());
            const classified = classifyFileStoragePolicy(file.name, file.type);
            const meta = await adapter.saveBytes({
              rootDir,
              targetSubdir: subdir,
              fileName: file.name,
              bytes,
            });
            const now = new Date().toISOString();
            imported.push({
              id: generateAssetId(),
              fileName: meta.fileName,
              relativePath: meta.relativePath,
              folderId,
              category: classified.category,
              mimeType: classified.mimeType,
              sizeBytes: meta.sizeBytes,
              createdAt: now,
              updatedAt: meta.modifiedAt || now,
              missing: false,
            });
          }

          const nextAssets = [...get().assets, ...imported];
          writeBucket({ assets: nextAssets });
          await syncManifestToDisk(rootDir, nextAssets);
          return imported;
        },

        saveClipboardImage: async (file, folderId) => {
          const adapter = getPlatform().desktop?.localAssets;
          if (!adapter) {
            throw new Error('Local clipboard image storage requires Nexus Desktop.');
          }
          const rootDir = await get().ensureRootDirectory();
          const ext = clipboardExtensionForMime(file.type || 'image/png');
          const stamp = new Date().toISOString().replace(/[:.]/g, '-');
          const fileName =
            file.name && file.name !== 'image.png'
              ? file.name
              : `screenshot-${stamp}.${ext}`;
          const bytes = new Uint8Array(await file.arrayBuffer());
          const meta = await adapter.saveBytes({
            rootDir,
            targetSubdir: `clipboard/${currentMonthSlug()}`,
            fileName,
            bytes,
          });
          const now = new Date().toISOString();
          const classified = classifyFileStoragePolicy(meta.fileName, file.type || 'image/png');
          const asset: LocalAssetRecord = {
            id: generateAssetId(),
            fileName: meta.fileName,
            relativePath: meta.relativePath,
            folderId,
            category: 'image',
            mimeType: classified.mimeType,
            sizeBytes: meta.sizeBytes,
            createdAt: now,
            updatedAt: meta.modifiedAt || now,
            missing: false,
          };
          const nextAssets = [...get().assets, asset];
          writeBucket({ assets: nextAssets });
          await syncManifestToDisk(rootDir, nextAssets);
          return {
            asset,
            markdown: `![${asset.fileName}](nexus-asset://${asset.id})`,
          };
        },

        renameAsset: async (assetId, newFileName) => {
          const trimmed = newFileName.trim();
          const existing = get().assets.find((a) => a.id === assetId);
          if (!existing) throw new Error('Local asset not found.');
          if (!trimmed) return existing;

          const adapter = getPlatform().desktop?.localAssets;
          const rootDir = get().rootDir;
          let updated: LocalAssetRecord = {
            ...existing,
            fileName: trimmed,
            updatedAt: new Date().toISOString(),
          };

          if (adapter && rootDir && !existing.missing) {
            const meta = await adapter.rename({
              rootDir,
              oldRelativePath: existing.relativePath,
              newFileName: trimmed,
            });
            revokeObjectUrl(`${get().activeScopeKey}:${assetId}`);
            updated = {
              ...existing,
              fileName: meta.fileName,
              relativePath: meta.relativePath,
              sizeBytes: meta.sizeBytes,
              updatedAt: meta.modifiedAt,
              missing: false,
            };
          }

          const nextAssets = get().assets.map((a) => (a.id === assetId ? updated : a));
          writeBucket({ assets: nextAssets });
          await syncManifestToDisk(rootDir, nextAssets);
          return updated;
        },

        moveAssetToFolder: async (assetId, targetFolderId) => {
          const existing = get().assets.find((a) => a.id === assetId);
          if (!existing || existing.folderId === targetFolderId) return;
          const nextAssets = get().assets.map((a) =>
            a.id === assetId
              ? { ...a, folderId: targetFolderId, updatedAt: new Date().toISOString() }
              : a,
          );
          writeBucket({ assets: nextAssets });
          await syncManifestToDisk(get().rootDir, nextAssets);
        },

        relinkAsset: async (assetId) => {
          const existing = get().assets.find((a) => a.id === assetId);
          if (!existing) return null;
          const platform = getPlatform();
          const adapter = platform.desktop?.localAssets;
          if (!adapter || !platform.filesystem.pickFilePaths) return null;

          const paths = await platform.filesystem.pickFilePaths({
            title: `Relink "${existing.fileName}"`,
            multiple: false,
          });
          const picked = paths[0];
          if (!picked) return null;

          const rootDir = await get().ensureRootDirectory();
          const meta = await adapter.importFile({
            rootDir,
            sourcePath: picked,
            targetSubdir: `relinked/${currentMonthSlug()}`,
            suggestedName: existing.fileName,
          });
          revokeObjectUrl(`${get().activeScopeKey}:${assetId}`);
          const classified = classifyFileStoragePolicy(meta.fileName);
          const updated: LocalAssetRecord = {
            ...existing,
            fileName: meta.fileName,
            relativePath: meta.relativePath,
            category: classified.category,
            mimeType: classified.mimeType,
            sizeBytes: meta.sizeBytes,
            updatedAt: meta.modifiedAt,
            missing: false,
          };
          const nextAssets = get().assets.map((a) => (a.id === assetId ? updated : a));
          writeBucket({ assets: nextAssets });
          await syncManifestToDisk(rootDir, nextAssets);
          return updated;
        },

        deleteAsset: async (assetId, deleteFromDisk = true) => {
          const existing = get().assets.find((a) => a.id === assetId);
          if (!existing) return;
          const adapter = getPlatform().desktop?.localAssets;
          const rootDir = get().rootDir;

          if (deleteFromDisk && adapter && rootDir && !existing.missing) {
            await adapter.delete(rootDir, existing.relativePath).catch(() => undefined);
          }

          revokeObjectUrl(`${get().activeScopeKey}:${assetId}`);
          const nextAssets = get().assets.filter((a) => a.id !== assetId);
          const nextPdfPages = { ...get().pdfLastPageByAssetId };
          delete nextPdfPages[assetId];
          writeBucket({ assets: nextAssets, pdfLastPageByAssetId: nextPdfPages });
          await syncManifestToDisk(rootDir, nextAssets);
        },

        openAssetExternal: async (assetId) => {
          const existing = get().assets.find((a) => a.id === assetId);
          if (!existing) throw new Error('Local asset not found.');
          const adapter = getPlatform().desktop?.localAssets;
          const rootDir = get().rootDir;
          if (!adapter || !rootDir) {
            throw new Error('Opening local files externally requires Nexus Desktop.');
          }
          await adapter.openExternal(rootDir, existing.relativePath);
        },

        readAssetBytes: async (assetId, maxBytes) => {
          const existing = get().assets.find((a) => a.id === assetId);
          if (!existing) throw new Error('Local asset not found.');
          const adapter = getPlatform().desktop?.localAssets;
          const rootDir = get().rootDir;
          if (!adapter || !rootDir) {
            throw new Error('Reading local assets requires Nexus Desktop.');
          }
          return adapter.readBytes({
            rootDir,
            relativePath: existing.relativePath,
            maxBytes,
          });
        },

        getAssetObjectUrl: async (assetId) => {
          const existing = get().assets.find((a) => a.id === assetId);
          if (!existing || existing.missing) return null;
          const cacheKey = `${get().activeScopeKey}:${assetId}`;
          const cached = objectUrlCache.get(cacheKey);
          if (cached) {
            // Refresh LRU order on read
            objectUrlCache.delete(cacheKey);
            objectUrlCache.set(cacheKey, cached);
            return cached.url;
          }

          const inFlight = inFlightObjectUrlPromises.get(cacheKey);
          if (inFlight) return inFlight;

          const adapter = getPlatform().desktop?.localAssets;
          const rootDir = get().rootDir;
          if (!adapter || !rootDir) return null;

          const loadPromise = (async () => {
            try {
              const bytes = await adapter.readBytes({
                rootDir,
                relativePath: existing.relativePath,
              });
              const blobPart: ArrayBuffer =
                bytes.buffer instanceof ArrayBuffer &&
                bytes.byteOffset === 0 &&
                bytes.byteLength === bytes.buffer.byteLength
                  ? bytes.buffer
                  : bytes.slice().buffer;
              const blob = new Blob([blobPart], {
                type: existing.mimeType || 'application/octet-stream',
              });
              const url = URL.createObjectURL(blob);
              setCachedObjectUrl(cacheKey, url, bytes.byteLength);
              return url;
            } catch {
              return null;
            } finally {
              inFlightObjectUrlPromises.delete(cacheKey);
            }
          })();

          inFlightObjectUrlPromises.set(cacheKey, loadPromise);
          return loadPromise;
        },

        verifyAssets: async () => {
          const adapter = getPlatform().desktop?.localAssets;
          const rootDir = get().rootDir;
          const assets = get().assets;
          if (!adapter || !rootDir || assets.length === 0) {
            const totalBytes = assets.reduce(
              (acc, a) => (a.missing ? acc : acc + a.sizeBytes),
              0,
            );
            return {
              missingCount: assets.filter((a) => a.missing).length,
              totalBytes,
            };
          }

          const scopeKey = get().activeScopeKey;
          set({ verifying: true, lastError: null });
          try {
            const stats = await adapter.statBatch(
              rootDir,
              assets.map((a) => a.relativePath),
            );
            const statByRel = new Map(stats.map((s) => [s.relativePath, s]));
            let missingCount = 0;
            let totalBytes = 0;
            const nextAssets = assets.map((asset) => {
              const stat = statByRel.get(asset.relativePath);
              if (!stat || !stat.exists) {
                missingCount += 1;
                return { ...asset, missing: true };
              }
              totalBytes += stat.sizeBytes;
              return {
                ...asset,
                missing: false,
                sizeBytes: stat.sizeBytes,
                updatedAt: stat.modifiedAt ?? asset.updatedAt,
              };
            });
            writeBucket({ assets: nextAssets }, scopeKey);
            set({ verifying: false });
            return { missingCount, totalBytes };
          } catch (err) {
            set({
              verifying: false,
              lastError: err instanceof Error ? err.message : 'Failed to verify local assets.',
            });
            return { missingCount: 0, totalBytes: 0 };
          }
        },

        backupAssetLibrary: async () => {
          const scopeKey = get().activeScopeKey;
          const platform = getPlatform();
          const adapter = platform.desktop?.localAssets;
          const rootDir = get().rootDir;
          if (!adapter || !rootDir) {
            throw new Error('Configure a local asset directory before backing up.');
          }
          const destDir = await platform.filesystem.pickDirectoryPath(
            'Select Backup Destination for Local Asset Library',
          );
          if (!destDir) return null;

          await syncManifestToDisk(rootDir, get().assets);
          const result = await adapter.backupDirectory(rootDir, destDir);
          writeBucket(
            {
              lastBackupAt: new Date().toISOString(),
              lastBackupPath: result.backupPath,
            },
            scopeKey,
          );
          return result;
        },

        setPdfLastPage: (assetId, page) => {
          const safePage = Math.max(1, Math.floor(page));
          if (get().pdfLastPageByAssetId[assetId] === safePage) return;
          writeBucket({
            pdfLastPageByAssetId: {
              ...get().pdfLastPageByAssetId,
              [assetId]: safePage,
            },
          });
        },

        clearError: () => set({ lastError: null }),
      };
    },
    {
      name: LOCAL_ASSET_REGISTRY_STORAGE_KEY,
      partialize: (state) => ({
        activeScopeKey: state.activeScopeKey,
        buckets: state.buckets,
        rootDir: state.rootDir,
        assets: state.assets,
        pdfLastPageByAssetId: state.pdfLastPageByAssetId,
        lastBackupAt: state.lastBackupAt,
        lastBackupPath: state.lastBackupPath,
      }),
    },
  ),
);
