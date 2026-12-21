import { getSupabaseClient } from '@/services/auth/supabase.client';
import {
  DriveError,
  type DriveFileRef,
} from '@/services/google-drive/drive.service';
import { googleDriveService } from '@/services/google-drive/google-drive.service';
import {
  applyRemoteAttachmentUpsert,
  purgeDeletedAttachmentTombstone,
  sanitizeAttachmentFileName,
  validateAttachmentFile,
} from '@/services/storage/attachment.service';
import type {
  CodeLanguage,
  NoteType,
} from '@/services/storage/db';
import { db } from '@/services/storage/db';
import {
  deleteMappingByLocalNoteId,
  listDriveMappings,
  upsertDriveMapping,
} from '@/services/storage/driveMappings.repository';
import {
  applyRemoteFolderUpsert,
  listAllFoldersIncludingDeleted,
  purgeDeletedFolderTombstone,
} from '@/services/storage/folders.repository';
import {
  applyRemoteNoteDelete,
  applyRemoteNoteUpsert,
  listAllNotesIncludingDeleted,
  purgeDeletedNoteTombstone,
} from '@/services/storage/notes.repository';
import {
  applyRemoteCalendarEventUpsertIfClean,
  deleteLocalCalendarEventIfClean,
  listAllCalendarEventsIncludingDeleted,
  markCalendarEventSyncedIfRevisionMatches,
  purgeDeletedCalendarEventTombstone,
} from '@/services/storage/calendarEvents.repository';
import {
  applyRemoteTaskUpsertIfClean,
  deleteLocalTaskIfClean,
  listAllTasksIncludingDeleted,
  markTaskSyncedIfRevisionMatches,
  purgeDeletedTaskTombstone,
} from '@/services/storage/tasks.repository';
import {
  CALENDAR_EVENTS_TABLE,
  deleteCalendarEventRowFromSupabase,
  mapRemoteCalendarRows,
  upsertCalendarEventRowToSupabase,
} from './calendarEventsSync';
import {
  mapRemoteCalendarEventToLocal,
  mapRemoteTaskToLocal,
  recordSyncConflict,
  upsertTaskRowToSupabase,
} from './conflictResolver';
import { buildSyncPlan } from './syncPlanner';
import { runFocusSessionsSyncPhase } from './focusSync';
import { runHabitsSyncPhase } from './habitsSync';
import { runSkillsSyncPhase } from './skillsSync';
import { fetchAllSupabaseRowsForUser } from './supabasePagination';
import {
  listActionableChanges,
  markChangeFailed,
  markChangeSynced,
  markChangeSyncing,
  purgeSyncedChanges,
  recoverStuckSyncingChanges,
} from './syncQueue';
import type {
  RemoteAttachmentMetadata,
  RemoteCalendarEventMetadata,
  RemoteCloudNoteMetadata,
  RemoteFolderMetadata,
  RemoteNoteMappingMetadata,
  RemoteTaskMetadata,
} from './syncTypes';

export interface SyncExecutionResult {
  readonly appliedRemoteChanges: boolean;
  readonly conflictsRecorded: number;
  readonly syncedCount: number;
  readonly errorCount: number;
  readonly lastError?: string;
  readonly fatalError?: string;
}

function isFatalConnectivityOrAuthError(err: unknown): boolean {
  if (err instanceof DriveError) {
    return (
      err.code === 'NETWORK_ERROR' ||
      err.code === 'UNAUTHORIZED' ||
      err.code === 'NOT_CONNECTED' ||
      err.code === 'DRIVE_REVOKED' ||
      err.code === 'NOT_CONFIGURED'
    );
  }
  if (err && typeof err === 'object') {
    const record = err as { status?: unknown; code?: unknown; message?: unknown };
    const status = typeof record.status === 'number' ? record.status : undefined;
    if (
      status === 401 ||
      status === 403 ||
      status === 408 ||
      status === 429 ||
      status === 500 ||
      status === 502 ||
      status === 503 ||
      status === 504
    ) {
      return true;
    }
    if (typeof record.code === 'string' && record.code === 'PGRST301') {
      return true;
    }
    if (
      typeof record.message === 'string' &&
      /jwt expired|invalid jwt|failed to fetch|network|timeout|offline|econn|502|503|504|429/i.test(
        record.message,
      )
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Executes a full hybrid sync cycle against Supabase metadata and Google Drive
 * files while keeping IndexedDB transactional and conflict-safe.
 */
export async function executeSyncCycle(
  userId: string,
  notesFolderId: string | null,
): Promise<SyncExecutionResult> {
  const client = getSupabaseClient();
  if (!client) {
    return {
      appliedRemoteChanges: false,
      conflictsRecorded: 0,
      syncedCount: 0,
      errorCount: 0,
      fatalError: 'Supabase is not configured.',
    };
  }

  const includeDriveSync = Boolean(notesFolderId);

  // Recover any rows previously stranded in 'syncing' before listing actionable items
  await recoverStuckSyncingChanges();

  // 1. Gather local state and pending outbox changes
  const [
    localNotes,
    localFolders,
    localAttachments,
    localMappings,
    localTasks,
    localCalendarEvents,
    pendingChanges,
  ] = await Promise.all([
    listAllNotesIncludingDeleted(),
    listAllFoldersIncludingDeleted(),
    includeDriveSync ? db.attachments.toArray() : [],
    includeDriveSync ? listDriveMappings(userId) : [],
    listAllTasksIncludingDeleted(),
    listAllCalendarEventsIncludingDeleted(),
    listActionableChanges(),
  ]);

  // 2. Gather remote Supabase tasks, calendar events, folders, and cloud notes (always when signed in)
  //    plus Drive metadata when Drive backup is connected (paginated — AUD-003)
  const [
    taskRes,
    eventRes,
    folderRes,
    cloudNoteRes,
    mappingQuery,
    attQuery,
    driveListResult,
  ] = await Promise.all([
    fetchAllSupabaseRowsForUser(client, 'tasks', userId),
    fetchAllSupabaseRowsForUser(client, CALENDAR_EVENTS_TABLE, userId),
    fetchAllSupabaseRowsForUser(client, 'sync_folders', userId),
    fetchAllSupabaseRowsForUser(client, 'notes', userId),
    includeDriveSync
      ? fetchAllSupabaseRowsForUser(client, 'drive_note_mappings', userId)
      : Promise.resolve({ data: [], error: null, isComplete: true, pagesFetched: 0 }),
    includeDriveSync
      ? fetchAllSupabaseRowsForUser(client, 'sync_attachments', userId)
      : Promise.resolve({ data: [], error: null, isComplete: true, pagesFetched: 0 }),
    includeDriveSync
      ? typeof googleDriveService.listMarkdownFilesWithMeta === 'function'
        ? googleDriveService.listMarkdownFilesWithMeta()
        : googleDriveService
            .listMarkdownFiles()
            .then((files) => ({ files, truncated: false }))
      : Promise.resolve({ files: [] as DriveFileRef[], truncated: false }),
  ]);

  const taskRows = taskRes.data;
  const taskErr = taskRes.error;
  const eventRows = eventRes.data;
  const eventErr = eventRes.error;
  const folderRows = folderRes.data;
  const folderErr = folderRes.error;
  const cloudNoteRows = cloudNoteRes.data;
  const cloudNoteErr = cloudNoteRes.error;
  const driveFiles = driveListResult.files;

  if (cloudNoteErr) {
    const missingTable =
      cloudNoteErr.code === '42P01' ||
      cloudNoteErr.code === 'PGRST205' ||
      /does not exist|schema cache/i.test(cloudNoteErr.message);
    return {
      appliedRemoteChanges: false,
      conflictsRecorded: 0,
      syncedCount: 0,
      errorCount: 0,
      fatalError: missingTable
        ? 'Cloud notes table missing in Supabase. Run migration 20261126000004_cloud_notes_sync.sql in the Supabase SQL Editor.'
        : cloudNoteErr.message,
    };
  }

  if (
    taskErr ||
    eventErr ||
    folderErr ||
    mappingQuery.error ||
    attQuery.error
  ) {
    throw new Error(
      taskErr?.message ||
        eventErr?.message ||
        folderErr?.message ||
        mappingQuery.error?.message ||
        attQuery.error?.message ||
        'Failed to read synchronization metadata from Supabase.',
    );
  }

  const mappingRows = mappingQuery.data;
  const attachmentRows = attQuery.data;

  const remoteCloudNotes: RemoteCloudNoteMetadata[] = (
    cloudNoteRows ?? []
  ).map((r) => {
    const rawType = typeof r.note_type === 'string' ? r.note_type : 'markdown';
    const resolvedType: NoteType =
      rawType === 'code' || rawType === 'canvas' || rawType === 'text'
        ? rawType
        : 'markdown';
    const rawLang =
      typeof r.code_language === 'string'
        ? (r.code_language as CodeLanguage)
        : null;

    return {
      id: String(r.id),
      userId: String(r.user_id),
      folderId: typeof r.folder_id === 'string' ? r.folder_id : null,
      title: String(r.title),
      content: typeof r.content === 'string' ? r.content : '',
      type: resolvedType,
      language: rawLang,
      isFavorite: Boolean(r.is_favorite),
      isDaily: Boolean(r.is_daily),
      dailyDate: typeof r.daily_date === 'string' ? r.daily_date : null,
      revision: Number(r.revision ?? 1),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      deletedAt: typeof r.deleted_at === 'string' ? r.deleted_at : null,
    };
  });

  const remoteTasks: RemoteTaskMetadata[] = (taskRows ?? []).map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    title: String(r.title),
    description: typeof r.description === 'string' ? r.description : null,
    status: r.status as RemoteTaskMetadata['status'],
    priority: r.priority as RemoteTaskMetadata['priority'],
    startDate: typeof r.start_date === 'string' ? r.start_date : null,
    dueDate: typeof r.due_date === 'string' ? r.due_date : null,
    dueTime: typeof r.due_time === 'string' ? r.due_time : null,
    durationMinutes:
      typeof r.duration_minutes === 'number' && Number.isFinite(r.duration_minutes)
        ? r.duration_minutes
        : null,
    tags: Array.isArray(r.tags) ? r.tags.map(String) : [],
    category: typeof r.category === 'string' ? r.category : null,
    groupName: typeof r.group_name === 'string' ? r.group_name : null,
    ...(typeof r.is_backlog === 'boolean' ? { isBacklog: r.is_backlog } : {}),
    isStarred: typeof r.is_starred === 'boolean' ? r.is_starred : false,
    linkedNoteIds: Array.isArray(r.linked_note_ids)
      ? r.linked_note_ids.map(String)
      : [],
    skillId: typeof r.skill_id === 'string' ? r.skill_id : null,
    topicId: typeof r.topic_id === 'string' ? r.topic_id : null,
    revision: Number(r.revision ?? 1),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    completedAt: typeof r.completed_at === 'string' ? r.completed_at : null,
    deletedAt: typeof r.deleted_at === 'string' ? r.deleted_at : null,
  }));

  const remoteCalendarEvents: RemoteCalendarEventMetadata[] =
    mapRemoteCalendarRows(
      eventRows as Record<string, unknown>[] | null | undefined,
      userId,
    );

  const remoteFolders: RemoteFolderMetadata[] = (folderRows ?? []).map((r) => ({
    localFolderId: String(r.local_folder_id),
    name: String(r.name),
    parentFolderId:
      typeof r.parent_folder_id === 'string' ? r.parent_folder_id : null,
    skillId: typeof r.skill_id === 'string' ? r.skill_id : null,
    revision: Number(r.revision ?? 1),
    deletedAt: typeof r.deleted_at === 'string' ? r.deleted_at : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  }));

  const remoteMappings: RemoteNoteMappingMetadata[] = (mappingRows ?? []).map(
    (r) => ({
      localNoteId: String(r.local_note_id),
      driveFileId: String(r.drive_file_id),
      driveFolderId: String(r.drive_folder_id),
      driveFileName:
        typeof r.drive_file_name === 'string' ? r.drive_file_name : null,
      title: typeof r.title === 'string' ? r.title : null,
      localFolderId:
        typeof r.local_folder_id === 'string' ? r.local_folder_id : null,
      isFavorite: Boolean(r.is_favorite),
      isDaily: Boolean(r.is_daily),
      dailyDate: typeof r.daily_date === 'string' ? r.daily_date : null,
      localRevision: Number(r.local_revision ?? 1),
      lastKnownModifiedTime:
        typeof r.last_known_modified_time === 'string'
          ? r.last_known_modified_time
          : null,
      lastKnownChecksum:
        typeof r.last_known_checksum === 'string'
          ? r.last_known_checksum
          : null,
      deletedAt: typeof r.deleted_at === 'string' ? r.deleted_at : null,
      updatedAt: String(r.updated_at),
    }),
  );

  const remoteAttachments: RemoteAttachmentMetadata[] = (
    attachmentRows ?? []
  ).map((r) => ({
    localAttachmentId: String(r.local_attachment_id),
    localNoteId: String(r.local_note_id),
    driveFileId: String(r.drive_file_id),
    fileName: String(r.file_name),
    mimeType: String(r.mime_type),
    sizeBytes: Number(r.size_bytes ?? 0),
    deletedAt: typeof r.deleted_at === 'string' ? r.deleted_at : null,
    updatedAt: String(r.updated_at),
  }));

  const plan = buildSyncPlan({
    localNotes,
    localFolders,
    localAttachments,
    localMappings,
    pendingChanges,
    remoteFolders,
    remoteMappings,
    remoteAttachments,
    driveFiles,
    remoteCloudNotes,
    localTasks,
    remoteTasks,
    localCalendarEvents,
    remoteCalendarEvents,
    includeDriveSync,
    includeCloudNotesSync: true,
    remoteDriveFilesComplete: !driveListResult.truncated,
    remoteCalendarEventsComplete: eventRes.isComplete,
    remoteTasksComplete: taskRes.isComplete,
    remoteFoldersComplete: folderRes.isComplete,
    remoteCloudNotesComplete: cloudNoteRes.isComplete,
  });

  let appliedRemoteChanges = false;
  let conflictsRecorded = 0;
  let syncedCount = 0;
  let errorCount = 0;
  let lastError: string | undefined;

  // AUD-008: Push/pull skills & skill_topics BEFORE folders and tasks so foreign
  // keys `sync_folders.skill_id` and `tasks.(skill_id, topic_id)` exist remotely.
  try {
    const skillsResult = await runSkillsSyncPhase(userId);
    if (skillsResult.appliedRemoteChanges) appliedRemoteChanges = true;
    syncedCount += skillsResult.syncedCount;
    errorCount += skillsResult.errorCount;
  } catch (err) {
    errorCount += 1;
    lastError =
      lastError ??
      (err instanceof Error ? err.message : 'Skills sync phase failed.');
  }

  const localFolderMap = new Map(localFolders.map((f) => [f.id, f]));
  const localAttachmentMap = new Map(localAttachments.map((a) => [a.id, a]));
  const localNoteMap = new Map(localNotes.map((n) => [n.id, n]));
  const localMappingByNoteId = new Map(
    localMappings.map((m) => [m.localNoteId, m]),
  );
  const localTaskMap = new Map(localTasks.map((t) => [t.id, t]));
  const localEventMap = new Map(localCalendarEvents.map((e) => [e.id, e]));

  for (const action of plan.actions) {
    try {
      switch (action.type) {
        case 'push_folder': {
          if (action.changeId) {
            await markChangeSyncing(action.changeId);
          }
          const folder = localFolderMap.get(action.folderId);
          if (folder && !folder.deletedAt) {
            const baseFolderPayload = {
              user_id: userId,
              local_folder_id: folder.id,
              name: folder.name,
              parent_folder_id: folder.parentId,
              revision: folder.revision ?? 1,
              deleted_at: null,
              created_at: folder.createdAt,
            };
            const { error } = await client.from('sync_folders').upsert(
              {
                ...baseFolderPayload,
                skill_id: folder.skill_id ?? null,
              },
              { onConflict: 'user_id,local_folder_id' },
            );
            if (error) {
              const missingSkillCol =
                error.code === '42703' || error.code === 'PGRST204';
              if (missingSkillCol) {
                const retry = await client
                  .from('sync_folders')
                  .upsert(baseFolderPayload, {
                    onConflict: 'user_id,local_folder_id',
                  });
                if (retry.error) throw new Error(retry.error.message);
              } else {
                throw new Error(error.message);
              }
            }
          }
          if (action.changeId) {
            await markChangeSynced(action.changeId);
          }
          syncedCount += 1;
          break;
        }

        case 'delete_remote_folder': {
          await markChangeSyncing(action.changeId);
          const now = new Date().toISOString();
          const { error } = await client
            .from('sync_folders')
            .update({ deleted_at: now })
            .eq('user_id', userId)
            .eq('local_folder_id', action.folderId);
          if (error) throw new Error(error.message);
          await purgeDeletedFolderTombstone(action.folderId);
          await markChangeSynced(action.changeId);
          syncedCount += 1;
          break;
        }

        case 'pull_remote_folder': {
          await applyRemoteFolderUpsert({
            id: action.folder.localFolderId,
            name: action.folder.name,
            parentId: action.folder.parentFolderId,
            ...(action.folder.skillId !== undefined
              ? { skill_id: action.folder.skillId }
              : {}),
            revision: action.folder.revision,
            createdAt: action.folder.createdAt,
            updatedAt: action.folder.updatedAt,
          });
          appliedRemoteChanges = true;
          break;
        }

        case 'delete_local_folder': {
          await purgeDeletedFolderTombstone(action.folderId);
          appliedRemoteChanges = true;
          break;
        }

        case 'upload_attachment': {
          await markChangeSyncing(action.changeId);
          const att = localAttachmentMap.get(action.attachmentId);
          if (att && !att.deletedAt) {
            const uploaded = await googleDriveService.uploadAttachmentFile({
              localAttachmentId: att.id,
              fileName: att.fileName,
              mimeType: att.mimeType,
              data: att.data,
            });
            const { error } = await client.from('sync_attachments').upsert(
              {
                user_id: userId,
                local_attachment_id: att.id,
                local_note_id: att.noteId,
                drive_file_id: uploaded.id,
                file_name: att.fileName,
                mime_type: att.mimeType,
                size_bytes: att.size,
                deleted_at: null,
              },
              { onConflict: 'user_id,local_attachment_id' },
            );
            if (error) throw new Error(error.message);
          }
          await markChangeSynced(action.changeId);
          syncedCount += 1;
          break;
        }

        case 'delete_remote_attachment': {
          await markChangeSyncing(action.changeId);
          if (action.driveFileId) {
            try {
              await googleDriveService.deleteAttachmentFile(action.driveFileId);
            } catch (err) {
              if (!(err instanceof DriveError && err.code === 'FILE_NOT_FOUND')) {
                throw err;
              }
            }
          }
          await client
            .from('sync_attachments')
            .update({ deleted_at: new Date().toISOString() })
            .eq('user_id', userId)
            .eq('local_attachment_id', action.attachmentId);
          await purgeDeletedAttachmentTombstone(action.attachmentId);
          await markChangeSynced(action.changeId);
          syncedCount += 1;
          break;
        }

        case 'download_attachment': {
          const { data } = await googleDriveService.downloadAttachmentFile(
            action.attachment.driveFileId,
          );
          // AUD-025: Validate remote Drive attachments identically to local uploads.
          const safeFileName = sanitizeAttachmentFileName(
            action.attachment.fileName,
          );
          validateAttachmentFile(
            {
              size: data.size,
              type: action.attachment.mimeType || data.type || 'application/octet-stream',
            },
            safeFileName,
          );
          await applyRemoteAttachmentUpsert({
            id: action.attachment.localAttachmentId,
            noteId: action.attachment.localNoteId,
            fileName: safeFileName,
            mimeType: action.attachment.mimeType,
            size: data.size,
            data,
            createdAt: action.attachment.updatedAt,
          });
          appliedRemoteChanges = true;
          break;
        }

        case 'delete_local_attachment': {
          await purgeDeletedAttachmentTombstone(action.attachmentId);
          appliedRemoteChanges = true;
          break;
        }

        case 'upload_note':
        case 'update_remote_note': {
          await markChangeSyncing(action.changeId);
          const note = localNoteMap.get(action.noteId);
          if (!note || note.deletedAt) {
            await markChangeSynced(action.changeId);
            break;
          }

          let uploadedFile: DriveFileRef;
          if (action.type === 'upload_note') {
            uploadedFile = await googleDriveService.uploadMarkdownFile({
              localNoteId: note.id,
              name: note.title,
              content: note.content,
            });
          } else {
            const localMapping = localMappingByNoteId.get(note.id);
            try {
              uploadedFile = await googleDriveService.updateMarkdownFile({
                fileId: action.driveFileId,
                name: note.title,
                content: note.content,
                ...(localMapping?.lastKnownModifiedTime
                  ? { expectedModifiedTime: localMapping.lastKnownModifiedTime }
                  : {}),
                ...(localMapping?.lastKnownChecksum
                  ? { expectedChecksum: localMapping.lastKnownChecksum }
                  : {}),
              });
            } catch (err) {
              if (
                err instanceof DriveError &&
                err.code === 'DRIVE_CONFLICT' &&
                err.conflict
              ) {
                await recordSyncConflict({
                  entityType: 'note',
                  entityId: note.id,
                  noteTitle: note.title,
                  driveFileId: action.driveFileId,
                  localRevision: note.revision,
                  localUpdatedAt: note.updatedAt,
                  remoteModifiedTime: err.conflict.remoteModifiedTime,
                  ...(err.conflict.remoteChecksum
                    ? { remoteChecksum: err.conflict.remoteChecksum }
                    : {}),
                  ...(err.conflict.remoteContent !== undefined
                    ? { remoteContent: err.conflict.remoteContent }
                    : {}),
                  reason: 'both_modified',
                });
                await markChangeFailed(action.changeId, 'Conflict detected');
                conflictsRecorded += 1;
                continue;
              }
              throw err;
            }
          }

          const folderId = uploadedFile.parentId ?? notesFolderId ?? '';
          await upsertDriveMapping({
            userId,
            localNoteId: note.id,
            driveFileId: uploadedFile.id,
            driveFolderId: folderId,
            driveFileName: uploadedFile.name,
            lastKnownModifiedTime: uploadedFile.modifiedTime,
            ...(uploadedFile.md5Checksum
              ? { lastKnownChecksum: uploadedFile.md5Checksum }
              : {}),
          });

          const { error: mapErr } = await client
            .from('drive_note_mappings')
            .upsert(
              {
                user_id: userId,
                local_note_id: note.id,
                drive_file_id: uploadedFile.id,
                drive_folder_id: folderId,
                drive_file_name: uploadedFile.name,
                title: note.title,
                local_folder_id: note.folderId,
                is_favorite: note.isFavorite,
                is_daily: note.isDaily,
                daily_date: note.dailyDate ?? null,
                local_revision: note.revision,
                last_known_modified_time: uploadedFile.modifiedTime,
                last_known_checksum: uploadedFile.md5Checksum ?? null,
                deleted_at: null,
              },
              { onConflict: 'user_id,local_note_id' },
            );
          if (mapErr) throw new Error(mapErr.message);

          await markChangeSynced(action.changeId);
          syncedCount += 1;
          break;
        }

        case 'delete_remote_note': {
          await markChangeSyncing(action.changeId);
          if (action.driveFileId) {
            try {
              await googleDriveService.deleteFile(action.driveFileId);
            } catch (err) {
              if (!(err instanceof DriveError && err.code === 'FILE_NOT_FOUND')) {
                throw err;
              }
            }
          }
          await client
            .from('drive_note_mappings')
            .update({ deleted_at: new Date().toISOString() })
            .eq('user_id', userId)
            .eq('local_note_id', action.noteId);

          await deleteMappingByLocalNoteId(action.noteId);
          await purgeDeletedNoteTombstone(action.noteId);
          await markChangeSynced(action.changeId);
          syncedCount += 1;
          break;
        }

        case 'download_remote_note': {
          const { file, content } = await googleDriveService.readMarkdownFile(
            action.mapping.driveFileId,
          );
          const existingLocal = localNoteMap.get(action.mapping.localNoteId);
          const resolvedTitle =
            action.mapping.title?.trim() ||
            file.name.replace(/\.(md|markdown)$/i, '').trim() ||
            'Untitled Note';

          await applyRemoteNoteUpsert({
            id: action.mapping.localNoteId,
            folderId: action.mapping.localFolderId ?? null,
            title: resolvedTitle,
            content,
            isFavorite: action.mapping.isFavorite,
            isDaily: action.mapping.isDaily,
            ...(action.mapping.dailyDate
              ? { dailyDate: action.mapping.dailyDate }
              : {}),
            revision: Math.max(
              action.mapping.localRevision,
              (existingLocal?.revision ?? 0) + 1,
            ),
            createdAt: existingLocal?.createdAt ?? file.modifiedTime,
            updatedAt: file.modifiedTime,
          });

          await upsertDriveMapping({
            userId,
            localNoteId: action.mapping.localNoteId,
            driveFileId: file.id,
            driveFolderId: file.parentId ?? notesFolderId ?? '',
            driveFileName: file.name,
            lastKnownModifiedTime: file.modifiedTime,
            ...(file.md5Checksum
              ? { lastKnownChecksum: file.md5Checksum }
              : {}),
          });
          appliedRemoteChanges = true;
          break;
        }

        case 'push_task': {
          await markChangeSyncing(action.changeId);
          const task = localTaskMap.get(action.taskId);
          if (!task || task.deletedAt) {
            await markChangeSynced(action.changeId);
            break;
          }

          const upsertedRow = await upsertTaskRowToSupabase(
            client,
            task,
            userId,
          );

          await markTaskSyncedIfRevisionMatches(
            task.id,
            task.revision,
            userId,
            Number(upsertedRow?.revision ?? task.revision),
            typeof upsertedRow?.updated_at === 'string'
              ? upsertedRow.updated_at
              : task.updatedAt,
          );

          await markChangeSynced(action.changeId);
          syncedCount += 1;
          break;
        }

        case 'delete_remote_task': {
          await markChangeSyncing(action.changeId);
          const { error: delTaskErr } = await client
            .from('tasks')
            .update({ deleted_at: new Date().toISOString() })
            .eq('user_id', userId)
            .eq('id', action.taskId);
          if (delTaskErr) {
            throw new Error(delTaskErr.message);
          }
          await purgeDeletedTaskTombstone(action.taskId);
          await markChangeSynced(action.changeId);
          syncedCount += 1;
          break;
        }

        case 'pull_remote_task': {
          const applied = await applyRemoteTaskUpsertIfClean(
            mapRemoteTaskToLocal(action.task, userId),
          );
          if (applied) appliedRemoteChanges = true;
          break;
        }

        case 'delete_local_task': {
          const deleted = await deleteLocalTaskIfClean(action.taskId);
          if (deleted) appliedRemoteChanges = true;
          break;
        }

        case 'record_task_conflict': {
          const localTask = localTaskMap.get(action.taskId);
          await recordSyncConflict({
            entityType: 'task',
            entityId: action.taskId,
            noteTitle: localTask?.title ?? action.remoteTask.title,
            localRevision: localTask?.revision ?? 1,
            localUpdatedAt:
              localTask?.updatedAt ?? new Date().toISOString(),
            remoteModifiedTime: action.remoteTask.updatedAt,
            remoteTaskSnapshot: action.remoteTask,
            reason: action.reason,
          });
          conflictsRecorded += 1;
          break;
        }

        case 'push_calendar_event': {
          if (action.changeId) {
            await markChangeSyncing(action.changeId);
          }
          const ev = localEventMap.get(action.eventId);
          if (!ev || ev.deletedAt) {
            if (action.changeId) {
              await markChangeSynced(action.changeId);
            }
            break;
          }

          const upsertedEvRow = await upsertCalendarEventRowToSupabase(
            client,
            ev,
            userId,
          );

          await markCalendarEventSyncedIfRevisionMatches(
            ev.id,
            ev.revision,
            userId,
            Number(upsertedEvRow.revision ?? ev.revision),
            upsertedEvRow.updated_at || ev.updatedAt,
          );

          if (action.changeId) {
            await markChangeSynced(action.changeId);
          }
          syncedCount += 1;
          break;
        }

        case 'delete_remote_calendar_event': {
          await markChangeSyncing(action.changeId);
          await deleteCalendarEventRowFromSupabase(
            client,
            action.eventId,
            userId,
          );
          await purgeDeletedCalendarEventTombstone(action.eventId);
          await markChangeSynced(action.changeId);
          syncedCount += 1;
          break;
        }

        case 'pull_remote_calendar_event': {
          const existingLocal = localEventMap.get(action.event.id);
          const mapped = mapRemoteCalendarEventToLocal(action.event, userId);
          const applied = await applyRemoteCalendarEventUpsertIfClean({
            ...mapped,
            ...(existingLocal?.googleEventId !== undefined
              ? { googleEventId: existingLocal.googleEventId }
              : {}),
            ...(existingLocal?.googleCalendarId !== undefined
              ? { googleCalendarId: existingLocal.googleCalendarId }
              : {}),
            ...(existingLocal?.googleEtag !== undefined
              ? { googleEtag: existingLocal.googleEtag }
              : {}),
            ...(existingLocal?.googleUpdatedAt !== undefined
              ? { googleUpdatedAt: existingLocal.googleUpdatedAt }
              : {}),
            ...(existingLocal?.googleSyncedRevision !== undefined
              ? { googleSyncedRevision: existingLocal.googleSyncedRevision }
              : {}),
          });
          if (applied) appliedRemoteChanges = true;
          break;
        }

        case 'delete_local_calendar_event': {
          const deleted = await deleteLocalCalendarEventIfClean(action.eventId);
          if (deleted) appliedRemoteChanges = true;
          break;
        }

        case 'record_calendar_event_conflict': {
          const localEv = localEventMap.get(action.eventId);
          await recordSyncConflict({
            entityType: 'calendar_event',
            entityId: action.eventId,
            noteTitle: localEv?.title ?? action.remoteEvent.title,
            localRevision: localEv?.revision ?? 1,
            localUpdatedAt:
              localEv?.updatedAt ?? new Date().toISOString(),
            remoteModifiedTime: action.remoteEvent.updatedAt,
            remoteCalendarEventSnapshot: action.remoteEvent,
            reason: action.reason,
          });
          conflictsRecorded += 1;
          break;
        }

        case 'delete_local_note': {
          await applyRemoteNoteDelete(action.noteId);
          await deleteMappingByLocalNoteId(action.noteId);
          appliedRemoteChanges = true;
          break;
        }

        case 'push_cloud_note': {
          if (action.changeId) {
            await markChangeSyncing(action.changeId);
          }
          const cloudNote = localNoteMap.get(action.noteId);
          if (cloudNote && !cloudNote.deletedAt) {
            const { error: cloudErr } = await client.from('notes').upsert(
              {
                id: cloudNote.id,
                user_id: userId,
                folder_id: cloudNote.folderId,
                title: cloudNote.title,
                content: cloudNote.content,
                note_type: cloudNote.type ?? 'markdown',
                code_language:
                  cloudNote.type === 'code'
                    ? (cloudNote.language ?? 'cpp')
                    : null,
                is_favorite: cloudNote.isFavorite,
                is_daily: cloudNote.isDaily,
                daily_date: cloudNote.dailyDate ?? null,
                revision: cloudNote.revision,
                created_at: cloudNote.createdAt,
                updated_at: cloudNote.updatedAt,
                deleted_at: null,
              },
              { onConflict: 'user_id,id' },
            );
            if (cloudErr) throw new Error(cloudErr.message);
          }
          if (action.changeId) {
            await markChangeSynced(action.changeId);
          }
          syncedCount += 1;
          break;
        }

        case 'delete_remote_cloud_note': {
          if (action.changeId) {
            await markChangeSyncing(action.changeId);
          }
          const { error: delCloudErr } = await client
            .from('notes')
            .update({ deleted_at: new Date().toISOString() })
            .eq('user_id', userId)
            .eq('id', action.noteId);
          if (delCloudErr) throw new Error(delCloudErr.message);
          if (action.changeId) {
            await purgeDeletedNoteTombstone(action.noteId);
            await markChangeSynced(action.changeId);
          }
          syncedCount += 1;
          break;
        }

        case 'pull_remote_cloud_note': {
          await applyRemoteNoteUpsert({
            id: action.note.id,
            folderId: action.note.folderId,
            title: action.note.title,
            content: action.note.content,
            type: action.note.type,
            ...(action.note.type === 'code' && action.note.language
              ? { language: action.note.language }
              : {}),
            isFavorite: action.note.isFavorite,
            isDaily: action.note.isDaily,
            ...(action.note.dailyDate
              ? { dailyDate: action.note.dailyDate }
              : {}),
            revision: action.note.revision,
            createdAt: action.note.createdAt,
            updatedAt: action.note.updatedAt,
          });
          appliedRemoteChanges = true;
          break;
        }

        case 'delete_local_cloud_note': {
          await applyRemoteNoteDelete(action.noteId);
          appliedRemoteChanges = true;
          break;
        }

        case 'record_conflict': {
          const localNote = localNoteMap.get(action.noteId);
          let remoteContent: string | undefined;
          if (action.reason === 'both_modified') {
            try {
              const res = await googleDriveService.readMarkdownFile(
                action.driveFileId,
              );
              remoteContent = res.content;
            } catch {
              // Keep conflict record even if remote preview could not be fetched
            }
          }

          await recordSyncConflict({
            entityType: 'note',
            entityId: action.noteId,
            noteTitle: localNote?.title ?? 'Untitled Note',
            driveFileId: action.driveFileId,
            localRevision: localNote?.revision ?? 1,
            localUpdatedAt: localNote?.updatedAt ?? new Date().toISOString(),
            remoteModifiedTime: action.remoteModifiedTime,
            ...(action.remoteChecksum
              ? { remoteChecksum: action.remoteChecksum }
              : {}),
            ...(remoteContent !== undefined ? { remoteContent } : {}),
            reason: action.reason,
          });
          conflictsRecorded += 1;
          break;
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync action failed.';
      if ('changeId' in action && action.changeId) {
        // AUD-002: Never auto-mark failed outbox entries as 'synced'.
        await markChangeFailed(action.changeId, msg);
        errorCount += 1;
        lastError = msg;
      } else {
        errorCount += 1;
        lastError = msg;
      }

      if (isFatalConnectivityOrAuthError(err)) {
        await purgeSyncedChanges();
        await recoverStuckSyncingChanges();
        return {
          appliedRemoteChanges,
          conflictsRecorded,
          syncedCount,
          errorCount,
          fatalError: msg,
        };
      }
    }
  }

  // Reconcile orphaned non-delete queue entries whose local entity was already removed
  const plannedChangeIds = new Set(
    plan.actions.flatMap((a) =>
      'changeId' in a && typeof a.changeId === 'string' ? [a.changeId] : [],
    ),
  );
  for (const change of pendingChanges) {
    if (plannedChangeIds.has(change.id)) continue;
    if (
      change.entityType === 'habit' ||
      change.entityType === 'habit_log' ||
      change.entityType === 'focus_session' ||
      change.entityType === 'skills' ||
      change.entityType === 'skill_topics'
    ) {
      continue;
    }
    if (change.entityType === 'attachment' && !includeDriveSync) {
      continue;
    }
    if (change.operation !== 'delete') {
      const hasActiveLocal =
        (change.entityType === 'calendar_event' &&
          Boolean(localEventMap.get(change.entityId)) &&
          !localEventMap.get(change.entityId)?.deletedAt) ||
        (change.entityType === 'task' &&
          Boolean(localTaskMap.get(change.entityId)) &&
          !localTaskMap.get(change.entityId)?.deletedAt) ||
        (change.entityType === 'note' &&
          Boolean(localNoteMap.get(change.entityId)) &&
          !localNoteMap.get(change.entityId)?.deletedAt) ||
        (change.entityType === 'folder' &&
          Boolean(localFolderMap.get(change.entityId)) &&
          !localFolderMap.get(change.entityId)?.deletedAt);
      if (!hasActiveLocal) {
        await markChangeSynced(change.id);
      }
    }
  }

  try {
    const habitsResult = await runHabitsSyncPhase(userId);
    if (habitsResult.appliedRemoteChanges) appliedRemoteChanges = true;
    syncedCount += habitsResult.syncedCount;
    errorCount += habitsResult.errorCount;
    if (habitsResult.lastError) {
      lastError = habitsResult.lastError;
    }

    const focusResult = await runFocusSessionsSyncPhase(userId);
    if (focusResult.appliedRemoteChanges) appliedRemoteChanges = true;
    syncedCount += focusResult.syncedCount;
    errorCount += focusResult.errorCount;
  } catch (err) {
    errorCount += 1;
    lastError =
      lastError ??
      (err instanceof Error ? err.message : 'Sync phase failed.');
  } finally {
    await purgeSyncedChanges();
    await recoverStuckSyncingChanges();
  }

  if (errorCount === 0) {
    try {
      const now = new Date().toISOString();
      await client.from('sync_state').upsert(
        {
          user_id: userId,
          last_synced_at: now,
          sync_version: Date.now(),
        },
        { onConflict: 'user_id' },
      );
    } catch {
      // Non-fatal if sync_state table isn't provisioned
    }
  }

  return {
    appliedRemoteChanges,
    conflictsRecorded,
    syncedCount,
    errorCount,
    ...(lastError ? { lastError } : {}),
  };
}
