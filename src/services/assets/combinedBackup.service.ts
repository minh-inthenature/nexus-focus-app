import JSZip from 'jszip';
import { getPlatform } from '@/platform';
import { listFolders, listNotes } from '@/services';
import { useLocalAssetsStore } from '@/stores/useLocalAssetsStore';

/**
 * Exports an explicit opt-in combined ZIP archive containing cloud notes,
 * folders metadata, and locally stored binary assets referenced by `nexus-asset://`
 * (plus the portable asset manifest for safe restoration).
 */
export async function exportCombinedWorkspaceZip(): Promise<{
  noteCount: number;
  assetCount: number;
  skippedMissingCount: number;
}> {
  const [notes, folders] = await Promise.all([listNotes(), listFolders()]);
  const { assets, rootDir, readAssetBytes } = useLocalAssetsStore.getState();

  const zip = new JSZip();
  zip.file(
    'workspace-notes.json',
    JSON.stringify(
      {
        version: 1,
        exportedAt: new Date().toISOString(),
        folders,
        notes,
      },
      null,
      2,
    ),
  );

  const manifestEntries: Array<Record<string, unknown>> = [];
  let assetCount = 0;
  let skippedMissingCount = 0;

  if (rootDir && getPlatform().desktop?.localAssets) {
    for (const asset of assets) {
      if (asset.missing) {
        skippedMissingCount += 1;
        continue;
      }
      try {
        const bytes = await readAssetBytes(asset.id, 100 * 1024 * 1024);
        zip.file(`local-assets/${asset.relativePath}`, bytes);
        manifestEntries.push({
          id: asset.id,
          fileName: asset.fileName,
          relativePath: asset.relativePath,
          folderId: asset.folderId,
          category: asset.category,
          mimeType: asset.mimeType,
          sizeBytes: asset.sizeBytes,
          createdAt: asset.createdAt,
          updatedAt: asset.updatedAt,
        });
        assetCount += 1;
      } catch {
        skippedMissingCount += 1;
      }
    }
  }

  zip.file(
    'local-assets/.nexus-assets/manifest.json',
    JSON.stringify(
      {
        version: 1,
        updatedAt: new Date().toISOString(),
        assets: manifestEntries,
      },
      null,
      2,
    ),
  );

  const blob = await zip.generateAsync({ type: 'blob' });
  const dateSlug = new Date().toISOString().slice(0, 10);
  await getPlatform().filesystem.saveFile({
    defaultFileName: `nexus-combined-backup-${dateSlug}.zip`,
    data: blob,
    mimeType: 'application/zip',
  });

  return { noteCount: notes.length, assetCount, skippedMissingCount };
}
