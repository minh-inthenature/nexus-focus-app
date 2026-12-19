import { getPlatform, type LocalBackupWriteResult } from '@/platform';
import {
  useDesktopSettingsStore,
  type AutoBackupSchedule,
} from '@/stores/useDesktopSettingsStore';
import {
  buildFullBackupZipBlob,
  inspectBackupArchive,
  type BackupManifest,
} from './backup.service';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Returns true if an automatic local backup is due according to the configured
 * daily or weekly cadence.
 */
export function isAutoBackupDue(
  schedule: AutoBackupSchedule,
  lastAutoBackupAt: string | null,
  nowMs = Date.now(),
): boolean {
  if (!lastAutoBackupAt) return true;
  const lastMs = Date.parse(lastAutoBackupAt);
  if (!Number.isFinite(lastMs)) return true;
  const intervalMs = schedule === 'weekly' ? 7 * DAY_MS : DAY_MS;
  return nowMs - lastMs >= intervalMs;
}

export interface AutoBackupRunResult {
  readonly manifest: BackupManifest;
  readonly writeResult: LocalBackupWriteResult;
}

/**
 * Builds a complete backup archive, verifies its ZIP & manifest integrity
 * via `inspectBackupArchive()` BEFORE touching disk, writes it atomically to
 * the user-selected desktop backup folder, and prunes older snapshots while
 * always preserving at least one valid backup.
 */
export async function runLocalAutoBackupNow(
  directoryOverride?: string,
): Promise<AutoBackupRunResult> {
  const platform = getPlatform();
  if (!platform.runtime.isDesktop || !platform.desktop) {
    throw new Error('Automatic local backups are only supported on Nexus Desktop.');
  }

  const settings = useDesktopSettingsStore.getState();
  const directory = directoryOverride ?? settings.autoBackupDirectory;
  if (!directory) {
    throw new Error('Select a backup directory before creating a local backup.');
  }

  const { blob, manifest } = await buildFullBackupZipBlob();
  await inspectBackupArchive(blob);

  const bytes = new Uint8Array(await blob.arrayBuffer());
  const safeStamp = new Date()
    .toISOString()
    .replace(/[:.]/g, '-')
    .replace(/Z$/, 'Z');
  const fileName = `nexus-auto-backup-${safeStamp}.zip`;

  const writeResult = await platform.desktop.writeLocalBackup({
    directory,
    fileName,
    bytes,
    retentionCount: Math.max(1, settings.autoBackupRetentionCount),
  });

  useDesktopSettingsStore.getState().setLastAutoBackupAt(manifest.exportedAt);

  return {
    manifest,
    writeResult,
  };
}
