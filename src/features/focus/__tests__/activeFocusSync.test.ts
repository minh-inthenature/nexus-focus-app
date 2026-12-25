import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ActiveFocusSessionRecord,
  FocusSessionRecord,
} from '@/services/storage/db';

const mocks = vi.hoisted(() => {
  const activeCache = new Map<string, ActiveFocusSessionRecord>();
  const focusHistory = new Map<string, FocusSessionRecord>();
  const syncChanges: Array<Record<string, unknown>> = [];

  const remoteUpsert = vi.fn();
  const remoteMaybeSingle = vi.fn();
  const remoteRemoveChannel = vi.fn();
  let lastChannelHandlers: {
    postgresChanges?: (payload: {
      eventType?: string;
      new?: Record<string, unknown>;
      old?: Record<string, unknown>;
    }) => void;
    subscribeCb?: (status: string) => void;
  } = {};

  const mockSupabaseClient = {
    from: (table: string) => {
      if (table === 'active_focus_sessions') {
        return {
          upsert: (row: Record<string, unknown>, opts?: unknown) =>
            remoteUpsert(row, opts),
          select: () => ({
            eq: () => ({
              maybeSingle: () => remoteMaybeSingle(),
            }),
          }),
        };
      }
      if (table === 'focus_sessions') {
        return {
          upsert: vi.fn().mockResolvedValue({ error: null }),
          select: () => ({
            eq: () => ({
              range: vi.fn().mockResolvedValue({ data: [], error: null }),
            }),
          }),
        };
      }
      return {
        upsert: vi.fn().mockResolvedValue({ error: null }),
      };
    },
    channel: () => {
      const ch = {
        on: (
          _type: string,
          _filter: unknown,
          cb: (payload: {
            eventType?: string;
            new?: Record<string, unknown>;
            old?: Record<string, unknown>;
          }) => void,
        ) => {
          lastChannelHandlers.postgresChanges = cb;
          return ch;
        },
        subscribe: (cb: (status: string) => void) => {
          lastChannelHandlers.subscribeCb = cb;
          cb('SUBSCRIBED');
          return ch;
        },
      };
      return ch;
    },
    removeChannel: (...args: unknown[]) => remoteRemoveChannel(...args),
  };

  let supabaseEnabled = true;

  return {
    activeCache,
    focusHistory,
    syncChanges,
    remoteUpsert,
    remoteMaybeSingle,
    remoteRemoveChannel,
    mockSupabaseClient,
    getLastChannelHandlers: () => lastChannelHandlers,
    resetChannelHandlers: () => {
      lastChannelHandlers = {};
    },
    setSupabaseEnabled: (enabled: boolean) => {
      supabaseEnabled = enabled;
    },
    getSupabaseClient: () => (supabaseEnabled ? mockSupabaseClient : null),
  };
});

vi.mock('@/services/auth/supabase.client', () => ({
  getSupabaseClient: () => mocks.getSupabaseClient(),
}));

vi.mock('@/services/storage/db', async () => {
  const actual = await vi.importActual<typeof import('@/services/storage/db')>(
    '@/services/storage/db',
  );
  return {
    ...actual,
    db: {
      active_focus_sessions: {
        get: async (userId: string) => mocks.activeCache.get(userId) ?? undefined,
        put: async (record: ActiveFocusSessionRecord) => {
          mocks.activeCache.set(record.userId, record);
        },
        delete: async (userId: string) => {
          mocks.activeCache.delete(userId);
        },
      },
      focus_sessions: {
        put: async (record: FocusSessionRecord) => {
          mocks.focusHistory.set(record.id, record);
        },
        add: async (record: FocusSessionRecord) => {
          if (mocks.focusHistory.has(record.id)) {
            throw new Error('ConstraintError: key already exists');
          }
          mocks.focusHistory.set(record.id, record);
        },
        toArray: async () => Array.from(mocks.focusHistory.values()),
        get: async (id: string) => mocks.focusHistory.get(id) ?? undefined,
        delete: async (id: string) => {
          mocks.focusHistory.delete(id);
        },
      },
      focus_blocklist: {
        toArray: async () => [],
      },
      sync_changes: {
        where: () => ({
          equals: () => ({
            filter: () => ({
              first: async () => undefined,
            }),
          }),
          notEqual: () => ({
            toArray: async () => [],
          }),
        }),
        add: async (row: Record<string, unknown>) => {
          mocks.syncChanges.push(row);
        },
        put: async (row: Record<string, unknown>) => {
          mocks.syncChanges.push(row);
        },
      },
      transaction: async (
        _mode: string,
        _tables: unknown,
        fn: () => Promise<unknown>,
      ) => fn(),
    },
  };
});

import {
  isActiveFocusTableMarkedMissing,
  reconcileActiveFocusSession,
  resetActiveFocusSyncHealthForTests,
  saveAndPushActiveFocusSession,
  subscribeActiveFocusSession,
} from '@/services/storage/activeFocusSession.repository';
import { createFocusSession } from '@/services/storage/focusSessions.repository';
import {
  FOCUS_COMPLETION_NOTIFICATION_ID,
} from '@/utils/notifications';
import * as notifications from '@/utils/notifications';
import { useAuthStore } from '@/stores/useAuthStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import {
  isFocusLockInActive,
  useFocusStore,
} from '../stores/useFocusStore';

function createWindowStub() {
  const storage = new Map<string, string>();
  const target = new EventTarget();
  return {
    innerWidth: 1280,
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storage.set(k, v);
      },
      removeItem: (k: string) => {
        storage.delete(k);
      },
    },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
  };
}

describe('Cross-device real-time Focus Session syncing', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T10:00:00.000Z'));
    vi.stubGlobal('window', createWindowStub());
    vi.stubGlobal('navigator', { onLine: true, userAgent: 'NexusDesktop' });

    mocks.activeCache.clear();
    mocks.focusHistory.clear();
    mocks.syncChanges.length = 0;
    mocks.remoteUpsert.mockReset().mockResolvedValue({ error: null });
    mocks.remoteMaybeSingle.mockReset().mockResolvedValue({ data: null, error: null });
    mocks.remoteRemoveChannel.mockReset();
    mocks.resetChannelHandlers();
    mocks.setSupabaseEnabled(true);
    resetActiveFocusSyncHealthForTests();

    useWorkspaceStore.setState({ mode: 'cloud', activeLocalWorkspace: null });
    useAuthStore.setState({
      status: 'authenticated',
      localMode: false,
      session: {
        user: { id: 'user-1', email: 'dev@nexus.app' },
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      } as never,
    });

    useFocusStore.getState().stopRealtimeSync();
    useFocusStore.setState({
      initialized: true,
      sessions: [],
      phase: 'focus',
      mode: 'countdown',
      targetMinutes: 25,
      durationSeconds: 25 * 60,
      status: 'idle',
      startedAtMs: null,
      endAtMs: null,
      pausedRemainingSeconds: null,
      accumulatedMs: 0,
      elapsedMs: 0,
      activeSessionId: null,
      sourceDevice: null,
      isRemoteSession: false,
      isMirroringLockIn: false,
      activeSessionUpdatedAt: null,
      realtimeStatus: 'idle',
      linkedTaskId: 'task-42',
      linkedTaskTitle: 'Ship Realtime Focus',
      deviceMode: 'synced',
      shieldPreset: 'strict',
      strictLockIn: true,
      lastCompletedSession: null,
      lastCompletedPhase: null,
    });
  });

  afterEach(() => {
    useFocusStore.getState().stopRealtimeSync();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await Promise.resolve();
  }
}

  it('pushes only state transitions (start, pause, resume, extend +15m, cancel) with zero per-second ticks', async () => {
    const store = useFocusStore.getState();

    store.start();
    await flushMicrotasks();
    expect(mocks.remoteUpsert).toHaveBeenCalledTimes(1);
    const startPayload = mocks.remoteUpsert.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(startPayload.status).toBe('running');
    expect(startPayload.mode).toBe('focus');
    expect(startPayload.duration_seconds).toBe(1500);
    expect(startPayload.task_title).toBe('Ship Realtime Focus');
    expect(startPayload.end_at).toBe('2026-12-25T10:25:00.000Z');
    expect(mocks.remoteUpsert.mock.calls[0]?.[1]).toEqual({ onConflict: 'user_id' });

    // Advance 30 seconds — timer ticks locally with ZERO Supabase calls
    vi.advanceTimersByTime(30_000);
    await flushMicrotasks();
    expect(mocks.remoteUpsert).toHaveBeenCalledTimes(1);
    expect(useFocusStore.getState().elapsedMs).toBe(30_000);

    // Extend +15m while running
    useFocusStore.getState().extendSession(15);
    await flushMicrotasks();
    expect(mocks.remoteUpsert).toHaveBeenCalledTimes(2);
    const extendPayload = mocks.remoteUpsert.mock.calls[1]?.[0] as Record<string, unknown>;
    expect(extendPayload.status).toBe('running');
    expect(extendPayload.duration_seconds).toBe(40 * 60);
    expect(extendPayload.end_at).toBe('2026-12-25T10:40:00.000Z');

    // Pause
    useFocusStore.getState().pause();
    await flushMicrotasks();
    expect(mocks.remoteUpsert).toHaveBeenCalledTimes(3);
    const pausePayload = mocks.remoteUpsert.mock.calls[2]?.[0] as Record<string, unknown>;
    expect(pausePayload.status).toBe('paused');
    expect(pausePayload.end_at).toBeNull();
    expect(pausePayload.paused_remaining_seconds).toBe(40 * 60 - 30);

    // Resume
    vi.advanceTimersByTime(60_000);
    useFocusStore.getState().start();
    await flushMicrotasks();
    expect(mocks.remoteUpsert).toHaveBeenCalledTimes(4);
    const resumePayload = mocks.remoteUpsert.mock.calls[3]?.[0] as Record<string, unknown>;
    expect(resumePayload.status).toBe('running');
    expect(resumePayload.paused_remaining_seconds).toBeNull();

    // Cancel (reset)
    useFocusStore.getState().reset();
    await flushMicrotasks();
    expect(mocks.remoteUpsert).toHaveBeenCalledTimes(5);
    const cancelPayload = mocks.remoteUpsert.mock.calls[4]?.[0] as Record<string, unknown>;
    expect(cancelPayload.status).toBe('cancelled');
  });

  it('reconciles offline queued updates using Latest-Write-Wins (updated_at)', async () => {
    const localNewer: ActiveFocusSessionRecord = {
      id: 'sess-lww-1',
      userId: 'user-1',
      taskId: 't1',
      taskTitle: 'Offline Session',
      mode: 'focus',
      status: 'paused',
      durationSeconds: 1500,
      startedAt: '2026-12-25T09:50:00.000Z',
      endAt: null,
      pausedRemainingSeconds: 900,
      strictLockIn: false,
      sourceDevice: 'mobile',
      updatedAt: '2026-12-25T09:59:00.000Z',
      pendingSync: true,
    };

    // Case 1: Local pending change is newer than remote -> pushes local
    await saveAndPushActiveFocusSession(localNewer, { syncRemote: false });
    mocks.activeCache.set('user-1', { ...localNewer, pendingSync: true });
    mocks.remoteMaybeSingle.mockResolvedValueOnce({
      data: {
        id: 'sess-lww-1',
        user_id: 'user-1',
        task_id: 't1',
        task_title: 'Offline Session',
        mode: 'focus',
        status: 'running',
        duration_seconds: 1500,
        started_at: '2026-12-25T09:50:00.000Z',
        end_at: '2026-12-25T10:15:00.000Z',
        paused_remaining_seconds: null,
        strict_lock_in: false,
        source_device: 'desktop',
        updated_at: '2026-12-25T09:55:00.000Z',
      },
      error: null,
    });

    const resLocalWins = await reconcileActiveFocusSession('user-1');
    expect(resLocalWins.source).toBe('local');
    expect(resLocalWins.record?.status).toBe('paused');
    expect(mocks.remoteUpsert).toHaveBeenCalledTimes(1);

    // Case 2: Remote is newer than local pending change -> remote wins and updates cache
    mocks.remoteUpsert.mockClear();
    mocks.activeCache.set('user-1', {
      ...localNewer,
      updatedAt: '2026-12-25T09:55:00.000Z',
      pendingSync: true,
    });
    mocks.remoteMaybeSingle.mockResolvedValueOnce({
      data: {
        id: 'sess-lww-2',
        user_id: 'user-1',
        task_id: 't2',
        task_title: 'Newer Remote Session',
        mode: 'focus',
        status: 'running',
        duration_seconds: 2700,
        started_at: '2026-12-25T09:58:00.000Z',
        end_at: '2026-12-25T10:43:00.000Z',
        paused_remaining_seconds: null,
        strict_lock_in: true,
        source_device: 'desktop',
        updated_at: '2026-12-25T10:00:00.000Z',
      },
      error: null,
    });

    const resRemoteWins = await reconcileActiveFocusSession('user-1');
    expect(resRemoteWins.source).toBe('remote');
    expect(resRemoteWins.record?.id).toBe('sess-lww-2');
    expect(mocks.remoteUpsert).not.toHaveBeenCalled();
    expect(mocks.activeCache.get('user-1')?.id).toBe('sess-lww-2');
    expect(mocks.activeCache.get('user-1')?.pendingSync).toBe(false);
  });

  it('handles Realtime remote start, pause, extend, cancel, and completion without duplicate logs', async () => {
    const scheduleSpy = vi.spyOn(notifications, 'scheduleLocalNotification');
    const cancelSpy = vi.spyOn(notifications, 'cancelScheduledLocalNotification');
    const emitToastSpy = vi.spyOn(notifications, 'emitInAppNotification');

    useFocusStore.getState().setShieldPreset('off');
    useFocusStore.getState().startRealtimeSync('user-1');

    const handlers = mocks.getLastChannelHandlers();
    expect(handlers.postgresChanges).toBeDefined();

    // 1. Remote start on Mobile
    handlers.postgresChanges!({
      eventType: 'INSERT',
      new: {
        id: 'remote-sess-99',
        user_id: 'user-1',
        task_id: 'task-99',
        task_title: 'Deep Reading',
        mode: 'focus',
        status: 'running',
        duration_seconds: 1500,
        started_at: '2026-12-25T09:55:00.000Z',
        end_at: '2026-12-25T10:20:00.000Z',
        paused_remaining_seconds: null,
        strict_lock_in: false,
        source_device: 'mobile',
        updated_at: '2026-12-25T09:55:00.000Z',
      },
    });

    let state = useFocusStore.getState();
    expect(state.status).toBe('running');
    expect(state.isRemoteSession).toBe(true);
    expect(state.sourceDevice).toBe('mobile');
    expect(state.linkedTaskTitle).toBe('Deep Reading');
    expect(state.elapsedMs).toBe(5 * 60_000);
    expect(scheduleSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        id: FOCUS_COMPLETION_NOTIFICATION_ID,
        atMs: Date.parse('2026-12-25T10:20:00.000Z'),
      }),
    );

    // Join / Mirror Lock-In enters fullscreen lock-in even with shieldPreset === 'off'
    expect(isFocusLockInActive(state)).toBe(false);
    useFocusStore.getState().joinMirrorLockIn();
    expect(useFocusStore.getState().isMirroringLockIn).toBe(true);
    expect(isFocusLockInActive(useFocusStore.getState())).toBe(true);

    // 2. Remote extend +15m
    handlers.postgresChanges!({
      eventType: 'UPDATE',
      new: {
        id: 'remote-sess-99',
        user_id: 'user-1',
        task_id: 'task-99',
        task_title: 'Deep Reading',
        mode: 'focus',
        status: 'running',
        duration_seconds: 2400,
        started_at: '2026-12-25T09:55:00.000Z',
        end_at: '2026-12-25T10:35:00.000Z',
        paused_remaining_seconds: null,
        strict_lock_in: false,
        source_device: 'mobile',
        updated_at: '2026-12-25T10:00:05.000Z',
      },
    });
    expect(useFocusStore.getState().durationSeconds).toBe(2400);
    expect(useFocusStore.getState().endAtMs).toBe(Date.parse('2026-12-25T10:35:00.000Z'));

    // 3. Remote pause cancels pending completion notification
    cancelSpy.mockClear();
    handlers.postgresChanges!({
      eventType: 'UPDATE',
      new: {
        id: 'remote-sess-99',
        user_id: 'user-1',
        task_id: 'task-99',
        task_title: 'Deep Reading',
        mode: 'focus',
        status: 'paused',
        duration_seconds: 2400,
        started_at: '2026-12-25T09:55:00.000Z',
        end_at: null,
        paused_remaining_seconds: 2000,
        strict_lock_in: false,
        source_device: 'mobile',
        updated_at: '2026-12-25T10:01:40.000Z',
      },
    });
    expect(useFocusStore.getState().status).toBe('paused');
    expect(cancelSpy).toHaveBeenCalledWith(FOCUS_COMPLETION_NOTIFICATION_ID);

    // 4. Remote completed cancels notification, resets timer, writes ZERO duplicate history rows
    cancelSpy.mockClear();
    mocks.focusHistory.clear();
    handlers.postgresChanges!({
      eventType: 'UPDATE',
      new: {
        id: 'remote-sess-99',
        user_id: 'user-1',
        task_id: 'task-99',
        task_title: 'Deep Reading',
        mode: 'focus',
        status: 'completed',
        duration_seconds: 2400,
        started_at: '2026-12-25T09:55:00.000Z',
        end_at: null,
        paused_remaining_seconds: null,
        strict_lock_in: false,
        source_device: 'mobile',
        updated_at: '2026-12-25T10:02:00.000Z',
      },
    });
    state = useFocusStore.getState();
    expect(state.status).toBe('idle');
    expect(state.isRemoteSession).toBe(false);
    expect(state.isMirroringLockIn).toBe(false);
    expect(cancelSpy).toHaveBeenCalledWith(FOCUS_COMPLETION_NOTIFICATION_ID);
    expect(mocks.focusHistory.size).toBe(0);
    expect(emitToastSpy).toHaveBeenCalled();

    // 5. Remote start then cancel cleans up cleanly
    handlers.postgresChanges!({
      eventType: 'UPDATE',
      new: {
        id: 'remote-sess-100',
        user_id: 'user-1',
        task_id: null,
        task_title: 'Quick Sprint',
        mode: 'focus',
        status: 'running',
        duration_seconds: 900,
        started_at: '2026-12-25T10:03:00.000Z',
        end_at: '2026-12-25T10:18:00.000Z',
        paused_remaining_seconds: null,
        strict_lock_in: true,
        source_device: 'desktop',
        updated_at: '2026-12-25T10:03:00.000Z',
      },
    });
    expect(useFocusStore.getState().status).toBe('running');

    cancelSpy.mockClear();
    handlers.postgresChanges!({
      eventType: 'UPDATE',
      new: {
        id: 'remote-sess-100',
        user_id: 'user-1',
        task_id: null,
        task_title: 'Quick Sprint',
        mode: 'focus',
        status: 'cancelled',
        duration_seconds: 900,
        started_at: '2026-12-25T10:03:00.000Z',
        end_at: null,
        paused_remaining_seconds: null,
        strict_lock_in: true,
        source_device: 'desktop',
        updated_at: '2026-12-25T10:04:00.000Z',
      },
    });
    expect(useFocusStore.getState().status).toBe('idle');
    expect(cancelSpy).toHaveBeenCalledWith(FOCUS_COMPLETION_NOTIFICATION_ID);

    // Cleanup removes channel
    const unsub = subscribeActiveFocusSession('user-1', {
      onRemoteChange: () => {},
    });
    unsub();
    expect(mocks.remoteRemoveChannel).toHaveBeenCalled();
  });

  it('writes strictly one completed focus_sessions record when using shared session id (idempotent upsert)', async () => {
    await createFocusSession({
      id: 'shared-session-uuid-1',
      userId: 'user-1',
      taskId: 't-1',
      taskTitle: 'Idempotent Focus',
      durationMinutes: 25,
      completedAt: '2026-12-25T10:25:00.000Z',
    });

    await createFocusSession({
      id: 'shared-session-uuid-1',
      userId: 'user-1',
      taskId: 't-1',
      taskTitle: 'Idempotent Focus',
      durationMinutes: 25,
      completedAt: '2026-12-25T10:25:00.000Z',
    });

    expect(mocks.focusHistory.size).toBe(1);
    expect(mocks.focusHistory.get('shared-session-uuid-1')?.durationMinutes).toBe(25);
  });

  it('degrades gracefully without breaking the local timer when table is missing or offline', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.remoteUpsert.mockResolvedValueOnce({
      error: {
        code: 'PGRST205',
        message: "Could not find the table 'public.active_focus_sessions' in the schema cache",
      },
    });

    useFocusStore.getState().start();
    await flushMicrotasks();

    expect(useFocusStore.getState().status).toBe('running');
    expect(isActiveFocusTableMarkedMissing()).toBe(true);
    expect(warnSpy).toHaveBeenCalledTimes(1);

    // Subsequent transitions stay local without retrying or throwing
    mocks.remoteUpsert.mockClear();
    useFocusStore.getState().pause();
    await flushMicrotasks();
    expect(useFocusStore.getState().status).toBe('paused');
    expect(mocks.remoteUpsert).not.toHaveBeenCalled();

    // Offline transition keeps pendingSync in IndexedDB without breaking timer
    resetActiveFocusSyncHealthForTests();
    vi.stubGlobal('navigator', { onLine: false, userAgent: 'NexusDesktop' });
    useFocusStore.getState().start();
    await flushMicrotasks();
    expect(useFocusStore.getState().status).toBe('running');
    expect(mocks.activeCache.get('user-1')?.pendingSync).toBe(true);
  });
});
