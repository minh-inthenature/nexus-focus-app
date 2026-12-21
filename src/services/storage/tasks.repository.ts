import {
  normalizeTaskTags,
  validateTaskDates,
} from '@/features/tasks/utils/taskFilters';
import {
  enqueueSyncChangeInTx,
  notifySyncQueueMutated,
} from '@/services/sync/syncQueue';
import { isLocalWorkspaceActive } from '@/stores/useWorkspaceStore';
import {
  localCreateTask,
  localDeleteTask,
  localGetTaskById,
  localListTasks,
  localListTasksForNote,
  localToggleTaskCompleted,
  localToggleTaskStarred,
  localUpdateTask,
} from './localWorkspace.repository';
import {
  createUuid,
  db,
  type TaskPriority,
  type TaskRecord,
  type TaskStatus,
} from './db';

export interface CreateTaskInput {
  readonly userId?: string;
  readonly title: string;
  readonly description?: string;
  readonly status?: TaskStatus;
  readonly priority?: TaskPriority;
  readonly startDate?: string;
  readonly dueDate?: string;
  readonly dueTime?: string;
  readonly durationMinutes?: number;
  readonly tags?: readonly string[];
  readonly category?: string;
  readonly group?: string;
  readonly isBacklog?: boolean;
  readonly isStarred?: boolean;
  readonly linkedNoteIds?: readonly string[];
  readonly skill_id?: string | null;
  readonly topic_id?: string | null;
}

export interface UpdateTaskPatch {
  readonly title?: string;
  readonly description?: string;
  readonly status?: TaskStatus;
  readonly priority?: TaskPriority;
  readonly startDate?: string | null;
  readonly dueDate?: string | null;
  readonly dueTime?: string | null;
  readonly durationMinutes?: number | null;
  readonly tags?: readonly string[];
  readonly category?: string | null;
  readonly group?: string | null;
  readonly isBacklog?: boolean;
  readonly isStarred?: boolean;
  readonly linkedNoteIds?: readonly string[];
  readonly skill_id?: string | null;
  readonly topic_id?: string | null;
}

function normalizeDurationMinutes(value: number | null | undefined): number | undefined {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return undefined;
  }
  const rounded = Math.round(value);
  return rounded > 0 ? rounded : undefined;
}

function normalizeDueTime(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  return /^\d{2}:\d{2}$/.test(trimmed) ? trimmed : undefined;
}

function dedupeIds(ids: readonly string[] | undefined): string[] {
  if (!ids) return [];
  return Array.from(new Set(ids.filter((id) => id.trim().length > 0)));
}

/**
 * Lists all active (non-deleted) tasks ordered by `updatedAt` descending.
 */
export async function listTasks(): Promise<TaskRecord[]> {
  if (isLocalWorkspaceActive()) {
    return localListTasks();
  }
  const all = await db.tasks.filter((t) => !t.deletedAt).toArray();
  return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * Lists all tasks including deleted tombstones for synchronization planning.
 */
export async function listAllTasksIncludingDeleted(): Promise<TaskRecord[]> {
  return db.tasks.toArray();
}

export async function getTaskById(taskId: string): Promise<TaskRecord | null> {
  if (isLocalWorkspaceActive()) {
    return localGetTaskById(taskId);
  }
  const record = await db.tasks.get(taskId);
  if (!record || record.deletedAt) return null;
  return record;
}

/**
 * Lists active tasks linked to a specific note UUID.
 */
export async function listTasksForNote(noteId: string): Promise<TaskRecord[]> {
  if (isLocalWorkspaceActive()) {
    return localListTasksForNote(noteId);
  }
  const all = await db.tasks
    .filter((t) => !t.deletedAt && t.linkedNoteIds.includes(noteId))
    .toArray();
  return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * Creates a task in IndexedDB with atomic sync outbox tracking.
 */
export async function createTask(input: CreateTaskInput): Promise<TaskRecord> {
  if (isLocalWorkspaceActive()) {
    return localCreateTask(input);
  }
  const title = input.title.trim();
  if (!title) {
    throw new Error('Task title is required.');
  }

  const startDate = input.startDate?.trim() || undefined;
  const dueDate = input.dueDate?.trim() || undefined;
  const dueTime = normalizeDueTime(input.dueTime);
  const durationMinutes = normalizeDurationMinutes(input.durationMinutes);
  const dateError = validateTaskDates(startDate, dueDate);
  if (dateError) {
    throw new Error(dateError);
  }

  const now = new Date().toISOString();
  const status: TaskStatus = input.status ?? 'todo';
  const description = input.description?.trim() || undefined;
  const category = input.category?.trim() || undefined;
  const group = input.group?.trim() || undefined;
  // AUD-023: Canonical (status, isBacklog, dueDate) invariant.
  const isBacklog =
    status === 'done' || Boolean(dueDate) ? false : Boolean(input.isBacklog);
  const isStarred = Boolean(input.isStarred);
  const skillId = input.skill_id ?? undefined;
  const topicId = input.topic_id ?? undefined;

  const task: TaskRecord = {
    id: createUuid(),
    userId: input.userId || 'local',
    title,
    ...(description ? { description } : {}),
    status,
    priority: input.priority ?? 'medium',
    ...(startDate ? { startDate } : {}),
    ...(dueDate ? { dueDate } : {}),
    ...(dueTime ? { dueTime } : {}),
    ...(durationMinutes !== undefined ? { durationMinutes } : {}),
    tags: normalizeTaskTags(input.tags ?? []),
    ...(category ? { category } : {}),
    ...(group ? { group } : {}),
    ...(isBacklog ? { isBacklog: true } : { isBacklog: false }),
    ...(isStarred ? { isStarred: true } : { isStarred: false }),
    linkedNoteIds: dedupeIds(input.linkedNoteIds),
    ...(skillId ? { skill_id: skillId } : {}),
    ...(topicId ? { topic_id: topicId } : {}),
    createdAt: now,
    updatedAt: now,
    ...(status === 'done' ? { completedAt: now } : {}),
    revision: 1,
  };

  await db.transaction('rw', [db.tasks, db.sync_changes], async () => {
    await db.tasks.add(task);
    await enqueueSyncChangeInTx('task', task.id, 'create', task.revision);
  });

  notifySyncQueueMutated();
  return task;
}

/**
 * Updates a task inside a Dexie transaction, managing `completedAt` and
 * incrementing revision + enqueuing sync change.
 */
export async function updateTask(
  taskId: string,
  patch: UpdateTaskPatch,
  expected?: TaskRecord,
): Promise<TaskRecord> {
  if (isLocalWorkspaceActive()) {
    return localUpdateTask(taskId, patch, expected);
  }
  const updated = await db.transaction(
    'rw',
    [db.tasks, db.sync_changes],
    async () => {
      const existing = await db.tasks.get(taskId);
      if (!existing || existing.deletedAt) {
        throw new Error('Task not found.');
      }

      if (expected) {
        const editedFields = Object.keys(patch) as (keyof UpdateTaskPatch)[];
        for (const field of editedFields) {
          if (JSON.stringify(existing[field]) !== JSON.stringify(expected[field])) {
            throw new Error('This task was edited elsewhere. Your draft is still here.');
          }
        }
      }

      const nextTitle =
        patch.title !== undefined ? patch.title.trim() : existing.title;
      if (!nextTitle) {
        throw new Error('Task title cannot be empty.');
      }

      const nextStartDate =
        patch.startDate === null
          ? undefined
          : patch.startDate !== undefined
            ? patch.startDate.trim() || undefined
            : existing.startDate;
      const nextDueDate =
        patch.dueDate === null
          ? undefined
          : patch.dueDate !== undefined
            ? patch.dueDate.trim() || undefined
            : existing.dueDate;

      const nextDueTime =
        patch.dueTime === null
          ? undefined
          : patch.dueTime !== undefined
            ? normalizeDueTime(patch.dueTime)
            : existing.dueTime;

      const nextDurationMinutes =
        patch.durationMinutes === null
          ? undefined
          : patch.durationMinutes !== undefined
            ? normalizeDurationMinutes(patch.durationMinutes)
            : existing.durationMinutes;

      const dateError = validateTaskDates(nextStartDate, nextDueDate);
      if (dateError) {
        throw new Error(dateError);
      }

      const nextStatus = patch.status ?? existing.status;
      const now = new Date().toISOString();
      const nextCompletedAt =
        nextStatus === 'done'
          ? existing.completedAt ?? now
          : undefined;

      const nextDescription =
        patch.description !== undefined
          ? patch.description.trim() || undefined
          : existing.description;

      const nextCategory =
        patch.category === null
          ? undefined
          : patch.category !== undefined
            ? patch.category.trim() || undefined
            : existing.category;

      const nextGroup =
        patch.group === null
          ? undefined
          : patch.group !== undefined
            ? patch.group.trim() || undefined
            : existing.group;

      const rawIsBacklog =
        patch.isBacklog !== undefined
          ? Boolean(patch.isBacklog)
          : existing.isBacklog ?? false;
      const nextIsBacklog =
        nextStatus === 'done' || Boolean(nextDueDate) ? false : rawIsBacklog;

      const nextIsStarred =
        patch.isStarred !== undefined
          ? Boolean(patch.isStarred)
          : existing.isStarred;

      const nextSkillId =
        patch.skill_id === null
          ? undefined
          : patch.skill_id !== undefined
            ? patch.skill_id.trim() || undefined
            : existing.skill_id ?? undefined;

      const nextTopicId =
        patch.topic_id === null || patch.skill_id === null
          ? undefined
          : patch.topic_id !== undefined
            ? patch.topic_id.trim() || undefined
            : existing.topic_id ?? undefined;

      const next: TaskRecord = {
        ...existing,
        title: nextTitle,
        status: nextStatus,
        priority: patch.priority ?? existing.priority,
        tags:
          patch.tags !== undefined
            ? normalizeTaskTags(patch.tags)
            : existing.tags,
        linkedNoteIds:
          patch.linkedNoteIds !== undefined
            ? dedupeIds(patch.linkedNoteIds)
            : existing.linkedNoteIds,
        updatedAt: now,
        revision: existing.revision + 1,
      };

      // Assign optional fields cleanly without retaining cleared values
      const cleaned: TaskRecord = {
        id: next.id,
        userId: next.userId,
        title: next.title,
        status: next.status,
        priority: next.priority,
        tags: next.tags,
        linkedNoteIds: next.linkedNoteIds,
        createdAt: next.createdAt,
        updatedAt: next.updatedAt,
        revision: next.revision,
        ...(nextDescription ? { description: nextDescription } : {}),
        ...(nextStartDate ? { startDate: nextStartDate } : {}),
        ...(nextDueDate ? { dueDate: nextDueDate } : {}),
        ...(nextDueTime ? { dueTime: nextDueTime } : {}),
        ...(nextDurationMinutes !== undefined
          ? { durationMinutes: nextDurationMinutes }
          : {}),
        ...(nextCategory ? { category: nextCategory } : {}),
        ...(nextGroup ? { group: nextGroup } : {}),
        ...(nextIsBacklog !== undefined ? { isBacklog: nextIsBacklog } : {}),
        ...(nextIsStarred !== undefined ? { isStarred: nextIsStarred } : {}),
        ...(nextSkillId ? { skill_id: nextSkillId } : {}),
        ...(nextTopicId ? { topic_id: nextTopicId } : {}),
        ...(nextCompletedAt ? { completedAt: nextCompletedAt } : {}),
        ...(existing.lastSyncedRevision !== undefined
          ? { lastSyncedRevision: existing.lastSyncedRevision }
          : {}),
        ...(existing.lastSyncedUpdatedAt !== undefined
          ? { lastSyncedUpdatedAt: existing.lastSyncedUpdatedAt }
          : {}),
      };

      await db.tasks.put(cleaned);
      await enqueueSyncChangeInTx(
        'task',
        cleaned.id,
        'update',
        cleaned.revision,
      );
      return cleaned;
    },
  );

  notifySyncQueueMutated();
  return updated;
}

/**
 * Toggles a task between `'done'` and `'todo'`.
 */
export async function toggleTaskCompleted(taskId: string): Promise<TaskRecord> {
  if (isLocalWorkspaceActive()) {
    return localToggleTaskCompleted(taskId);
  }
  const existing = await db.tasks.get(taskId);
  if (!existing || existing.deletedAt) {
    throw new Error('Task not found.');
  }
  const nextStatus: TaskStatus = existing.status === 'done' ? 'todo' : 'done';
  return updateTask(taskId, { status: nextStatus });
}

/**
 * Toggles a task's pinned/starred flag (`isStarred`).
 */
export async function toggleTaskStarred(taskId: string): Promise<TaskRecord> {
  if (isLocalWorkspaceActive()) {
    return localToggleTaskStarred(taskId);
  }
  const existing = await db.tasks.get(taskId);
  if (!existing || existing.deletedAt) {
    throw new Error('Task not found.');
  }
  return updateTask(taskId, { isStarred: !existing.isStarred });
}

/**
 * Deletes a task. Preserves a `deletedAt` tombstone for synced tasks until
 * remote Supabase deletion completes, or deletes immediately if unsynced.
 */
export async function deleteTask(taskId: string): Promise<void> {
  if (isLocalWorkspaceActive()) {
    return localDeleteTask(taskId);
  }
  await db.transaction('rw', [db.tasks, db.sync_changes], async () => {
    const existing = await db.tasks.get(taskId);
    if (!existing) return;

    const now = new Date().toISOString();
    const nextRev = existing.revision + 1;
    const res = await enqueueSyncChangeInTx('task', taskId, 'delete', nextRev);

    if (res === 'queued' || existing.lastSyncedRevision !== undefined) {
      await db.tasks.update(taskId, {
        deletedAt: now,
        revision: nextRev,
        updatedAt: now,
      });
    } else {
      await db.tasks.delete(taskId);
    }
  });

  notifySyncQueueMutated();
}

/**
 * Applies a remote task into IndexedDB without enqueuing an outbound sync change.
 */
export async function applyRemoteTaskUpsert(task: TaskRecord): Promise<void> {
  await db.tasks.put(task);
}

/**
 * Purges a locally tombstoned or remotely deleted task from IndexedDB.
 */
export async function purgeDeletedTaskTombstone(
  taskId: string,
): Promise<void> {
  await db.tasks.delete(taskId);
}

/**
 * Updates sync baseline fields on a task only if its local revision still
 * matches the revision that was pushed, preventing in-flight push races from
 * clobbering newer user edits (AUD-008).
 */
export async function markTaskSyncedIfRevisionMatches(
  taskId: string,
  pushedRevision: number,
  userId: string,
  syncedRevision: number,
  syncedUpdatedAt: string,
): Promise<boolean> {
  return db.transaction('rw', [db.tasks], async () => {
    const current = await db.tasks.get(taskId);
    if (!current || current.revision !== pushedRevision) {
      return false;
    }
    await db.tasks.put({
      ...current,
      userId,
      revision: syncedRevision,
      lastSyncedRevision: syncedRevision,
      lastSyncedUpdatedAt: syncedUpdatedAt,
    });
    return true;
  });
}

/**
 * Applies a remote task upsert atomically only when no unflushed local change
 * exists in `db.sync_changes` for that task (AUD-008).
 */
export async function applyRemoteTaskUpsertIfClean(
  task: TaskRecord,
): Promise<boolean> {
  return db.transaction('rw', [db.tasks, db.sync_changes], async () => {
    const dirtyCount = await db.sync_changes
      .where('[entityType+entityId]')
      .equals(['task', task.id])
      .filter((c) => c.status !== 'synced')
      .count();
    if (dirtyCount > 0) {
      return false;
    }
    await db.tasks.put(task);
    return true;
  });
}

/**
 * Deletes a local task atomically only when no unflushed local change exists
 * in `db.sync_changes` for that task (AUD-008).
 */
export async function deleteLocalTaskIfClean(
  taskId: string,
): Promise<boolean> {
  return db.transaction('rw', [db.tasks, db.sync_changes], async () => {
    const dirtyCount = await db.sync_changes
      .where('[entityType+entityId]')
      .equals(['task', taskId])
      .filter((c) => c.status !== 'synced')
      .count();
    if (dirtyCount > 0) {
      return false;
    }
    await db.tasks.delete(taskId);
    return true;
  });
}
