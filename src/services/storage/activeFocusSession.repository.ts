import { getPlatform } from '@/platform';
import { getSupabaseClient } from '@/services/auth/supabase.client';
import {
  db,
  type ActiveFocusSessionMode,
  type ActiveFocusSessionRecord,
  type ActiveFocusSessionStatus,
  type FocusSourceDevice,
} from './db';

const ACTIVE_FOCUS_TABLE = 'active_focus_sessions';

let activeFocusTableMissing = false;
let missingTableWarningEmitted = false;

export function resetActiveFocusSyncHealthForTests(): void {
  activeFocusTableMissing = false;
  missingTableWarningEmitted = false;
}

export function isActiveFocusTableMarkedMissing(): boolean {
  return activeFocusTableMissing;
}

export function isMissingActiveFocusTableError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    /does not exist|schema cache/i.test(error.message ?? '')
  );
}

function markTableMissingOnce(): void {
  activeFocusTableMissing = true;
  if (!missingTableWarningEmitted) {
    missingTableWarningEmitted = true;
    console.warn(
      '[Nexus] `active_focus_sessions` table is missing in Supabase. Run migration 20261225000002_active_focus_sessions.sql to enable cross-device real-time Focus syncing. Local timer continues normally.',
    );
  }
}

function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * Detects the originating device category for synced Focus sessions.
 */
export function detectFocusSourceDevice(): FocusSourceDevice {
  try {
    const runtime = getPlatform().runtime;
    if (runtime.isDesktop) return 'desktop';
    if (runtime.isAndroid) return 'mobile';
  } catch {
    // Fall through to viewport/UA heuristics in tests or restricted runtimes
  }

  if (typeof window !== 'undefined') {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent ?? '' : '';
    if (
      window.innerWidth < 640 ||
      /Android|iPhone|iPad|iPod|Mobile/i.test(ua)
    ) {
      return 'mobile';
    }
    return 'desktop';
  }

  return 'web';
}

/**
 * Formats a `FocusSourceDevice` value for compact UI badges.
 */
export function formatFocusSourceDeviceLabel(
  device: FocusSourceDevice | null | undefined,
): string {
  if (device === 'mobile') return 'Mobile';
  if (device === 'desktop') return 'Desktop';
  return 'Web';
}

function parseMode(raw: unknown): ActiveFocusSessionMode {
  if (raw === 'break' || raw === 'stopwatch') return raw;
  return 'focus';
}

function parseStatus(raw: unknown): ActiveFocusSessionStatus {
  if (raw === 'paused' || raw === 'completed' || raw === 'cancelled') {
    return raw;
  }
  return 'running';
}

function parseSourceDevice(raw: unknown): FocusSourceDevice {
  if (raw === 'mobile' || raw === 'web') return raw;
  return 'desktop';
}

/**
 * Safely maps a Supabase `active_focus_sessions` row into a typed local record.
 */
export function mapRemoteRowToActiveFocusSession(
  row: Record<string, unknown> | null | undefined,
): ActiveFocusSessionRecord | null {
  if (!row || typeof row !== 'object') return null;
  if (typeof row.id !== 'string' || !row.id) return null;
  if (typeof row.user_id !== 'string' || !row.user_id) return null;

  const durationSeconds = Number(row.duration_seconds ?? 0);
  const pausedRemaining =
    row.paused_remaining_seconds === null ||
    row.paused_remaining_seconds === undefined
      ? null
      : Number(row.paused_remaining_seconds);

  const startedAt =
    typeof row.started_at === 'string' && row.started_at
      ? row.started_at
      : new Date().toISOString();
  const updatedAt =
    typeof row.updated_at === 'string' && row.updated_at
      ? row.updated_at
      : startedAt;

  return {
    id: row.id,
    userId: row.user_id,
    taskId: typeof row.task_id === 'string' ? row.task_id : null,
    taskTitle: typeof row.task_title === 'string' ? row.task_title : null,
    mode: parseMode(row.mode),
    status: parseStatus(row.status),
    durationSeconds: Number.isFinite(durationSeconds)
      ? Math.max(0, Math.round(durationSeconds))
      : 0,
    startedAt,
    endAt: typeof row.end_at === 'string' && row.end_at ? row.end_at : null,
    pausedRemainingSeconds:
      pausedRemaining !== null && Number.isFinite(pausedRemaining)
        ? Math.max(0, Math.round(pausedRemaining))
        : null,
    strictLockIn: Boolean(row.strict_lock_in),
    sourceDevice: parseSourceDevice(row.source_device),
    updatedAt,
    pendingSync: false,
  };
}

function toTimestampMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Reads the cached active focus session record from IndexedDB.
 */
export async function getCachedActiveFocusSession(
  userId: string,
): Promise<ActiveFocusSessionRecord | null> {
  if (!db.active_focus_sessions || !userId) return null;
  try {
    const exact = await db.active_focus_sessions.get(userId);
    if (exact) return exact;
    return null;
  } catch {
    return null;
  }
}

/**
 * Writes an active focus session snapshot into IndexedDB (offline-first cache).
 */
export async function cacheActiveFocusSession(
  record: ActiveFocusSessionRecord,
): Promise<void> {
  if (!db.active_focus_sessions) return;
  try {
    await db.active_focus_sessions.put(record);
  } catch {
    // Non-fatal in restricted/mocked IndexedDB environments
  }
}

/**
 * Removes the cached active focus session for a user from IndexedDB.
 */
export async function clearCachedActiveFocusSession(
  userId: string,
): Promise<void> {
  if (!db.active_focus_sessions || !userId) return;
  try {
    await db.active_focus_sessions.delete(userId);
  } catch {
    // Non-fatal
  }
}

async function clearPendingFlagIfCurrent(
  userId: string,
  expectedUpdatedAt: string,
): Promise<void> {
  if (!db.active_focus_sessions) return;
  try {
    const current = await db.active_focus_sessions.get(userId);
    if (current && current.updatedAt === expectedUpdatedAt && current.pendingSync) {
      await db.active_focus_sessions.put({
        ...current,
        pendingSync: false,
      });
    }
  } catch {
    // Non-fatal
  }
}

/**
 * Upserts a state transition to Supabase `active_focus_sessions`.
 * Never throws: degrades gracefully when offline or when the table is missing.
 */
export async function pushActiveFocusSessionToSupabase(
  record: ActiveFocusSessionRecord,
  userId: string,
): Promise<'pushed' | 'missing_table' | 'offline_or_error'> {
  if (!userId || userId === 'local' || activeFocusTableMissing) {
    return activeFocusTableMissing ? 'missing_table' : 'offline_or_error';
  }
  if (isBrowserOffline()) {
    return 'offline_or_error';
  }

  const client = getSupabaseClient();
  if (!client) {
    return 'offline_or_error';
  }

  try {
    const { error } = await client.from(ACTIVE_FOCUS_TABLE).upsert(
      {
        id: record.id,
        user_id: userId,
        task_id: record.taskId ?? null,
        task_title: record.taskTitle ?? null,
        mode: record.mode,
        status: record.status,
        duration_seconds: Math.max(0, Math.round(record.durationSeconds)),
        started_at: record.startedAt,
        end_at: record.endAt ?? null,
        paused_remaining_seconds:
          record.pausedRemainingSeconds === null
            ? null
            : Math.max(0, Math.round(record.pausedRemainingSeconds)),
        strict_lock_in: Boolean(record.strictLockIn),
        source_device: record.sourceDevice,
        updated_at: record.updatedAt,
      },
      { onConflict: 'user_id' },
    );

    if (error) {
      if (isMissingActiveFocusTableError(error)) {
        markTableMissingOnce();
        await clearPendingFlagIfCurrent(userId, record.updatedAt);
        return 'missing_table';
      }
      return 'offline_or_error';
    }

    await clearPendingFlagIfCurrent(userId, record.updatedAt);
    return 'pushed';
  } catch {
    return 'offline_or_error';
  }
}

/**
 * Saves a Focus state transition to IndexedDB immediately and pushes to Supabase
 * when remote sync is enabled.
 */
export async function saveAndPushActiveFocusSession(
  record: ActiveFocusSessionRecord,
  options?: { syncRemote?: boolean },
): Promise<'cached_only' | 'pushed' | 'missing_table' | 'offline_or_error'> {
  const syncRemote = Boolean(
    options?.syncRemote && record.userId && record.userId !== 'local',
  );
  const toCache: ActiveFocusSessionRecord = {
    ...record,
    pendingSync: syncRemote && !activeFocusTableMissing,
  };

  await cacheActiveFocusSession(toCache);

  if (!syncRemote) {
    return 'cached_only';
  }
  return pushActiveFocusSessionToSupabase(toCache, record.userId);
}

/**
 * Fetches the current user's active focus session row from Supabase.
 */
export async function fetchRemoteActiveFocusSession(userId: string): Promise<{
  record: ActiveFocusSessionRecord | null;
  status: 'ok' | 'missing_table' | 'error';
}> {
  if (!userId || userId === 'local' || activeFocusTableMissing) {
    return {
      record: null,
      status: activeFocusTableMissing ? 'missing_table' : 'error',
    };
  }
  if (isBrowserOffline()) {
    return { record: null, status: 'error' };
  }

  const client = getSupabaseClient();
  if (!client) {
    return { record: null, status: 'error' };
  }

  try {
    const { data, error } = await client
      .from(ACTIVE_FOCUS_TABLE)
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      if (isMissingActiveFocusTableError(error)) {
        markTableMissingOnce();
        return { record: null, status: 'missing_table' };
      }
      return { record: null, status: 'error' };
    }

    return {
      record: mapRemoteRowToActiveFocusSession(
        data as Record<string, unknown> | null,
      ),
      status: 'ok',
    };
  } catch {
    return { record: null, status: 'error' };
  }
}

/**
 * Reconciles the cached IndexedDB active focus session with Supabase using
 * deterministic Latest-Write-Wins (`updated_at`) semantics.
 */
export async function reconcileActiveFocusSession(userId: string): Promise<{
  record: ActiveFocusSessionRecord | null;
  source: 'remote' | 'local' | 'none';
}> {
  const localForUser = await getCachedActiveFocusSession(userId);
  const localFallback =
    localForUser ?? (userId !== 'local' ? await getCachedActiveFocusSession('local') : null);

  const remoteRes = await fetchRemoteActiveFocusSession(userId);
  if (remoteRes.status !== 'ok') {
    return {
      record: localFallback,
      source: localFallback ? 'local' : 'none',
    };
  }

  const remote = remoteRes.record;
  const local = localFallback;
  const localMs = toTimestampMs(local?.updatedAt);
  const remoteMs = toTimestampMs(remote?.updatedAt);

  if (local?.pendingSync) {
    if (!remote || localMs > remoteMs) {
      const normalizedLocal: ActiveFocusSessionRecord = {
        ...local,
        userId,
      };
      await cacheActiveFocusSession(normalizedLocal);
      if (local.userId !== userId) {
        await clearCachedActiveFocusSession(local.userId);
      }
      await pushActiveFocusSessionToSupabase(normalizedLocal, userId);
      return { record: normalizedLocal, source: 'local' };
    }

    await cacheActiveFocusSession({ ...remote, pendingSync: false });
    return { record: remote, source: 'remote' };
  }

  if (remote && (!local || remoteMs > localMs)) {
    await cacheActiveFocusSession({ ...remote, pendingSync: false });
    return { record: remote, source: 'remote' };
  }

  if (local) {
    return { record: local, source: 'local' };
  }
  if (remote) {
    return { record: remote, source: 'remote' };
  }
  return { record: null, source: 'none' };
}

export interface ActiveFocusSubscriptionHandlers {
  onRemoteChange: (record: ActiveFocusSessionRecord | null) => void;
  onSubscribed?: () => void;
  onStatusChange?: (status: 'connected' | 'disconnected') => void;
}

/**
 * Subscribes to Supabase Realtime Postgres Changes for the current user's
 * `active_focus_sessions` row. Fails silently when Realtime or the table is unavailable.
 */
export function subscribeActiveFocusSession(
  userId: string,
  handlers: ActiveFocusSubscriptionHandlers,
): () => void {
  if (!userId || userId === 'local' || activeFocusTableMissing) {
    return () => {};
  }

  const client = getSupabaseClient();
  if (!client || typeof client.channel !== 'function') {
    return () => {};
  }

  const channel = client
    .channel(`nexus:active-focus:${userId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: ACTIVE_FOCUS_TABLE,
        filter: `user_id=eq.${userId}`,
      },
      (payload: {
        eventType?: string;
        new?: Record<string, unknown>;
        old?: Record<string, unknown>;
      }) => {
        if (payload.eventType === 'DELETE') {
          handlers.onRemoteChange(null);
          return;
        }
        const mapped = mapRemoteRowToActiveFocusSession(payload.new ?? null);
        if (mapped) {
          handlers.onRemoteChange(mapped);
        }
      },
    )
    .subscribe((subStatus: string) => {
      if (subStatus === 'SUBSCRIBED') {
        handlers.onStatusChange?.('connected');
        handlers.onSubscribed?.();
      } else if (
        subStatus === 'CHANNEL_ERROR' ||
        subStatus === 'TIMED_OUT' ||
        subStatus === 'CLOSED'
      ) {
        handlers.onStatusChange?.('disconnected');
      }
    });

  return () => {
    try {
      void client.removeChannel(channel);
    } catch {
      // Non-fatal cleanup
    }
  };
}
