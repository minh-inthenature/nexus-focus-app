import { useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Cloud,
  FolderOpen,
  HardDrive,
  Link2,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getPlatform } from '@/platform';
import { exportCombinedWorkspaceZip } from '@/services/assets/combinedBackup.service';
import {
  DEFAULT_STORAGE_POLICIES,
  formatBytes,
} from '@/services/assets/storagePolicy';
import { useLocalAssetsStore } from '@/stores/useLocalAssetsStore';
import { useSyncStore } from '@/stores/useSyncStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';

/**
 * Storage Management settings section displaying local asset library path,
 * storage usage, missing-file verification/relinking, default storage policies,
 * cloud sync ownership notice, and local/combined backup controls.
 */
export function StorageManagementSection() {
  const platform = getPlatform();
  const isDesktop = platform.runtime.isDesktop;

  const workspaceMode = useWorkspaceStore((s) => s.mode);
  const syncStatus = useSyncStore((s) => s.status);

  const rootDir = useLocalAssetsStore((s) => s.rootDir);
  const assets = useLocalAssetsStore((s) => s.assets);
  const lastBackupAt = useLocalAssetsStore((s) => s.lastBackupAt);
  const lastBackupPath = useLocalAssetsStore((s) => s.lastBackupPath);
  const verifying = useLocalAssetsStore((s) => s.verifying);
  const lastError = useLocalAssetsStore((s) => s.lastError);
  const pickAndSetRootDirectory = useLocalAssetsStore(
    (s) => s.pickAndSetRootDirectory,
  );
  const ensureRootDirectory = useLocalAssetsStore((s) => s.ensureRootDirectory);
  const verifyAssets = useLocalAssetsStore((s) => s.verifyAssets);
  const relinkAsset = useLocalAssetsStore((s) => s.relinkAsset);
  const backupAssetLibrary = useLocalAssetsStore((s) => s.backupAssetLibrary);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const missingAssets = assets.filter((a) => a.missing);
  const totalBytes = assets.reduce(
    (sum, a) => (a.missing ? sum : sum + a.sizeBytes),
    0,
  );

  const runAction = async (
    key: string,
    fn: () => Promise<string | null>,
  ) => {
    setBusyAction(key);
    setActionError(null);
    setStatusMessage(null);
    try {
      const msg = await fn();
      if (msg) setStatusMessage(msg);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Storage operation failed.',
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenFolder = () =>
    void runAction('open-dir', async () => {
      const dir = rootDir ?? (await ensureRootDirectory());
      if (platform.filesystem.openInExternalEditor) {
        await platform.filesystem.openInExternalEditor(dir, 'system');
      }
      return null;
    });

  const handleChangeDir = () =>
    void runAction('change-dir', async () => {
      const picked = await pickAndSetRootDirectory();
      return picked ? `Local asset directory set to ${picked}.` : null;
    });

  const handleVerify = () =>
    void runAction('verify', async () => {
      const res = await verifyAssets();
      return `Verified ${assets.length} local asset(s): ${res.missingCount} missing, ${formatBytes(res.totalBytes)} on disk.`;
    });

  const handleBackupLocal = () =>
    void runAction('backup-local', async () => {
      const res = await backupAssetLibrary();
      return res
        ? `Backed up ${res.fileCount} file(s) (${formatBytes(res.totalBytes)}) to ${res.backupPath}.`
        : null;
    });

  const handleCombinedExport = () =>
    void runAction('combined-zip', async () => {
      const res = await exportCombinedWorkspaceZip();
      return `Exported ${res.noteCount} note(s) and ${res.assetCount} local asset(s)${
        res.skippedMissingCount > 0
          ? ` (${res.skippedMissingCount} missing skipped)`
          : ''
      }.`;
    });

  const displayError = actionError || lastError;

  return (
    <section
      className="space-y-3"
      aria-label="Hybrid Storage Management"
    >
      <div>
        <h2 className="text-sm font-medium text-foreground">
          Storage Management
        </h2>
        <p className="text-xs text-muted-foreground">
          Manage your device-local asset library, missing file detection, default
          storage policies, and backups. Local files are never uploaded
          automatically by cloud sync.
        </p>
      </div>

      <div className="divide-y divide-border rounded-lg border border-border bg-card">
        {/* Local Asset Directory */}
        <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <p className="text-sm font-medium text-foreground">
                Local Asset Directory
              </p>
              <span className="rounded border border-border bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                {isDesktop ? 'Local Only' : 'Desktop only'}
              </span>
            </div>
            <p className="truncate text-xs text-muted-foreground">
              {isDesktop
                ? rootDir || 'Default app data directory will be created on first paste/import.'
                : 'Local asset directories are available in Nexus Desktop (Windows & Linux).'}
            </p>
            <p className="text-[11px] text-muted-foreground/80">
              Usage: {formatBytes(totalBytes)} across {assets.length}{' '}
              {assets.length === 1 ? 'indexed file' : 'indexed files'}
            </p>
          </div>

          {isDesktop ? (
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busyAction !== null}
                onClick={handleChangeDir}
              >
                {busyAction === 'change-dir' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Change Directory</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busyAction !== null}
                onClick={handleOpenFolder}
              >
                <span>Open in File Manager</span>
              </Button>
            </div>
          ) : null}
        </div>

        {/* Cloud Sync Ownership Status */}
        <div className="flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Cloud className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <p className="text-sm font-medium text-foreground">
                Cloud Synchronization Status
              </p>
              <span className="rounded border border-border bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                {workspaceMode === 'local' ? 'Local Workspace' : syncStatus.state}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              {workspaceMode === 'local'
                ? 'Active workspace is stored locally on disk. Cloud sync is paused.'
                : `Notes and metadata sync via Dexie/Supabase (pending changes: ${syncStatus.pendingCount}). Local binary assets are NOT backed up by cloud sync.`}
            </p>
          </div>
        </div>

        {/* Missing Local Assets */}
        {isDesktop ? (
          <div className="space-y-2.5 px-4 py-3.5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle
                  className={
                    missingAssets.length > 0
                      ? 'h-4 w-4 text-amber-400'
                      : 'h-4 w-4 text-muted-foreground'
                  }
                  aria-hidden="true"
                />
                <p className="text-sm font-medium text-foreground">
                  Missing Local Assets
                </p>
                <span className="rounded border border-border bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                  {missingAssets.length}
                </span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={verifying || busyAction !== null}
                onClick={handleVerify}
              >
                {verifying || busyAction === 'verify' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Verify Files</span>
              </Button>
            </div>

            {missingAssets.length > 0 ? (
              <div className="divide-y divide-border rounded-md border border-amber-500/30 bg-amber-500/5">
                {missingAssets.map((asset) => (
                  <div
                    key={asset.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">
                        {asset.fileName}
                      </p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {asset.relativePath}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        void runAction(`relink-${asset.id}`, async () => {
                          const updated = await relinkAsset(asset.id);
                          return updated ? `Relinked "${updated.fileName}".` : null;
                        })
                      }
                      className="h-7 shrink-0 gap-1 text-[11px]"
                    >
                      <Link2 className="h-3 w-3" aria-hidden="true" />
                      <span>Relink</span>
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                All indexed local files are present on disk.
              </p>
            )}
          </div>
        ) : null}

        {/* Local Backup & Combined Export */}
        {isDesktop ? (
          <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2">
                <Archive className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <p className="text-sm font-medium text-foreground">
                  Local Asset Backup &amp; Combined Export
                </p>
              </div>
              <p className="truncate text-xs text-muted-foreground">
                {lastBackupAt
                  ? `Last local asset backup: ${new Date(lastBackupAt).toLocaleString()}${
                      lastBackupPath ? ` (${lastBackupPath})` : ''
                    }`
                  : 'No local asset backup recorded yet on this device.'}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!rootDir || busyAction !== null}
                onClick={handleBackupLocal}
              >
                {busyAction === 'backup-local' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <HardDrive className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Back Up Assets</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busyAction !== null}
                onClick={handleCombinedExport}
              >
                {busyAction === 'combined-zip' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Export Combined (.zip)</span>
              </Button>
            </div>
          </div>
        ) : null}

        {/* Default File Storage Policies */}
        <div className="space-y-2.5 px-4 py-3.5">
          <p className="text-sm font-medium text-foreground">
            Default File Storage Policies
          </p>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
            {DEFAULT_STORAGE_POLICIES.map((policy) => (
              <div
                key={policy.id}
                className="space-y-1 rounded-md border border-border/80 bg-background/50 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-foreground">
                    {policy.title}
                  </span>
                  <span className="rounded border border-border bg-muted/50 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                    {policy.behaviorLabel}
                  </span>
                </div>
                <p className="font-mono text-[10px] text-muted-foreground">
                  {policy.extensions}
                </p>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  {policy.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {statusMessage ? (
        <p className="text-xs text-muted-foreground">{statusMessage}</p>
      ) : null}
      {displayError ? (
        <p className="text-xs text-rose-400">{displayError}</p>
      ) : null}
    </section>
  );
}
