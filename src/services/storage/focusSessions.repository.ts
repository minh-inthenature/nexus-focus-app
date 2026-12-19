import { getSupabaseClient } from '@/services/auth/supabase.client';
import {
  enqueueSyncChangeInTx,
  listActionableChanges,
  notifySyncQueueMutated,
} from '@/services/sync/syncQueue';
import { isLocalWorkspaceActive } from '@/stores/useWorkspaceStore';
import {
  localCreateFocusSession,
  localDeleteFocusSession,
  localListFocusSessions,
} from './localWorkspace.repository';
import { createUuid, db, type FocusSessionRecord } from './db';

export interface CreateFocusSessionInput {
  readonly userId?: string;
  readonly taskId?: string | null;
  readonly taskTitle?: string | null;
  readonly durationMinutes: number;
  readonly completedAt?: string;
}

function isMissingFocusTableError(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) return false;
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    /does not exist|schema cache/i.test(error.message ?? '')
  );
}

/**
 * Lists all recorded focus sessions sorted newest-first by `completedAt`.
 */
export async function listFocusSessions(): Promise<FocusSessionRecord[]> {
  if (isLocalWorkspaceActive()) {
    return localListFocusSessions();
  }
  const all = await db.focus_sessions.toArray();
  return all.sort((a, b) => b.completedAt.localeCompare(a.completedAt));
}

/**
 * Saves a completed focus session locally in IndexedDB and atomically queues
 * an outbox sync entry for Supabase `focus_sessions`.
 */
export async function createFocusSession(
  input: CreateFocusSessionInput,
): Promise<FocusSessionRecord> {
  if (isLocalWorkspaceActive()) {
    return localCreateFocusSession(input);
  }
  const durationMinutes = Math.max(1, Math.round(input.durationMinutes));
  const completedAt = input.completedAt ?? new Date().toISOString();

  const record: FocusSessionRecord = {
    id: createUuid(),
    userId: input.userId || 'local',
    taskId: input.taskId ?? null,
    taskTitle: input.taskTitle?.trim() || null,
    durationMinutes,
    completedAt,
  };

  await db.transaction('rw', [db.focus_sessions, db.sync_changes], async () => {
    await db.focus_sessions.add(record);
    await enqueueSyncChangeInTx('focus_session', record.id, 'create', 1);
  });

  notifySyncQueueMutated();
  return record;
}

/**
 * Deletes a focus session from IndexedDB and atomically queues a Supabase
 * delete mutation in `sync_changes`.
 */
export async function deleteFocusSession(sessionId: string): Promise<void> {
  if (isLocalWorkspaceActive()) {
    return localDeleteFocusSession(sessionId);
  }
  await db.transaction('rw', [db.focus_sessions, db.sync_changes], async () => {
    await db.focus_sessions.delete(sessionId);
    await enqueueSyncChangeInTx('focus_session', sessionId, 'delete', 1);
  });

  notifySyncQueueMutated();
}

/**
 * Deletes a single focus session row from Supabase `focus_sessions`.
 */
export async function deleteFocusSessionFromSupabase(
  sessionId: string,
  userId: string,
): Promise<void> {
  const client = getSupabaseClient();
  if (!client || !userId || userId === 'local') return;

  const { error } = await client
    .from('focus_sessions')
    .delete()
    .eq('user_id', userId)
    .eq('id', sessionId);

  if (error && !isMissingFocusTableError(error)) {
    throw new Error(error.message);
  }
}

/**
 * Upserts a single focus session into Supabase `focus_sessions`.
 */
export async function pushFocusSessionToSupabase(
  session: FocusSessionRecord,
  userId: string,
): Promise<void> {
  const client = getSupabaseClient();
  if (!client || !userId || userId === 'local') return;

  const { error } = await client.from('focus_sessions').upsert(
    {
      id: session.id,
      user_id: userId,
      task_id: session.taskId ?? null,
      task_title: session.taskTitle ?? null,
      duration_minutes: session.durationMinutes,
      completed_at: session.completedAt,
    },
    { onConflict: 'id' },
  );

  if (error && !isMissingFocusTableError(error)) {
    throw new Error(error.message);
  }
}

/**
 * Pulls remote `focus_sessions` from Supabase and merges any missing or newer
 * sessions into IndexedDB without overwriting locally queued entries.
 */
export async function syncFocusSessionsWithSupabase(
  userId: string,
): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client || !userId || userId === 'local') return false;

  const { data, error } = await client
    .from('focus_sessions')
    .select('*')
    .eq('user_id', userId);

  if (error) {
    if (isMissingFocusTableError(error)) return false;
    throw new Error(error.message);
  }

  const actionable = await listActionableChanges();
  const pendingIds = new Set(
    actionable
      .filter((c) => c.entityType === 'focus_session')
      .map((c) => c.entityId),
  );

  const remoteSessions: FocusSessionRecord[] = (data ?? []).map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    taskId: typeof r.task_id === 'string' ? r.task_id : null,
    taskTitle: typeof r.task_title === 'string' ? r.task_title : null,
    durationMinutes: Math.max(1, Number(r.duration_minutes ?? 1)),
    completedAt: String(r.completed_at),
  }));

  const localSessions = await db.focus_sessions.toArray();
  const localById = new Map(localSessions.map((s) => [s.id, s]));

  const toPut: FocusSessionRecord[] = [];
  for (const remote of remoteSessions) {
    if (pendingIds.has(remote.id)) continue;
    const local = localById.get(remote.id);
    if (
      !local ||
      remote.completedAt > local.completedAt ||
      remote.durationMinutes !== local.durationMinutes ||
      remote.taskTitle !== local.taskTitle
    ) {
      toPut.push(remote);
    }
  }

  if (toPut.length > 0) {
    await db.focus_sessions.bulkPut(toPut);
    return true;
  }
  return false;
}
