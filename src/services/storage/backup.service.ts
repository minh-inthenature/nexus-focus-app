import type JSZip from 'jszip';
import { getPlatform } from '@/platform';
import {
  extractAttachmentIds,
  extractTags,
  extractWikiLinks,
  sanitizeFileName,
} from '@/features/notes/utils/markdown';
import {
  listActiveWorkspaceAttachments,
  sanitizeAttachmentFileName,
  validateAttachmentFile,
} from './attachment.service';
import { listCalendarEvents } from './calendarEvents.repository';
import {
  createUuid,
  db,
  type AttachmentRecord,
  type CalendarEventRecord,
  type FocusSessionRecord,
  type FolderRecord,
  type HabitLogRecord,
  type HabitRecord,
  type NoteLinkRecord,
  type NoteRecord,
  type SkillRecord,
  type SkillTopicRecord,
  type TaskRecord,
} from './db';
import { listFocusSessions } from './focusSessions.repository';
import { buildFolderPathMap, listFolders } from './folders.repository';
import { listHabits, listHabitLogs } from './habits.repository';
import { listNotes } from './notes.repository';
import { listSkills, listSkillTopics } from './skills.repository';
import { listTasks } from './tasks.repository';
import { habitLogEntityId } from '@/services/sync/habitKeys';
import {
  enqueueSyncChangeInTx,
  notifySyncQueueMutated,
} from '@/services/sync/syncQueue';
import { isLocalWorkspaceActive } from '@/stores/useWorkspaceStore';

export const NEXUS_BACKUP_FORMAT = 'nexus-backup' as const;
export const NEXUS_BACKUP_SCHEMA_VERSION = 2;
export const NEXUS_APP_VERSION = '2.3.0-rc.1';

export interface BackupManifest {
  readonly format: typeof NEXUS_BACKUP_FORMAT;
  readonly schemaVersion: number;
  readonly appVersion: string;
  readonly exportedAt: string;
  readonly counts: {
    readonly notes: number;
    readonly folders: number;
    readonly attachments: number;
    readonly tasks: number;
    readonly calendarEvents: number;
    readonly habits?: number;
    readonly habitLogs?: number;
    readonly focusSessions?: number;
    readonly skills?: number;
    readonly skillTopics?: number;
  };
}

export interface BackupAttachmentMeta {
  readonly id: string;
  readonly noteId: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly size: number;
  readonly createdAt: string;
  readonly archivePath: string;
}

export interface BackupSettingsSnapshot {
  readonly themePreference?: string;
  readonly dashboardStoreRaw?: string;
  readonly tasksStoreRaw?: string;
  readonly calendarStoreRaw?: string;
}

export interface BackupSnapshotInput {
  readonly folders: readonly FolderRecord[];
  readonly notes: readonly NoteRecord[];
  readonly attachments: readonly AttachmentRecord[];
  readonly tasks: readonly TaskRecord[];
  readonly calendarEvents: readonly CalendarEventRecord[];
  readonly habits?: readonly HabitRecord[];
  readonly habitLogs?: readonly HabitLogRecord[];
  readonly focusSessions?: readonly FocusSessionRecord[];
  readonly skills?: readonly SkillRecord[];
  readonly skillTopics?: readonly SkillTopicRecord[];
  readonly settings?: BackupSettingsSnapshot;
}

export interface ParsedBackupInspection {
  readonly manifest: BackupManifest;
  readonly warnings: readonly string[];
  readonly folders: readonly FolderRecord[];
  readonly notes: readonly NoteRecord[];
  readonly attachmentsMeta: readonly BackupAttachmentMeta[];
  readonly tasks: readonly TaskRecord[];
  readonly calendarEvents: readonly CalendarEventRecord[];
  readonly habits: readonly HabitRecord[];
  readonly habitLogs: readonly HabitLogRecord[];
  readonly focusSessions: readonly FocusSessionRecord[];
  readonly skills: readonly SkillRecord[];
  readonly skillTopics: readonly SkillTopicRecord[];
  readonly settings: BackupSettingsSnapshot;
  readonly binaryBlobsByAttachmentId: ReadonlyMap<string, Blob>;
}

export type BackupRestoreMode = 'merge' | 'replace';

export interface BackupRestoreSummary {
  readonly mode: BackupRestoreMode;
  readonly foldersRestored: number;
  readonly notesRestored: number;
  readonly attachmentsRestored: number;
  readonly tasksRestored: number;
  readonly calendarEventsRestored: number;
  readonly habitsRestored?: number;
  readonly habitLogsRestored?: number;
  readonly focusSessionsRestored?: number;
  readonly skillsRestored?: number;
  readonly skillTopicsRestored?: number;
  readonly settingsRestored: boolean;
}

const THEME_STORAGE_KEY = 'nexus-theme';
const DASHBOARD_STORAGE_KEY = 'nexus-dashboard-ui-store';
const TASKS_STORAGE_KEY = 'nexus-tasks-ui-store';
const CALENDAR_STORAGE_KEY = 'nexus-calendar-ui-store';

function readSafeUiSettings(): BackupSettingsSnapshot {
  if (typeof window === 'undefined' || !window.localStorage) {
    return {};
  }
  try {
    const themePreference = window.localStorage.getItem(THEME_STORAGE_KEY);
    const dashboardStoreRaw = window.localStorage.getItem(
      DASHBOARD_STORAGE_KEY,
    );
    const tasksStoreRaw = window.localStorage.getItem(TASKS_STORAGE_KEY);
    const calendarStoreRaw = window.localStorage.getItem(CALENDAR_STORAGE_KEY);

    return {
      ...(themePreference ? { themePreference } : {}),
      ...(dashboardStoreRaw ? { dashboardStoreRaw } : {}),
      ...(tasksStoreRaw ? { tasksStoreRaw } : {}),
      ...(calendarStoreRaw ? { calendarStoreRaw } : {}),
    };
  } catch {
    return {};
  }
}

function writeSafeUiSettings(settings: BackupSettingsSnapshot): boolean {
  if (typeof window === 'undefined' || !window.localStorage) {
    return false;
  }
  let wroteAny = false;
  try {
    if (
      settings.themePreference &&
      ['light', 'dark', 'forest', 'system'].includes(settings.themePreference)
    ) {
      window.localStorage.setItem(THEME_STORAGE_KEY, settings.themePreference);
      wroteAny = true;
    }
    if (settings.dashboardStoreRaw) {
      JSON.parse(settings.dashboardStoreRaw);
      window.localStorage.setItem(
        DASHBOARD_STORAGE_KEY,
        settings.dashboardStoreRaw,
      );
      wroteAny = true;
    }
    if (settings.tasksStoreRaw) {
      JSON.parse(settings.tasksStoreRaw);
      window.localStorage.setItem(TASKS_STORAGE_KEY, settings.tasksStoreRaw);
      wroteAny = true;
    }
    if (settings.calendarStoreRaw) {
      JSON.parse(settings.calendarStoreRaw);
      window.localStorage.setItem(
        CALENDAR_STORAGE_KEY,
        settings.calendarStoreRaw,
      );
      wroteAny = true;
    }
  } catch {
    // Ignore malformed optional UI preference entries
  }
  return wroteAny;
}

function getUniquePath(candidate: string, used: Set<string>): string {
  if (!used.has(candidate.toLowerCase())) {
    used.add(candidate.toLowerCase());
    return candidate;
  }
  const dotIdx = candidate.lastIndexOf('.');
  const slashIdx = candidate.lastIndexOf('/');
  const hasExt = dotIdx > slashIdx;
  const base = hasExt ? candidate.slice(0, dotIdx) : candidate;
  const ext = hasExt ? candidate.slice(dotIdx) : '';
  let n = 2;
  while (used.has(`${base} (${n})${ext}`.toLowerCase())) {
    n += 1;
  }
  const unique = `${base} (${n})${ext}`;
  used.add(unique.toLowerCase());
  return unique;
}

/**
 * Generates a portable full-workspace ZIP archive containing:
 * - `manifest.json` describing format & counts
 * - Human-browseable `notes/.../*.md` with relative `./attachments/...` links
 * - Binary `attachments/...` files
 * - Structured JSON snapshots in `data/` (folders, notes, attachments, tasks, calendar_events, non-sensitive UI settings)
 */
export async function buildFullBackupZipBlob(
  inputSnapshot?: BackupSnapshotInput,
): Promise<{ blob: Blob; manifest: BackupManifest }> {
  let snapshot: BackupSnapshotInput;
  if (inputSnapshot) {
    snapshot = inputSnapshot;
  } else {
    const notes = await listNotes();
    const [
      folders,
      attachments,
      tasks,
      calendarEvents,
      habits,
      habitLogs,
      focusSessions,
      skills,
      skillTopics,
    ] = await Promise.all([
      listFolders(),
      listActiveWorkspaceAttachments(notes),
      listTasks(),
      listCalendarEvents(),
      listHabits(),
      listHabitLogs(),
      listFocusSessions(),
      listSkills(),
      listSkillTopics(),
    ]);
    snapshot = {
      folders,
      notes,
      attachments,
      tasks,
      calendarEvents,
      habits,
      habitLogs,
      focusSessions,
      skills,
      skillTopics,
      settings: readSafeUiSettings(),
    };
  }

  const { default: JSZipCtor } = await import('jszip');
  const zip = new JSZipCtor();
  const folderPathMap = buildFolderPathMap(snapshot.folders);
  const usedPortablePaths = new Set<string>();
  const attachmentPaths = new Map<string, string>();
  const attachmentsMeta: BackupAttachmentMeta[] = [];

  for (const att of snapshot.attachments) {
    const safeName = sanitizeAttachmentFileName(att.fileName);
    const archivePath = getUniquePath(
      `attachments/${att.id}-${safeName}`,
      usedPortablePaths,
    );
    attachmentPaths.set(att.id, archivePath);
    attachmentsMeta.push({
      id: att.id,
      noteId: att.noteId,
      fileName: safeName,
      mimeType: att.mimeType,
      size: att.size,
      createdAt: att.createdAt,
      archivePath,
    });
    zip.file(archivePath, att.data);
  }

  for (const note of snapshot.notes) {
    const folderSegments = note.folderId
      ? (folderPathMap.get(note.folderId) ?? '')
          .split('/')
          .filter(Boolean)
          .map((s) => sanitizeFileName(s))
      : [];
    const safeTitle = sanitizeFileName(note.title);
    const rawRelPath =
      folderSegments.length > 0
        ? `notes/${folderSegments.join('/')}/${safeTitle}.md`
        : `notes/${safeTitle}.md`;
    const uniqueNotePath = getUniquePath(rawRelPath, usedPortablePaths);

    const depth = folderSegments.length + 1; // nested under `notes/`
    const prefix = '../'.repeat(depth);
    let markdown = note.content;
    for (const attId of extractAttachmentIds(markdown)) {
      const archivePath = attachmentPaths.get(attId);
      if (archivePath) {
        markdown = markdown.replaceAll(
          `nexus-attachment://${attId}`,
          `${prefix}${archivePath}`,
        );
      }
    }
    zip.file(uniqueNotePath, markdown);
  }

  const manifest: BackupManifest = {
    format: NEXUS_BACKUP_FORMAT,
    schemaVersion: NEXUS_BACKUP_SCHEMA_VERSION,
    appVersion: NEXUS_APP_VERSION,
    exportedAt: new Date().toISOString(),
    counts: {
      notes: snapshot.notes.length,
      folders: snapshot.folders.length,
      attachments: snapshot.attachments.length,
      tasks: snapshot.tasks.length,
      calendarEvents: snapshot.calendarEvents.length,
      ...(snapshot.habits !== undefined
        ? { habits: snapshot.habits.length }
        : {}),
      ...(snapshot.habitLogs !== undefined
        ? { habitLogs: snapshot.habitLogs.length }
        : {}),
      ...(snapshot.focusSessions !== undefined
        ? { focusSessions: snapshot.focusSessions.length }
        : {}),
      ...(snapshot.skills !== undefined
        ? { skills: snapshot.skills.length }
        : {}),
      ...(snapshot.skillTopics !== undefined
        ? { skillTopics: snapshot.skillTopics.length }
        : {}),
    },
  };

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file(
    'README.txt',
    [
      'Nexus Full Workspace Backup Archive',
      `Exported: ${manifest.exportedAt}`,
      `Schema Version: ${manifest.schemaVersion}`,
      '',
      '- Browse `notes/` with any Markdown editor.',
      '- Referenced attachments reside in `attachments/`.',
      '- `data/` contains lossless JSON records for Nexus restore (Settings -> Data Backup & Recovery).',
      '- Authentication tokens, credentials, and encryption keys are never included in backups.',
    ].join('\n'),
  );

  // Strip sync revision/token internals except core domain fields
  zip.file('data/folders.json', JSON.stringify(snapshot.folders, null, 2));
  zip.file('data/notes.json', JSON.stringify(snapshot.notes, null, 2));
  zip.file('data/attachments.json', JSON.stringify(attachmentsMeta, null, 2));
  zip.file('data/tasks.json', JSON.stringify(snapshot.tasks, null, 2));
  zip.file(
    'data/calendar_events.json',
    JSON.stringify(snapshot.calendarEvents, null, 2),
  );
  zip.file('data/habits.json', JSON.stringify(snapshot.habits ?? [], null, 2));
  zip.file(
    'data/habit_logs.json',
    JSON.stringify(snapshot.habitLogs ?? [], null, 2),
  );
  zip.file(
    'data/focus_sessions.json',
    JSON.stringify(snapshot.focusSessions ?? [], null, 2),
  );
  zip.file('data/skills.json', JSON.stringify(snapshot.skills ?? [], null, 2));
  zip.file(
    'data/skill_topics.json',
    JSON.stringify(snapshot.skillTopics ?? [], null, 2),
  );
  zip.file(
    'data/settings.json',
    JSON.stringify(snapshot.settings ?? {}, null, 2),
  );

  const blob = await zip.generateAsync({ type: 'blob' });
  return { blob, manifest };
}

/**
 * Generates and downloads a complete Nexus backup ZIP archive cleanly.
 */
export async function downloadFullBackupZip(): Promise<BackupManifest> {
  const { blob, manifest } = await buildFullBackupZipBlob();
  const dateStamp = new Date().toISOString().slice(0, 10);
  await getPlatform().filesystem.saveFile({
    defaultFileName: `nexus-backup-${dateStamp}.zip`,
    data: blob,
    mimeType: 'application/zip',
    filters: [{ name: 'Nexus Backup Archive', extensions: ['zip'] }],
  });
  return manifest;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readJsonFromZip<T>(
  zip: JSZip,
  path: string,
  required = true,
): Promise<T | null> {
  const file = zip.file(path);
  if (!file) {
    if (required) {
      throw new Error(`Invalid backup archive: missing "${path}".`);
    }
    return null;
  }
  const text = await file.async('string');
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Invalid backup archive: "${path}" contains malformed JSON.`);
  }
}

function validateArrayField<T>(
  raw: unknown,
  label: string,
  predicate: (item: Record<string, unknown>) => boolean,
): T[] {
  if (!Array.isArray(raw)) {
    throw new Error(`Invalid backup archive: "${label}" must be a JSON array.`);
  }
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!isObjectRecord(entry) || !predicate(entry)) {
      throw new Error(
        `Invalid backup archive: malformed record in "${label}" at index ${i}.`,
      );
    }
  }
  return raw as T[];
}

/**
 * Parses and strictly validates a Nexus backup ZIP archive before touching
 * any existing local IndexedDB records.
 */
export async function inspectBackupArchive(
  archive: Blob | ArrayBuffer | Uint8Array,
): Promise<ParsedBackupInspection> {
  let zip: JSZip;
  try {
    const { default: JSZipCtor } = await import('jszip');
    zip = await JSZipCtor.loadAsync(archive);
  } catch {
    throw new Error('Selected file is not a readable ZIP archive.');
  }

  const rawManifest = await readJsonFromZip<Record<string, unknown>>(
    zip,
    'manifest.json',
    true,
  );
  if (
    !isObjectRecord(rawManifest) ||
    rawManifest.format !== NEXUS_BACKUP_FORMAT ||
    typeof rawManifest.schemaVersion !== 'number'
  ) {
    throw new Error('Invalid backup archive: unrecognized manifest format.');
  }
  if (
    rawManifest.schemaVersion < 1 ||
    rawManifest.schemaVersion > NEXUS_BACKUP_SCHEMA_VERSION
  ) {
    throw new Error(
      `Unsupported backup schema version (${rawManifest.schemaVersion}). Please upgrade Nexus before restoring.`,
    );
  }

  const manifest = rawManifest as unknown as BackupManifest;
  const warnings: string[] = [];

  const rawFolders = await readJsonFromZip<unknown>(
    zip,
    'data/folders.json',
    true,
  );
  const folders = validateArrayField<FolderRecord>(
    rawFolders,
    'data/folders.json',
    (item) => typeof item.id === 'string' && typeof item.name === 'string',
  );

  const rawNotes = await readJsonFromZip<unknown>(zip, 'data/notes.json', true);
  const notes = validateArrayField<NoteRecord>(
    rawNotes,
    'data/notes.json',
    (item) =>
      typeof item.id === 'string' &&
      typeof item.title === 'string' &&
      typeof item.content === 'string',
  );

  const rawTasks = await readJsonFromZip<unknown>(zip, 'data/tasks.json', true);
  const tasks = validateArrayField<TaskRecord>(
    rawTasks,
    'data/tasks.json',
    (item) => typeof item.id === 'string' && typeof item.title === 'string',
  );

  const rawEvents = await readJsonFromZip<unknown>(
    zip,
    'data/calendar_events.json',
    true,
  );
  const calendarEvents = validateArrayField<CalendarEventRecord>(
    rawEvents,
    'data/calendar_events.json',
    (item) =>
      typeof item.id === 'string' &&
      typeof item.title === 'string' &&
      typeof item.startAt === 'string' &&
      typeof item.endAt === 'string' &&
      !Number.isNaN(Date.parse(item.startAt)) &&
      !Number.isNaN(Date.parse(item.endAt)) &&
      Date.parse(item.endAt) >= Date.parse(item.startAt),
  );

  const rawAttachments = await readJsonFromZip<unknown>(
    zip,
    'data/attachments.json',
    true,
  );
  const attachmentsMeta = validateArrayField<BackupAttachmentMeta>(
    rawAttachments,
    'data/attachments.json',
    (item) =>
      typeof item.id === 'string' &&
      typeof item.noteId === 'string' &&
      typeof item.fileName === 'string' &&
      typeof item.archivePath === 'string',
  );

  const SAFE_ARCHIVE_PATH_RE = /^attachments\/[^/\\]+$/;
  const MAX_BACKUP_TOTAL_BYTES = 100 * 1024 * 1024; // 100 MB budget (AUD-029)
  let totalExtractedBytes = 0;

  const binaryBlobsByAttachmentId = new Map<string, Blob>();
  for (const meta of attachmentsMeta) {
    if (!SAFE_ARCHIVE_PATH_RE.test(meta.archivePath)) {
      throw new Error(
        `Invalid backup archive: unsafe attachment path "${meta.archivePath}".`,
      );
    }
    const entry = zip.file(meta.archivePath);
    if (!entry) {
      warnings.push(
        `Missing binary attachment "${meta.fileName}" (${meta.archivePath}).`,
      );
      continue;
    }
    const bytes = await entry.async('uint8array');
    totalExtractedBytes += bytes.byteLength;
    if (totalExtractedBytes > MAX_BACKUP_TOTAL_BYTES) {
      throw new Error(
        'Invalid backup archive: extracted attachments exceed the 100 MB safety limit.',
      );
    }
    const safeBytes = new Uint8Array(bytes.byteLength);
    safeBytes.set(bytes);
    const blob = new Blob([safeBytes], {
      type: meta.mimeType || 'application/octet-stream',
    });
    const safeName = sanitizeAttachmentFileName(meta.fileName);
    validateAttachmentFile(blob, safeName);
    binaryBlobsByAttachmentId.set(meta.id, blob);
  }

  const rawHabits = await readJsonFromZip<unknown>(zip, 'data/habits.json', false);
  const habits =
    rawHabits === null
      ? []
      : validateArrayField<HabitRecord>(
          rawHabits,
          'data/habits.json',
          (item) => typeof item.id === 'string' && typeof item.title === 'string',
        );

  const rawHabitLogs = await readJsonFromZip<unknown>(
    zip,
    'data/habit_logs.json',
    false,
  );
  const habitLogs =
    rawHabitLogs === null
      ? []
      : validateArrayField<HabitLogRecord>(
          rawHabitLogs,
          'data/habit_logs.json',
          (item) =>
            typeof item.id === 'string' &&
            typeof item.habitId === 'string' &&
            typeof item.completedDate === 'string',
        );

  const rawFocusSessions = await readJsonFromZip<unknown>(
    zip,
    'data/focus_sessions.json',
    false,
  );
  const focusSessions =
    rawFocusSessions === null
      ? []
      : validateArrayField<FocusSessionRecord>(
          rawFocusSessions,
          'data/focus_sessions.json',
          (item) =>
            typeof item.id === 'string' &&
            typeof item.durationMinutes === 'number' &&
            typeof item.completedAt === 'string',
        );

  const rawSkills = await readJsonFromZip<unknown>(zip, 'data/skills.json', false);
  const skills =
    rawSkills === null
      ? []
      : validateArrayField<SkillRecord>(
          rawSkills,
          'data/skills.json',
          (item) => typeof item.id === 'string' && typeof item.name === 'string',
        );

  const rawSkillTopics = await readJsonFromZip<unknown>(
    zip,
    'data/skill_topics.json',
    false,
  );
  const skillTopics =
    rawSkillTopics === null
      ? []
      : validateArrayField<SkillTopicRecord>(
          rawSkillTopics,
          'data/skill_topics.json',
          (item) =>
            typeof item.id === 'string' &&
            typeof item.skill_id === 'string' &&
            typeof item.title === 'string',
        );

  const rawSettings = await readJsonFromZip<BackupSettingsSnapshot>(
    zip,
    'data/settings.json',
    false,
  );

  return {
    manifest,
    warnings,
    folders,
    notes,
    attachmentsMeta,
    tasks,
    calendarEvents,
    habits,
    habitLogs,
    focusSessions,
    skills,
    skillTopics,
    settings: isObjectRecord(rawSettings)
      ? (rawSettings as BackupSettingsSnapshot)
      : {},
    binaryBlobsByAttachmentId,
  };
}

/**
 * Validates and restores a Nexus backup archive into IndexedDB using either
 * `'merge'` (upsert without removing existing records) or `'replace'`
 * (clears existing cloud workspace tables and enqueues delete tombstones for removed records).
 */
export async function restoreBackupArchive(
  archive: Blob | ArrayBuffer | Uint8Array,
  mode: BackupRestoreMode,
): Promise<BackupRestoreSummary> {
  if (isLocalWorkspaceActive()) {
    throw new Error(
      'Direct ZIP restore into a Local Workspace is not supported yet. Switch to Cloud Workspace to restore into Cloud without affecting your Local Workspace.',
    );
  }

  const inspected = await inspectBackupArchive(archive);
  const now = new Date().toISOString();

  await db.transaction(
    'rw',
    [
      db.folders,
      db.notes,
      db.note_links,
      db.tags,
      db.note_tags,
      db.attachments,
      db.tasks,
      db.calendar_events,
      db.habits,
      db.habit_logs,
      db.focus_sessions,
      db.skills,
      db.skill_topics,
      db.note_revisions,
      db.drive_note_mappings,
      db.sync_conflicts,
      db.sync_changes,
    ],
    async () => {
      if (mode === 'replace') {
        const [
          prevFolders,
          prevNotes,
          prevTasks,
          prevEvents,
          prevAttachments,
          prevHabits,
          prevHabitLogs,
          prevFocusSessions,
          prevSkills,
          prevSkillTopics,
        ] = await Promise.all([
          db.folders.toArray(),
          db.notes.toArray(),
          db.tasks.toArray(),
          db.calendar_events.toArray(),
          db.attachments.toArray(),
          db.habits.toArray(),
          db.habit_logs.toArray(),
          db.focus_sessions.toArray(),
          db.skills.toArray(),
          db.skill_topics.toArray(),
        ]);

        await Promise.all([
          db.folders.clear(),
          db.notes.clear(),
          db.note_links.clear(),
          db.tags.clear(),
          db.note_tags.clear(),
          db.attachments.clear(),
          db.tasks.clear(),
          db.calendar_events.clear(),
          db.habits.clear(),
          db.habit_logs.clear(),
          db.focus_sessions.clear(),
          db.skills.clear(),
          db.skill_topics.clear(),
          db.note_revisions.clear(),
          db.drive_note_mappings.clear(),
          db.sync_conflicts.clear(),
          db.sync_changes.clear(),
        ]);

        const incomingFolderIds = new Set(inspected.folders.map((r) => r.id));
        const incomingNoteIds = new Set(inspected.notes.map((r) => r.id));
        const incomingTaskIds = new Set(inspected.tasks.map((r) => r.id));
        const incomingEventIds = new Set(
          inspected.calendarEvents.map((r) => r.id),
        );
        const incomingAttIds = new Set(
          inspected.attachmentsMeta.map((r) => r.id),
        );
        const incomingHabitIds = new Set(inspected.habits.map((r) => r.id));
        const incomingHabitLogKeys = new Set(
          inspected.habitLogs.map((r) =>
            habitLogEntityId(r.habitId, r.completedDate),
          ),
        );
        const incomingFocusIds = new Set(
          inspected.focusSessions.map((r) => r.id),
        );
        const incomingSkillIds = new Set(inspected.skills.map((r) => r.id));
        const incomingTopicIds = new Set(
          inspected.skillTopics.map((r) => r.id),
        );

        for (const f of prevFolders) {
          if (!f.deletedAt && !incomingFolderIds.has(f.id)) {
            const nextRev = (f.revision ?? 1) + 1;
            await db.folders.put({
              ...f,
              revision: nextRev,
              updatedAt: now,
              deletedAt: now,
            });
            await enqueueSyncChangeInTx('folder', f.id, 'delete', nextRev);
          }
        }
        for (const n of prevNotes) {
          if (!n.deletedAt && !incomingNoteIds.has(n.id)) {
            const nextRev = (n.revision ?? 1) + 1;
            await db.notes.put({
              ...n,
              revision: nextRev,
              updatedAt: now,
              deletedAt: now,
            });
            await enqueueSyncChangeInTx('note', n.id, 'delete', nextRev);
          }
        }
        for (const t of prevTasks) {
          if (!t.deletedAt && !incomingTaskIds.has(t.id)) {
            const nextRev = (t.revision ?? 1) + 1;
            await db.tasks.put({
              ...t,
              revision: nextRev,
              updatedAt: now,
              deletedAt: now,
            });
            await enqueueSyncChangeInTx('task', t.id, 'delete', nextRev);
          }
        }
        for (const ev of prevEvents) {
          if (!ev.deletedAt && !incomingEventIds.has(ev.id)) {
            const nextRev = (ev.revision ?? 1) + 1;
            await db.calendar_events.put({
              ...ev,
              revision: nextRev,
              updatedAt: now,
              deletedAt: now,
            });
            await enqueueSyncChangeInTx(
              'calendar_event',
              ev.id,
              'delete',
              nextRev,
            );
          }
        }
        for (const att of prevAttachments) {
          if (!att.deletedAt && !incomingAttIds.has(att.id)) {
            await enqueueSyncChangeInTx('attachment', att.id, 'delete', 1);
          }
        }
        for (const h of prevHabits) {
          if (!incomingHabitIds.has(h.id)) {
            await enqueueSyncChangeInTx('habit', h.id, 'delete', 1);
          }
        }
        for (const hl of prevHabitLogs) {
          const key = habitLogEntityId(hl.habitId, hl.completedDate);
          if (!incomingHabitLogKeys.has(key)) {
            await enqueueSyncChangeInTx('habit_log', key, 'delete', 1);
          }
        }
        for (const fs of prevFocusSessions) {
          if (!incomingFocusIds.has(fs.id)) {
            await enqueueSyncChangeInTx('focus_session', fs.id, 'delete', 1);
          }
        }
        for (const s of prevSkills) {
          if (!s.deleted_at && !incomingSkillIds.has(s.id)) {
            await db.skills.put({
              ...s,
              updated_at: now,
              deleted_at: now,
            });
            await enqueueSyncChangeInTx('skills', s.id, 'delete', 1);
          }
        }
        for (const st of prevSkillTopics) {
          if (!st.deleted_at && !incomingTopicIds.has(st.id)) {
            await db.skill_topics.put({
              ...st,
              updated_at: now,
              deleted_at: now,
            });
            await enqueueSyncChangeInTx('skill_topics', st.id, 'delete', 1);
          }
        }
      }

      // 1. Folders
      for (const folder of inspected.folders) {
        const existing = await db.folders.get(folder.id);
        const rev = existing
          ? Math.max(existing.revision ?? 1, folder.revision ?? 1) + 1
          : (folder.revision ?? 1);
        await db.folders.put({
          ...folder,
          revision: rev,
          updatedAt: now,
        });
        await enqueueSyncChangeInTx(
          'folder',
          folder.id,
          existing ? 'update' : 'create',
          rev,
        );
      }

      // 2. Notes
      for (const note of inspected.notes) {
        const existing = await db.notes.get(note.id);
        const rev = existing
          ? Math.max(existing.revision, note.revision ?? 1) + 1
          : (note.revision ?? 1);
        await db.notes.put({
          ...note,
          revision: rev,
          updatedAt: now,
        });
        await enqueueSyncChangeInTx(
          'note',
          note.id,
          existing ? 'update' : 'create',
          rev,
        );
      }

      // 3. Rebuild links & tags across active notes
      const allActiveNotes = await db.notes
        .filter((n) => !n.deletedAt)
        .toArray();
      const allActiveFolders = await db.folders
        .filter((f) => !f.deletedAt)
        .toArray();
      const folderPathMap = buildFolderPathMap(allActiveFolders);

      await db.note_links.clear();
      await db.note_tags.clear();

      for (const note of allActiveNotes) {
        const parsedLinks = extractWikiLinks(note.content);
        const seen = new Set<string>();
        const newLinks: NoteLinkRecord[] = [];
        for (const link of parsedLinks) {
          const lower = link.target.trim().toLowerCase();
          if (!lower) continue;
          const match = allActiveNotes.find((candidate) => {
            if (lower.includes('/')) {
              const fp = candidate.folderId
                ? folderPathMap.get(candidate.folderId) ?? ''
                : '';
              const qualified = fp
                ? `${fp}/${candidate.title}`.toLowerCase()
                : candidate.title.toLowerCase();
              return qualified === lower;
            }
            return candidate.title.trim().toLowerCase() === lower;
          });
          const key = `${match?.id ?? 'unresolved'}::${lower}`;
          if (seen.has(key)) continue;
          seen.add(key);
          newLinks.push({
            id: createUuid(),
            sourceNoteId: note.id,
            targetNoteId: match?.id ?? null,
            targetTitle: link.target,
            rawText: link.raw,
            createdAt: now,
          });
        }
        if (newLinks.length > 0) {
          await db.note_links.bulkAdd(newLinks);
        }

        // AUD-029: Skip tag extraction on canvas/code notes so hex colors (#ff00aa) are not indexed as tags.
        if (note.type === 'canvas' || note.type === 'code') {
          continue;
        }
        for (const tagName of extractTags(note.content)) {
          let tag = await db.tags.where('name').equals(tagName).first();
          if (!tag) {
            tag = { id: createUuid(), name: tagName, createdAt: now };
            await db.tags.add(tag);
          }
          await db.note_tags.add({
            id: createUuid(),
            noteId: note.id,
            tagId: tag.id,
          });
        }
      }

      // 4. Attachments
      let restoredAttCount = 0;
      for (const meta of inspected.attachmentsMeta) {
        const blob = inspected.binaryBlobsByAttachmentId.get(meta.id);
        if (!blob) continue;
        const safeName = sanitizeAttachmentFileName(meta.fileName);
        await db.attachments.put({
          id: meta.id,
          noteId: meta.noteId,
          fileName: safeName,
          mimeType: meta.mimeType,
          size: blob.size,
          data: blob,
          createdAt: meta.createdAt || now,
        });
        await enqueueSyncChangeInTx('attachment', meta.id, 'create', 1);
        restoredAttCount += 1;
      }
      void restoredAttCount;

      // 5. Tasks (normalize arrays and strip stale remote metadata — AUD-029)
      for (const task of inspected.tasks) {
        const existing = await db.tasks.get(task.id);
        const rev = existing
          ? Math.max(existing.revision, task.revision ?? 1) + 1
          : (task.revision ?? 1);
        const {
          deletedAt: _deletedAt,
          lastSyncedRevision: _lastRev,
          lastSyncedUpdatedAt: _lastUpd,
          ...cleanTask
        } = task;
        void _deletedAt;
        void _lastRev;
        void _lastUpd;
        await db.tasks.put({
          ...cleanTask,
          tags: Array.isArray(task.tags) ? task.tags : [],
          linkedNoteIds: Array.isArray(task.linkedNoteIds)
            ? task.linkedNoteIds
            : [],
          revision: rev,
          updatedAt: now,
        });
        await enqueueSyncChangeInTx(
          'task',
          task.id,
          existing ? 'update' : 'create',
          rev,
        );
      }

      // 6. Calendar Events (normalize arrays and strip stale remote metadata — AUD-029)
      for (const ev of inspected.calendarEvents) {
        const existing = await db.calendar_events.get(ev.id);
        const rev = existing
          ? Math.max(existing.revision, ev.revision ?? 1) + 1
          : (ev.revision ?? 1);
        const {
          deletedAt: _evDel,
          lastSyncedRevision: _evLastRev,
          lastSyncedUpdatedAt: _evLastUpd,
          googleEventId: _gId,
          googleCalendarId: _gCalId,
          googleEtag: _gEtag,
          googleUpdatedAt: _gUpd,
          googleSyncedRevision: _gRev,
          ...cleanEv
        } = ev;
        void _evDel;
        void _evLastRev;
        void _evLastUpd;
        void _gId;
        void _gCalId;
        void _gEtag;
        void _gUpd;
        void _gRev;
        await db.calendar_events.put({
          ...cleanEv,
          linkedNoteIds: Array.isArray(ev.linkedNoteIds) ? ev.linkedNoteIds : [],
          linkedTaskIds: Array.isArray(ev.linkedTaskIds) ? ev.linkedTaskIds : [],
          revision: rev,
          updatedAt: now,
        });
        await enqueueSyncChangeInTx(
          'calendar_event',
          ev.id,
          existing ? 'update' : 'create',
          rev,
        );
      }

      // 7. Habits & Habit Logs
      for (const habit of inspected.habits) {
        const existing = await db.habits.get(habit.id);
        await db.habits.put({
          ...habit,
          updatedAt: now,
        });
        await enqueueSyncChangeInTx(
          'habit',
          habit.id,
          existing ? 'update' : 'create',
          1,
        );
      }
      for (const log of inspected.habitLogs) {
        await db.habit_logs.put(log);
        await enqueueSyncChangeInTx(
          'habit_log',
          habitLogEntityId(log.habitId, log.completedDate),
          'create',
          1,
        );
      }

      // 8. Focus Sessions
      for (const session of inspected.focusSessions) {
        const existing = await db.focus_sessions.get(session.id);
        await db.focus_sessions.put(session);
        await enqueueSyncChangeInTx(
          'focus_session',
          session.id,
          existing ? 'update' : 'create',
          1,
        );
      }

      // 9. Skills & Skill Topics (skills before topics for FK order)
      for (const skill of inspected.skills) {
        const existing = await db.skills.get(skill.id);
        await db.skills.put({
          ...skill,
          updated_at: now,
          deleted_at: skill.deleted_at ?? null,
        });
        await enqueueSyncChangeInTx(
          'skills',
          skill.id,
          existing ? 'update' : 'create',
          1,
        );
      }
      for (const topic of inspected.skillTopics) {
        const existing = await db.skill_topics.get(topic.id);
        await db.skill_topics.put({
          ...topic,
          updated_at: now,
          deleted_at: topic.deleted_at ?? null,
        });
        await enqueueSyncChangeInTx(
          'skill_topics',
          topic.id,
          existing ? 'update' : 'create',
          1,
        );
      }
    },
  );

  notifySyncQueueMutated();
  const settingsRestored = writeSafeUiSettings(inspected.settings);

  return {
    mode,
    foldersRestored: inspected.folders.length,
    notesRestored: inspected.notes.length,
    attachmentsRestored: inspected.binaryBlobsByAttachmentId.size,
    tasksRestored: inspected.tasks.length,
    calendarEventsRestored: inspected.calendarEvents.length,
    habitsRestored: inspected.habits.length,
    habitLogsRestored: inspected.habitLogs.length,
    focusSessionsRestored: inspected.focusSessions.length,
    skillsRestored: inspected.skills.length,
    skillTopicsRestored: inspected.skillTopics.length,
    settingsRestored,
  };
}
