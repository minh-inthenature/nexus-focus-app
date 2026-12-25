import { create } from 'zustand';
import {
  addFocusBlocklistItem as repoAddFocusBlocklistItem,
  applyFocusBlocklistPreset as repoApplyFocusBlocklistPreset,
  createFocusSession,
  createUuid,
  deleteFocusBlocklistItem as repoDeleteFocusBlocklistItem,
  deleteFocusSession,
  detectFocusSourceDevice,
  formatFocusSourceDeviceLabel,
  getCachedActiveFocusSession,
  getFocusBlockerService,
  listFocusBlocklistItems,
  listFocusSessions,
  pushFocusSessionToSupabase,
  reconcileActiveFocusSession,
  saveAndPushActiveFocusSession,
  subscribeActiveFocusSession,
  syncFocusSessionsWithSupabase,
  toggleFocusBlocklistItem as repoToggleFocusBlocklistItem,
  type ActiveFocusSessionMode,
  type ActiveFocusSessionRecord,
  type ActiveFocusSessionStatus,
  type FocusBlocklistItemKind,
  type FocusBlocklistItemRecord,
  type FocusBlocklistPresetId,
  type FocusSessionRecord,
  type FocusSourceDevice,
  type TaskRecord,
} from '@/services';
import { useAuthStore } from '@/stores/useAuthStore';
import { isLocalWorkspaceActive } from '@/stores/useWorkspaceStore';
import {
  cancelScheduledLocalNotification,
  emitInAppNotification,
  FOCUS_COMPLETION_NOTIFICATION_ID,
  notify,
  scheduleLocalNotification,
} from '@/utils/notifications';
import {
  applyAmbientSound,
  playCompletionChime,
  type FocusCompletionSound,
  type FocusSoundscape,
} from '../utils/focusAudio';
import {
  formatDurationCompact,
  type FocusMode,
  type FocusPhase,
} from '../utils/focusUtils';

const FOCUS_AUDIO_PREFS_KEY = 'nexus:focus-audio-prefs';
const FOCUS_SHIELD_PREFS_KEY = 'nexus:focus-shield-prefs';

export type FocusShieldPreset =
  | 'strict'
  | 'distractions_off'
  | 'gentle'
  | 'off';

export type FocusDeviceMode = 'this_device' | 'synced';
export type FocusRealtimeStatus = 'idle' | 'connected' | 'disconnected';

export const DEFAULT_SHIELD_BLOCKLIST = [
  'Social Media',
  'Video & Streaming',
  'News & Feeds',
  'Chat & Messaging',
] as const;

export const FOCUS_SHIELD_PRESET_META: Record<
  FocusShieldPreset,
  { readonly label: string; readonly description: string }
> = {
  strict: {
    label: 'Strict Lock-In',
    description: 'Auto-dims chrome, shields distractions, full lock-in mode.',
  },
  distractions_off: {
    label: 'Distractions Off',
    description: 'Silences non-focus alerts during your session.',
  },
  gentle: {
    label: 'Gentle Focus',
    description: 'Minimal reminders with a light focus shield.',
  },
  off: {
    label: 'Open Session',
    description: 'Timer only, no distraction shield.',
  },
};

interface PersistedFocusShieldPrefs {
  shieldPreset: FocusShieldPreset;
  shieldBlocklist: string[];
  deviceMode: FocusDeviceMode;
  strictLockIn: boolean;
  osBlockingEnabled: boolean;
}

function getDefaultOsBlockingEnabled(): boolean {
  try {
    return getFocusBlockerService().supportsNativeBlocking;
  } catch {
    return false;
  }
}

function loadShieldPrefs(): PersistedFocusShieldPrefs {
  const defaults: PersistedFocusShieldPrefs = {
    shieldPreset: 'strict',
    shieldBlocklist: [...DEFAULT_SHIELD_BLOCKLIST],
    deviceMode: 'synced',
    strictLockIn: false,
    osBlockingEnabled: getDefaultOsBlockingEnabled(),
  };
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(FOCUS_SHIELD_PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PersistedFocusShieldPrefs>;
    const validPresets = new Set<FocusShieldPreset>([
      'strict',
      'distractions_off',
      'gentle',
      'off',
    ]);
    const shieldPreset: FocusShieldPreset =
      parsed.shieldPreset && validPresets.has(parsed.shieldPreset)
        ? parsed.shieldPreset
        : defaults.shieldPreset;
    const shieldBlocklist = Array.isArray(parsed.shieldBlocklist)
      ? Array.from(
          new Set(
            parsed.shieldBlocklist
              .filter((x): x is string => typeof x === 'string')
              .map((x) => x.trim())
              .filter((x) => x.length > 0),
          ),
        )
      : defaults.shieldBlocklist;
    const deviceMode: FocusDeviceMode =
      parsed.deviceMode === 'this_device' || parsed.deviceMode === 'synced'
        ? parsed.deviceMode
        : defaults.deviceMode;
    const strictLockIn =
      typeof parsed.strictLockIn === 'boolean'
        ? parsed.strictLockIn
        : defaults.strictLockIn;
    const osBlockingEnabled =
      typeof parsed.osBlockingEnabled === 'boolean'
        ? parsed.osBlockingEnabled
        : defaults.osBlockingEnabled;
    return {
      shieldPreset,
      shieldBlocklist,
      deviceMode,
      strictLockIn,
      osBlockingEnabled,
    };
  } catch {
    return defaults;
  }
}

function persistShieldPrefs(prefs: PersistedFocusShieldPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FOCUS_SHIELD_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

interface PersistedFocusAudioPrefs {
  soundVolume: number;
  stopSoundOnEnd: boolean;
  completionSound: FocusCompletionSound;
}

function loadAudioPrefs(): PersistedFocusAudioPrefs {
  const defaults: PersistedFocusAudioPrefs = {
    soundVolume: 0.65,
    stopSoundOnEnd: true,
    completionSound: 'chime',
  };
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(FOCUS_AUDIO_PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PersistedFocusAudioPrefs>;
    const soundVolume =
      typeof parsed.soundVolume === 'number' && Number.isFinite(parsed.soundVolume)
        ? Math.max(0, Math.min(1, parsed.soundVolume))
        : defaults.soundVolume;
    const stopSoundOnEnd =
      typeof parsed.stopSoundOnEnd === 'boolean'
        ? parsed.stopSoundOnEnd
        : defaults.stopSoundOnEnd;
    const completionSound: FocusCompletionSound =
      parsed.completionSound === 'chime' ||
      parsed.completionSound === 'piano' ||
      parsed.completionSound === 'off'
        ? parsed.completionSound
        : defaults.completionSound;
    return { soundVolume, stopSoundOnEnd, completionSound };
  } catch {
    return defaults;
  }
}

function persistAudioPrefs(prefs: PersistedFocusAudioPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FOCUS_AUDIO_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

export type FocusTimerStatus = 'idle' | 'running' | 'paused' | 'completed';

interface FocusStoreState {
  initialized: boolean;
  loading: boolean;
  sessions: FocusSessionRecord[];

  phase: FocusPhase;
  mode: FocusMode;
  targetMinutes: number;
  status: FocusTimerStatus;
  startedAtMs: number | null;
  accumulatedMs: number;
  elapsedMs: number;

  activeSessionId: string | null;
  durationSeconds: number;
  endAtMs: number | null;
  pausedRemainingSeconds: number | null;
  sourceDevice: FocusSourceDevice | null;
  isRemoteSession: boolean;
  isMirroringLockIn: boolean;
  activeSessionUpdatedAt: string | null;
  realtimeStatus: FocusRealtimeStatus;

  linkedTaskId: string | null;
  linkedTaskTitle: string | null;

  soundscape: FocusSoundscape;
  soundVolume: number;
  soundMuted: boolean;
  stopSoundOnEnd: boolean;
  completionSound: FocusCompletionSound;

  shieldPreset: FocusShieldPreset;
  shieldBlocklist: string[];
  blocklistItems: FocusBlocklistItemRecord[];
  deviceMode: FocusDeviceMode;
  strictLockIn: boolean;
  osBlockingEnabled: boolean;

  lastCompletedSession: FocusSessionRecord | null;
  lastCompletedPhase: FocusPhase | null;

  initialize: (force?: boolean) => Promise<void>;
  refreshSessions: () => Promise<void>;
  selectTask: (task: TaskRecord | null) => void;
  launchForTask: (task: TaskRecord) => void;
  setPhase: (phase: FocusPhase) => void;
  startBreak: (minutes?: number) => void;
  setPresetMinutes: (minutes: number) => void;
  setStopwatchMode: () => void;
  start: () => void;
  pause: () => void;
  toggleRunning: () => void;
  syncClock: () => void;
  reset: () => void;
  finishSession: (options?: {
    playChime?: boolean;
    countFullTarget?: boolean;
  }) => Promise<FocusSessionRecord | null>;
  deleteSession: (sessionId: string) => Promise<void>;
  extendSession: (extraMinutes?: number) => void;
  dismissCompletion: () => void;

  startRealtimeSync: (userId: string) => void;
  stopRealtimeSync: (options?: { clearRemoteSession?: boolean }) => void;
  reconcileActiveSessionNow: () => Promise<void>;
  applyRemoteActiveSession: (record: ActiveFocusSessionRecord | null) => void;
  joinMirrorLockIn: () => void;

  setSoundscape: (soundscape: FocusSoundscape) => void;
  setSoundVolume: (volume: number) => void;
  toggleSoundMuted: () => void;
  setStopSoundOnEnd: (enabled: boolean) => void;
  setCompletionSound: (sound: FocusCompletionSound) => void;

  setShieldPreset: (preset: FocusShieldPreset) => void;
  toggleShieldBlockItem: (item: string) => void;
  addShieldBlockItem: (item: string) => void;
  setDeviceMode: (mode: FocusDeviceMode) => void;
  setStrictLockIn: (enabled: boolean) => void;
  setOsBlockingEnabled: (enabled: boolean) => void;

  refreshBlocklist: () => Promise<void>;
  addBlocklistItem: (
    label: string,
    kind?: FocusBlocklistItemKind,
  ) => Promise<void>;
  toggleBlocklistItem: (id: string) => Promise<void>;
  removeBlocklistItem: (id: string) => Promise<void>;
  applyBlocklistPreset: (presetId: FocusBlocklistPresetId) => Promise<void>;
}

let tickerId: number | null = null;
let inflightInit: Promise<void> | null = null;
let isFinishingSession = false;

let realtimeUnsub: (() => void) | null = null;
let realtimeUserId: string | null = null;
let realtimeListenersCleanup: (() => void) | null = null;
let lastLocalPushedKey: string | null = null;
let startedLocallySessionId: string | null = null;
const completedSessionIds = new Set<string>();

function markSessionCompleted(sessionId: string | null): void {
  if (!sessionId) return;
  completedSessionIds.add(sessionId);
  if (completedSessionIds.size > 30) {
    const oldest = completedSessionIds.values().next().value;
    if (oldest) completedSessionIds.delete(oldest);
  }
}

const FOCUS_TIMER_CHECKPOINT_KEY = 'nexus-focus-timer-checkpoint-v1';

interface FocusTimerCheckpoint {
  status: 'running' | 'paused';
  mode: 'countdown' | 'stopwatch';
  phase: 'focus' | 'break';
  targetMinutes: number;
  startedAtMs: number | null;
  accumulatedMs: number;
  linkedTaskId: string | null;
  linkedTaskTitle: string | null;
}

function saveTimerCheckpoint(state: {
  status: string;
  mode: 'countdown' | 'stopwatch';
  phase: 'focus' | 'break';
  targetMinutes: number;
  startedAtMs: number | null;
  accumulatedMs: number;
  linkedTaskId: string | null;
  linkedTaskTitle: string | null;
}): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (state.status !== 'running' && state.status !== 'paused') {
      window.localStorage.removeItem(FOCUS_TIMER_CHECKPOINT_KEY);
      return;
    }
    const payload: FocusTimerCheckpoint = {
      status: state.status,
      mode: state.mode,
      phase: state.phase,
      targetMinutes: state.targetMinutes,
      startedAtMs: state.startedAtMs,
      accumulatedMs: state.accumulatedMs,
      linkedTaskId: state.linkedTaskId,
      linkedTaskTitle: state.linkedTaskTitle,
    };
    window.localStorage.setItem(FOCUS_TIMER_CHECKPOINT_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage unavailability
  }
}

export function loadFocusTimerCheckpoint(): FocusTimerCheckpoint | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(FOCUS_TIMER_CHECKPOINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FocusTimerCheckpoint>;
    if (
      (parsed.status === 'running' || parsed.status === 'paused') &&
      typeof parsed.targetMinutes === 'number' &&
      typeof parsed.accumulatedMs === 'number'
    ) {
      return parsed as FocusTimerCheckpoint;
    }
    return null;
  } catch {
    return null;
  }
}

function stopTicker(): void {
  if (tickerId !== null && typeof window !== 'undefined') {
    window.clearInterval(tickerId);
    tickerId = null;
  }
}

function safeIsLocalWorkspace(): boolean {
  try {
    return isLocalWorkspaceActive();
  } catch {
    return false;
  }
}

function getCurrentAuthUserId(): string | null {
  try {
    return useAuthStore.getState().session?.user.id ?? null;
  } catch {
    return null;
  }
}

function toActiveSessionMode(
  phase: FocusPhase,
  mode: FocusMode,
): ActiveFocusSessionMode {
  if (phase === 'break') return 'break';
  if (mode === 'stopwatch') return 'stopwatch';
  return 'focus';
}

function fromActiveSessionMode(mode: ActiveFocusSessionMode): {
  phase: FocusPhase;
  mode: FocusMode;
} {
  if (mode === 'break') return { phase: 'break', mode: 'countdown' };
  if (mode === 'stopwatch') return { phase: 'focus', mode: 'stopwatch' };
  return { phase: 'focus', mode: 'countdown' };
}

function computeLiveClock(
  state: {
    mode: FocusMode;
    targetMinutes: number;
    durationSeconds: number;
    startedAtMs: number | null;
    endAtMs: number | null;
    accumulatedMs: number;
  },
  nowMs = Date.now(),
): {
  elapsedMs: number;
  remainingMs: number;
  targetMs: number;
  expired: boolean;
} {
  if (state.mode === 'countdown' && state.endAtMs !== null) {
    const targetMs =
      (state.durationSeconds > 0
        ? state.durationSeconds
        : Math.max(1, state.targetMinutes) * 60) * 1000;
    const remainingMs = Math.max(0, state.endAtMs - nowMs);
    return {
      elapsedMs: Math.max(0, targetMs - remainingMs),
      remainingMs,
      targetMs,
      expired: remainingMs <= 0,
    };
  }

  const nextElapsed =
    state.accumulatedMs +
    (state.startedAtMs !== null ? Math.max(0, nowMs - state.startedAtMs) : 0);
  const targetMs = Math.max(1, state.targetMinutes) * 60_000;
  return {
    elapsedMs: nextElapsed,
    remainingMs: Math.max(0, targetMs - nextElapsed),
    targetMs,
    expired: state.mode === 'countdown' && nextElapsed >= targetMs,
  };
}

function buildCompletionNotificationPayload(
  phase: FocusPhase,
  durationMinutes: number,
  taskTitle: string | null,
): { title: string; body: string } {
  if (phase === 'break') {
    return {
      title: 'Break over',
      body: 'Ready to focus again?',
    };
  }
  return {
    title: `Focus session complete (${durationMinutes}m)`,
    body: taskTitle
      ? `"${taskTitle}" — Ready for a break?`
      : 'Ready for a break?',
  };
}

function scheduleCountdownCompletionNotification(params: {
  phase: FocusPhase;
  durationSeconds: number;
  endAtMs: number | null;
  taskTitle: string | null;
}): void {
  if (params.endAtMs === null) {
    cancelScheduledLocalNotification(FOCUS_COMPLETION_NOTIFICATION_ID);
    return;
  }
  const durationMinutes = Math.max(1, Math.round(params.durationSeconds / 60));
  const msg = buildCompletionNotificationPayload(
    params.phase,
    durationMinutes,
    params.taskTitle,
  );
  scheduleLocalNotification({
    id: FOCUS_COMPLETION_NOTIFICATION_ID,
    title: msg.title,
    body: msg.body,
    atMs: params.endAtMs,
    routeOnClick: '/focus',
    category: 'focus',
  });
}

function buildTransitionKey(record: ActiveFocusSessionRecord): string {
  return `${record.id}:${record.status}:${record.updatedAt}`;
}

export const useFocusStore = create<FocusStoreState>((set, get) => {
  const startTicker = () => {
    stopTicker();
    if (typeof window === 'undefined') return;
    tickerId = window.setInterval(() => {
      const state = get();
      if (
        state.status !== 'running' ||
        (state.startedAtMs === null && state.endAtMs === null)
      ) {
        stopTicker();
        return;
      }

      const live = computeLiveClock(state, Date.now());
      if (live.expired) {
        set({ elapsedMs: live.targetMs });
        void state.finishSession({ playChime: true, countFullTarget: true });
        return;
      }

      set({ elapsedMs: live.elapsedMs });
    }, 250);
  };

  const publishTransition = (params: {
    id: string;
    status: ActiveFocusSessionStatus;
    mode: ActiveFocusSessionMode;
    taskId: string | null;
    taskTitle: string | null;
    durationSeconds: number;
    startedAtMs: number;
    endAtMs: number | null;
    pausedRemainingSeconds: number | null;
    strictLockIn: boolean;
    sourceDevice: FocusSourceDevice;
  }) => {
    const authUserId = getCurrentAuthUserId();
    const isLocalWs = safeIsLocalWorkspace();
    const shouldSyncRemote =
      get().deviceMode === 'synced' && Boolean(authUserId) && !isLocalWs;
    const updatedAt = new Date().toISOString();

    const record: ActiveFocusSessionRecord = {
      id: params.id,
      userId: authUserId ?? 'local',
      taskId: params.taskId,
      taskTitle: params.taskTitle,
      mode: params.mode,
      status: params.status,
      durationSeconds: Math.max(0, Math.round(params.durationSeconds)),
      startedAt: new Date(params.startedAtMs).toISOString(),
      endAt: params.endAtMs !== null ? new Date(params.endAtMs).toISOString() : null,
      pausedRemainingSeconds:
        params.pausedRemainingSeconds === null
          ? null
          : Math.max(0, Math.round(params.pausedRemainingSeconds)),
      strictLockIn: params.strictLockIn,
      sourceDevice: params.sourceDevice,
      updatedAt,
    };

    lastLocalPushedKey = buildTransitionKey(record);
    set({ activeSessionUpdatedAt: updatedAt });
    void saveAndPushActiveFocusSession(record, { syncRemote: shouldSyncRemote });
  };

  const activateNativeBlocker = (
    phase: FocusPhase,
    mode: FocusMode,
    endAtMs: number | null,
  ) => {
    const state = get();
    if (phase === 'focus' && state.shieldPreset !== 'off') {
      const enabledLabels = state.blocklistItems
        .filter((item) => item.enabled)
        .map((item) => item.label);
      const labels =
        enabledLabels.length > 0 ? enabledLabels : state.shieldBlocklist;
      void getFocusBlockerService().startBlocking(
        labels,
        mode === 'countdown' ? endAtMs : null,
      );
    }
  };

  const initialAudioPrefs = loadAudioPrefs();
  const initialShieldPrefs = loadShieldPrefs();

  return {
    initialized: false,
    loading: false,
    sessions: [],

    phase: 'focus',
    mode: 'countdown',
    targetMinutes: 25,
    status: 'idle',
    startedAtMs: null,
    accumulatedMs: 0,
    elapsedMs: 0,

    activeSessionId: null,
    durationSeconds: 25 * 60,
    endAtMs: null,
    pausedRemainingSeconds: null,
    sourceDevice: null,
    isRemoteSession: false,
    isMirroringLockIn: false,
    activeSessionUpdatedAt: null,
    realtimeStatus: 'idle',

    linkedTaskId: null,
    linkedTaskTitle: null,

    soundscape: 'off',
    soundVolume: initialAudioPrefs.soundVolume,
    soundMuted: false,
    stopSoundOnEnd: initialAudioPrefs.stopSoundOnEnd,
    completionSound: initialAudioPrefs.completionSound,

    shieldPreset: initialShieldPrefs.shieldPreset,
    shieldBlocklist: initialShieldPrefs.shieldBlocklist,
    blocklistItems: [],
    deviceMode: initialShieldPrefs.deviceMode,
    strictLockIn: initialShieldPrefs.strictLockIn,
    osBlockingEnabled: initialShieldPrefs.osBlockingEnabled,

    lastCompletedSession: null,
    lastCompletedPhase: null,

    initialize: async (force = false) => {
      if (get().initialized && !force) return;
      if (inflightInit) return inflightInit;

      inflightInit = (async () => {
        set({ loading: true });
        try {
          const userId = getCurrentAuthUserId() ?? 'local';
          const [sessions, blocklistItems, cachedActive] = await Promise.all([
            listFocusSessions(),
            listFocusBlocklistItems().catch(() => [] as FocusBlocklistItemRecord[]),
            getCachedActiveFocusSession(userId).catch(() => null),
          ]);
          set({ sessions, blocklistItems, initialized: true, loading: false });

          if (
            cachedActive &&
            get().status === 'idle' &&
            (cachedActive.status === 'running' || cachedActive.status === 'paused')
          ) {
            get().applyRemoteActiveSession(cachedActive);
          }
        } finally {
          set({ loading: false });
          inflightInit = null;
        }
      })();

      return inflightInit;
    },

    refreshSessions: async () => {
      const sessions = await listFocusSessions();
      set({ sessions });
    },

    selectTask: (task) => {
      if (!task) {
        set({ linkedTaskId: null, linkedTaskTitle: null });
        return;
      }

      const { status } = get();
      const hasDuration =
        typeof task.durationMinutes === 'number' && task.durationMinutes > 0;
      const nextMinutes = hasDuration
        ? Math.max(1, Math.round(task.durationMinutes!))
        : null;

      set({
        linkedTaskId: task.id,
        linkedTaskTitle: task.title,
        ...(status === 'idle' && nextMinutes !== null
          ? {
              mode: 'countdown' as const,
              targetMinutes: nextMinutes,
              durationSeconds: nextMinutes * 60,
              accumulatedMs: 0,
              elapsedMs: 0,
              endAtMs: null,
              pausedRemainingSeconds: null,
            }
          : {}),
      });
    },

    launchForTask: (task) => {
      stopTicker();
      const targetMinutes =
        typeof task.durationMinutes === 'number' && task.durationMinutes > 0
          ? Math.max(1, Math.round(task.durationMinutes))
          : 25;

      set({
        phase: 'focus',
        mode: 'countdown',
        targetMinutes,
        durationSeconds: targetMinutes * 60,
        status: 'idle',
        startedAtMs: null,
        endAtMs: null,
        pausedRemainingSeconds: null,
        accumulatedMs: 0,
        elapsedMs: 0,
        linkedTaskId: task.id,
        linkedTaskTitle: task.title,
        lastCompletedSession: null,
        lastCompletedPhase: null,
      });
    },

    setPhase: (phase) => {
      const { status } = get();
      if (status === 'running' || status === 'paused') return;
      stopTicker();
      const nextMinutes = phase === 'break' ? 5 : 25;
      set({
        phase,
        mode: 'countdown',
        targetMinutes: nextMinutes,
        durationSeconds: nextMinutes * 60,
        status: 'idle',
        startedAtMs: null,
        endAtMs: null,
        pausedRemainingSeconds: null,
        accumulatedMs: 0,
        elapsedMs: 0,
        lastCompletedSession: null,
        lastCompletedPhase: null,
      });
    },

    startBreak: (minutes = 5) => {
      stopTicker();
      const mins = Math.max(1, Math.round(minutes));
      const now = Date.now();
      const sessionId = createUuid();
      const durationSeconds = mins * 60;
      const endAtMs = now + durationSeconds * 1000;
      const sourceDevice = detectFocusSourceDevice();
      startedLocallySessionId = sessionId;

      set({
        phase: 'break',
        mode: 'countdown',
        targetMinutes: mins,
        durationSeconds,
        status: 'running',
        startedAtMs: now,
        endAtMs,
        pausedRemainingSeconds: null,
        accumulatedMs: 0,
        elapsedMs: 0,
        activeSessionId: sessionId,
        sourceDevice,
        isRemoteSession: false,
        isMirroringLockIn: false,
        lastCompletedSession: null,
        lastCompletedPhase: null,
      });
      saveTimerCheckpoint(get());
      startTicker();

      scheduleCountdownCompletionNotification({
        phase: 'break',
        durationSeconds,
        endAtMs,
        taskTitle: null,
      });

      publishTransition({
        id: sessionId,
        status: 'running',
        mode: 'break',
        taskId: null,
        taskTitle: null,
        durationSeconds,
        startedAtMs: now,
        endAtMs,
        pausedRemainingSeconds: null,
        strictLockIn: false,
        sourceDevice,
      });

      notify(
        'Break started',
        `Take a ${mins}-minute breather.`,
        '/focus',
        'focus',
      );
    },

    setPresetMinutes: (minutes) => {
      const { status } = get();
      if (status === 'running' || status === 'paused') return;
      const nextMinutes = Math.max(1, Math.round(minutes));
      set({
        mode: 'countdown',
        targetMinutes: nextMinutes,
        durationSeconds: nextMinutes * 60,
        status: 'idle',
        startedAtMs: null,
        endAtMs: null,
        pausedRemainingSeconds: null,
        accumulatedMs: 0,
        elapsedMs: 0,
        lastCompletedSession: null,
        lastCompletedPhase: null,
      });
    },

    setStopwatchMode: () => {
      const { status } = get();
      if (status === 'running' || status === 'paused') return;
      set({
        phase: 'focus',
        mode: 'stopwatch',
        durationSeconds: 0,
        status: 'idle',
        startedAtMs: null,
        endAtMs: null,
        pausedRemainingSeconds: null,
        accumulatedMs: 0,
        elapsedMs: 0,
        lastCompletedSession: null,
        lastCompletedPhase: null,
      });
    },

    start: () => {
      const state = get();
      if (state.status === 'running') return;
      const now = Date.now();
      const isFreshStart =
        state.status === 'idle' || state.status === 'completed';

      let sessionId: string;
      let sourceDevice: FocusSourceDevice;
      let isRemoteSession: boolean;
      let durationSeconds: number;
      let startedAtMs: number;
      let endAtMs: number | null;
      let nextElapsedMs: number;
      let nextAccumulatedMs: number;

      if (isFreshStart) {
        sessionId = createUuid();
        sourceDevice = detectFocusSourceDevice();
        startedLocallySessionId = sessionId;
        isRemoteSession = false;
        durationSeconds =
          state.mode === 'stopwatch' ? 0 : Math.max(1, state.targetMinutes) * 60;
        startedAtMs = now;
        endAtMs =
          state.mode === 'countdown' ? now + durationSeconds * 1000 : null;
        nextElapsedMs = 0;
        nextAccumulatedMs = 0;
      } else {
        // Resume from paused
        sessionId = state.activeSessionId ?? createUuid();
        sourceDevice = state.sourceDevice ?? detectFocusSourceDevice();
        if (!state.activeSessionId) {
          startedLocallySessionId = sessionId;
        }
        isRemoteSession = state.activeSessionId ? state.isRemoteSession : false;

        if (state.mode === 'countdown') {
          durationSeconds =
            state.durationSeconds > 0
              ? state.durationSeconds
              : Math.max(1, state.targetMinutes) * 60;
          const targetMs = durationSeconds * 1000;
          const remainingSec =
            state.pausedRemainingSeconds !== null &&
            state.pausedRemainingSeconds > 0
              ? state.pausedRemainingSeconds
              : Math.max(1, Math.ceil((targetMs - state.accumulatedMs) / 1000));
          const remainingMs = remainingSec * 1000;
          endAtMs = now + remainingMs;
          startedAtMs = endAtMs - targetMs;
          nextElapsedMs = Math.max(0, targetMs - remainingMs);
          nextAccumulatedMs = 0;
        } else {
          const priorElapsed = Math.max(0, state.accumulatedMs);
          durationSeconds = Math.floor(priorElapsed / 1000);
          startedAtMs = now - priorElapsed;
          endAtMs = null;
          nextElapsedMs = priorElapsed;
          nextAccumulatedMs = 0;
        }
      }

      set({
        status: 'running',
        activeSessionId: sessionId,
        durationSeconds,
        startedAtMs,
        endAtMs,
        pausedRemainingSeconds: null,
        accumulatedMs: nextAccumulatedMs,
        elapsedMs: nextElapsedMs,
        sourceDevice,
        isRemoteSession,
        lastCompletedSession: null,
      });
      saveTimerCheckpoint(get());
      startTicker();

      activateNativeBlocker(state.phase, state.mode, endAtMs);

      if (state.mode === 'countdown' && endAtMs !== null) {
        scheduleCountdownCompletionNotification({
          phase: state.phase,
          durationSeconds,
          endAtMs,
          taskTitle: state.linkedTaskTitle,
        });
      }

      publishTransition({
        id: sessionId,
        status: 'running',
        mode: toActiveSessionMode(state.phase, state.mode),
        taskId: state.phase === 'break' ? null : state.linkedTaskId,
        taskTitle: state.phase === 'break' ? null : state.linkedTaskTitle,
        durationSeconds,
        startedAtMs,
        endAtMs,
        pausedRemainingSeconds: null,
        strictLockIn: state.strictLockIn,
        sourceDevice,
      });

      if (isFreshStart) {
        if (state.phase === 'break') {
          notify(
            'Break started',
            `Take a ${state.targetMinutes}-minute breather.`,
            '/focus',
            'focus',
          );
        } else {
          const durationLabel =
            state.mode === 'stopwatch'
              ? 'Stopwatch'
              : formatDurationCompact(state.targetMinutes);
          notify(
            'Focus session started',
            state.linkedTaskTitle
              ? `Locked in on "${state.linkedTaskTitle}" (${durationLabel}).`
              : `Locked in for ${durationLabel}.`,
            '/focus',
            'focus',
          );
        }
      }
    },

    pause: () => {
      const state = get();
      if (state.status !== 'running') return;
      stopTicker();
      cancelScheduledLocalNotification(FOCUS_COMPLETION_NOTIFICATION_ID);

      const now = Date.now();
      const live = computeLiveClock(state, now);
      const sessionId = state.activeSessionId ?? createUuid();
      const sourceDevice = state.sourceDevice ?? detectFocusSourceDevice();

      let nextDurationSeconds = state.durationSeconds;
      let nextPausedRemaining: number | null = null;
      if (state.mode === 'countdown') {
        nextDurationSeconds =
          state.durationSeconds > 0
            ? state.durationSeconds
            : Math.max(1, state.targetMinutes) * 60;
        nextPausedRemaining = Math.max(0, Math.ceil(live.remainingMs / 1000));
      } else {
        nextDurationSeconds = Math.max(0, Math.floor(live.elapsedMs / 1000));
        nextPausedRemaining = null;
      }

      const startedAtMs = state.startedAtMs ?? now - live.elapsedMs;

      set({
        status: 'paused',
        startedAtMs: null,
        endAtMs: null,
        accumulatedMs: live.elapsedMs,
        elapsedMs: live.elapsedMs,
        durationSeconds: nextDurationSeconds,
        pausedRemainingSeconds: nextPausedRemaining,
        activeSessionId: sessionId,
        sourceDevice,
      });
      saveTimerCheckpoint(get());

      publishTransition({
        id: sessionId,
        status: 'paused',
        mode: toActiveSessionMode(state.phase, state.mode),
        taskId: state.phase === 'break' ? null : state.linkedTaskId,
        taskTitle: state.phase === 'break' ? null : state.linkedTaskTitle,
        durationSeconds: nextDurationSeconds,
        startedAtMs,
        endAtMs: null,
        pausedRemainingSeconds: nextPausedRemaining,
        strictLockIn: state.strictLockIn,
        sourceDevice,
      });
    },

    toggleRunning: () => {
      const { status, start, pause } = get();
      if (status === 'running') {
        pause();
      } else {
        start();
      }
    },

    syncClock: () => {
      const state = get();
      if (
        state.status !== 'running' ||
        (state.startedAtMs === null && state.endAtMs === null)
      ) {
        return;
      }
      const live = computeLiveClock(state, Date.now());
      if (live.expired) {
        set({ elapsedMs: live.targetMs });
        void state.finishSession({ playChime: true, countFullTarget: true });
        return;
      }
      set({ elapsedMs: live.elapsedMs });
    },

    reset: () => {
      const state = get();
      stopTicker();
      cancelScheduledLocalNotification(FOCUS_COMPLETION_NOTIFICATION_ID);
      void getFocusBlockerService().stopBlocking();

      if (
        state.activeSessionId &&
        (state.status === 'running' || state.status === 'paused')
      ) {
        const live =
          state.status === 'running'
            ? computeLiveClock(state, Date.now())
            : { elapsedMs: state.accumulatedMs };
        publishTransition({
          id: state.activeSessionId,
          status: 'cancelled',
          mode: toActiveSessionMode(state.phase, state.mode),
          taskId: state.phase === 'break' ? null : state.linkedTaskId,
          taskTitle: state.phase === 'break' ? null : state.linkedTaskTitle,
          durationSeconds: state.durationSeconds,
          startedAtMs: state.startedAtMs ?? Date.now() - live.elapsedMs,
          endAtMs: null,
          pausedRemainingSeconds: null,
          strictLockIn: state.strictLockIn,
          sourceDevice: state.sourceDevice ?? detectFocusSourceDevice(),
        });
      }

      startedLocallySessionId = null;
      set({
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
        lastCompletedSession: null,
        lastCompletedPhase: null,
      });
      saveTimerCheckpoint(get());
    },

    finishSession: async (options) => {
      // AUD-023: Prevent duplicate FocusSessionRecord creation from concurrent triggers.
      if (isFinishingSession) return null;
      const preState = get();
      if (preState.status === 'idle' || preState.status === 'completed') {
        return null;
      }
      const sessionId = preState.activeSessionId ?? createUuid();
      if (completedSessionIds.has(sessionId)) {
        return null;
      }

      isFinishingSession = true;
      try {
        stopTicker();
        cancelScheduledLocalNotification(FOCUS_COMPLETION_NOTIFICATION_ID);
        void getFocusBlockerService().stopBlocking();
        const state = get();
        const now = Date.now();
        const live = computeLiveClock(state, now);
        const finalElapsed = live.elapsedMs;

        markSessionCompleted(sessionId);
        if (startedLocallySessionId === sessionId) {
          startedLocallySessionId = null;
        }

        const shouldStopAudio = state.stopSoundOnEnd && state.soundscape !== 'off';
        if (shouldStopAudio) {
          applyAmbientSound({
            soundscape: 'off',
            volume: state.soundVolume,
            muted: state.soundMuted,
          });
        }

        const completedDurationSec =
          state.mode === 'countdown'
            ? state.durationSeconds > 0
              ? state.durationSeconds
              : Math.max(1, state.targetMinutes) * 60
            : Math.max(0, Math.round(finalElapsed / 1000));

        publishTransition({
          id: sessionId,
          status: 'completed',
          mode: toActiveSessionMode(state.phase, state.mode),
          taskId: state.phase === 'break' ? null : state.linkedTaskId,
          taskTitle: state.phase === 'break' ? null : state.linkedTaskTitle,
          durationSeconds: completedDurationSec,
          startedAtMs: state.startedAtMs ?? now - finalElapsed,
          endAtMs: null,
          pausedRemainingSeconds: null,
          strictLockIn: state.strictLockIn,
          sourceDevice: state.sourceDevice ?? detectFocusSourceDevice(),
        });

        if (state.phase === 'break') {
          set({
            status: 'completed',
            startedAtMs: null,
            endAtMs: null,
            pausedRemainingSeconds: null,
            accumulatedMs: 0,
            elapsedMs: state.targetMinutes * 60_000,
            activeSessionId: null,
            isRemoteSession: false,
            isMirroringLockIn: false,
            sourceDevice: null,
            ...(shouldStopAudio ? { soundscape: 'off' as const } : {}),
            lastCompletedSession: null,
            lastCompletedPhase: 'break',
          });
          saveTimerCheckpoint(get());

          if (options?.playChime) {
            playCompletionChime(state.completionSound);
          }

          notify(
            'Break over',
            'Ready to focus again?',
            '/focus',
            'focus',
            { fallbackToInApp: true },
          );

          return null;
        }

        const durationMinutes = options?.countFullTarget
          ? state.targetMinutes
          : Math.max(1, Math.round(finalElapsed / 60_000));

        // Transition status synchronously before awaiting persistence.
        set({
          status: 'completed',
          startedAtMs: null,
          endAtMs: null,
          pausedRemainingSeconds: null,
          accumulatedMs: 0,
          elapsedMs:
            state.mode === 'countdown' ? state.targetMinutes * 60_000 : finalElapsed,
          activeSessionId: null,
          isRemoteSession: false,
          isMirroringLockIn: false,
          sourceDevice: null,
          ...(shouldStopAudio ? { soundscape: 'off' as const } : {}),
          lastCompletedPhase: 'focus',
        });
        saveTimerCheckpoint(get());

        const authUserId = getCurrentAuthUserId();
        const userId = authUserId ?? 'local';
        const saved = await createFocusSession({
          id: sessionId,
          userId,
          taskId: state.linkedTaskId,
          taskTitle: state.linkedTaskTitle,
          durationMinutes,
        });

        if (
          authUserId &&
          !safeIsLocalWorkspace() &&
          typeof pushFocusSessionToSupabase === 'function'
        ) {
          void Promise.resolve(pushFocusSessionToSupabase(saved, authUserId)).catch(
            () => undefined,
          );
        }

        const sessions = await listFocusSessions();
        set({
          sessions,
          lastCompletedSession: saved,
        });

        if (options?.playChime) {
          playCompletionChime(state.completionSound);
        }

        notify(
          `Focus session complete (${durationMinutes}m)`,
          state.linkedTaskTitle
            ? `"${state.linkedTaskTitle}" — Ready for a break?`
            : 'Ready for a break?',
          '/focus',
          'focus',
          { fallbackToInApp: true },
        );

        return saved;
      } finally {
        isFinishingSession = false;
      }
    },

    deleteSession: async (sessionId) => {
      await deleteFocusSession(sessionId);
      const sessions = await listFocusSessions();
      set({ sessions });
    },

    extendSession: (extraMinutes = 15) => {
      const state = get();
      const extraMins = Math.max(1, Math.round(extraMinutes));
      const extraMs = extraMins * 60_000;
      const now = Date.now();

      if (state.status === 'running' && state.mode === 'countdown') {
        const sessionId = state.activeSessionId ?? createUuid();
        const sourceDevice = state.sourceDevice ?? detectFocusSourceDevice();
        const nextTargetMinutes = state.targetMinutes + extraMins;
        const nextDurationSeconds =
          (state.durationSeconds > 0
            ? state.durationSeconds
            : state.targetMinutes * 60) +
          extraMins * 60;
        const baseEndAtMs =
          state.endAtMs ??
          now + Math.max(0, state.targetMinutes * 60_000 - computeLiveClock(state, now).elapsedMs);
        const nextEndAtMs = baseEndAtMs + extraMs;
        const nextTargetMs = nextDurationSeconds * 1000;
        const nextElapsedMs = Math.max(0, nextTargetMs - Math.max(0, nextEndAtMs - now));
        const startedAtMs = state.startedAtMs ?? nextEndAtMs - nextTargetMs;

        set({
          targetMinutes: nextTargetMinutes,
          durationSeconds: nextDurationSeconds,
          endAtMs: nextEndAtMs,
          elapsedMs: nextElapsedMs,
          activeSessionId: sessionId,
          sourceDevice,
        });
        saveTimerCheckpoint(get());

        scheduleCountdownCompletionNotification({
          phase: state.phase,
          durationSeconds: nextDurationSeconds,
          endAtMs: nextEndAtMs,
          taskTitle: state.linkedTaskTitle,
        });

        publishTransition({
          id: sessionId,
          status: 'running',
          mode: toActiveSessionMode(state.phase, state.mode),
          taskId: state.phase === 'break' ? null : state.linkedTaskId,
          taskTitle: state.phase === 'break' ? null : state.linkedTaskTitle,
          durationSeconds: nextDurationSeconds,
          startedAtMs,
          endAtMs: nextEndAtMs,
          pausedRemainingSeconds: null,
          strictLockIn: state.strictLockIn,
          sourceDevice,
        });
        return;
      }

      if (state.status === 'paused' && state.mode === 'countdown') {
        const sessionId = state.activeSessionId ?? createUuid();
        const sourceDevice = state.sourceDevice ?? detectFocusSourceDevice();
        const prevDurationSec =
          state.durationSeconds > 0
            ? state.durationSeconds
            : state.targetMinutes * 60;
        const nextTargetMinutes = state.targetMinutes + extraMins;
        const nextDurationSeconds = prevDurationSec + extraMins * 60;
        const baseRemainingSec =
          state.pausedRemainingSeconds !== null
            ? state.pausedRemainingSeconds
            : Math.max(0, Math.ceil((prevDurationSec * 1000 - state.accumulatedMs) / 1000));
        const nextPausedRemaining = baseRemainingSec + extraMins * 60;

        set({
          targetMinutes: nextTargetMinutes,
          durationSeconds: nextDurationSeconds,
          pausedRemainingSeconds: nextPausedRemaining,
          activeSessionId: sessionId,
          sourceDevice,
        });
        saveTimerCheckpoint(get());

        publishTransition({
          id: sessionId,
          status: 'paused',
          mode: toActiveSessionMode(state.phase, state.mode),
          taskId: state.phase === 'break' ? null : state.linkedTaskId,
          taskTitle: state.phase === 'break' ? null : state.linkedTaskTitle,
          durationSeconds: nextDurationSeconds,
          startedAtMs: state.startedAtMs ?? now - state.accumulatedMs,
          endAtMs: null,
          pausedRemainingSeconds: nextPausedRemaining,
          strictLockIn: state.strictLockIn,
          sourceDevice,
        });
        return;
      }

      // Completed / idle / stopwatch: start a fresh countdown session of extraMins
      stopTicker();
      const sessionId = createUuid();
      const durationSeconds = extraMins * 60;
      const endAtMs = now + extraMs;
      const sourceDevice = detectFocusSourceDevice();
      startedLocallySessionId = sessionId;

      set({
        mode: 'countdown',
        targetMinutes: extraMins,
        durationSeconds,
        status: 'running',
        startedAtMs: now,
        endAtMs,
        pausedRemainingSeconds: null,
        accumulatedMs: 0,
        elapsedMs: 0,
        activeSessionId: sessionId,
        sourceDevice,
        isRemoteSession: false,
        lastCompletedSession: null,
      });
      saveTimerCheckpoint(get());
      startTicker();

      activateNativeBlocker(state.phase, 'countdown', endAtMs);

      scheduleCountdownCompletionNotification({
        phase: state.phase,
        durationSeconds,
        endAtMs,
        taskTitle: state.linkedTaskTitle,
      });

      publishTransition({
        id: sessionId,
        status: 'running',
        mode: toActiveSessionMode(state.phase, 'countdown'),
        taskId: state.phase === 'break' ? null : state.linkedTaskId,
        taskTitle: state.phase === 'break' ? null : state.linkedTaskTitle,
        durationSeconds,
        startedAtMs: now,
        endAtMs,
        pausedRemainingSeconds: null,
        strictLockIn: state.strictLockIn,
        sourceDevice,
      });
    },

    dismissCompletion: () => {
      stopTicker();
      cancelScheduledLocalNotification(FOCUS_COMPLETION_NOTIFICATION_ID);
      void getFocusBlockerService().stopBlocking();
      set({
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
        lastCompletedSession: null,
        lastCompletedPhase: null,
      });
      saveTimerCheckpoint(get());
    },

    startRealtimeSync: (userId) => {
      if (!userId || userId === 'local' || safeIsLocalWorkspace()) return;
      if (get().deviceMode !== 'synced') return;
      if (realtimeUserId === userId && realtimeUnsub) return;

      get().stopRealtimeSync();
      realtimeUserId = userId;

      const runReconcile = () => {
        if (safeIsLocalWorkspace() || get().deviceMode !== 'synced') return;
        void reconcileActiveFocusSession(userId)
          .then((res) => {
            if (res.source === 'remote' && res.record) {
              get().applyRemoteActiveSession(res.record);
            } else if (
              res.source === 'local' &&
              res.record &&
              get().status === 'idle' &&
              (res.record.status === 'running' || res.record.status === 'paused')
            ) {
              get().applyRemoteActiveSession(res.record);
            }
          })
          .catch(() => undefined);
      };

      realtimeUnsub = subscribeActiveFocusSession(userId, {
        onRemoteChange: (record) => {
          get().applyRemoteActiveSession(record);
        },
        onSubscribed: () => {
          runReconcile();
        },
        onStatusChange: (status) => {
          set({ realtimeStatus: status });
        },
      });

      if (typeof window !== 'undefined') {
        const handleReconnect = () => runReconcile();
        const handleVisibility = () => {
          if (
            typeof document !== 'undefined' &&
            document.visibilityState === 'visible'
          ) {
            get().syncClock();
            runReconcile();
          }
        };
        window.addEventListener('online', handleReconnect);
        if (typeof document !== 'undefined') {
          document.addEventListener('visibilitychange', handleVisibility);
        }
        realtimeListenersCleanup = () => {
          window.removeEventListener('online', handleReconnect);
          if (typeof document !== 'undefined') {
            document.removeEventListener('visibilitychange', handleVisibility);
          }
        };
      }

      runReconcile();
    },

    stopRealtimeSync: (options) => {
      if (realtimeUnsub) {
        realtimeUnsub();
        realtimeUnsub = null;
      }
      if (realtimeListenersCleanup) {
        realtimeListenersCleanup();
        realtimeListenersCleanup = null;
      }
      realtimeUserId = null;

      if (options?.clearRemoteSession) {
        const state = get();
        if (state.isRemoteSession || state.status === 'running' || state.status === 'paused') {
          stopTicker();
          cancelScheduledLocalNotification(FOCUS_COMPLETION_NOTIFICATION_ID);
          void getFocusBlockerService().stopBlocking();
          set({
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
          });
          saveTimerCheckpoint(get());
          return;
        }
      }
      set({ realtimeStatus: 'idle' });
    },

    reconcileActiveSessionNow: async () => {
      const userId = getCurrentAuthUserId();
      if (!userId || safeIsLocalWorkspace() || get().deviceMode !== 'synced') {
        return;
      }
      try {
        const res = await reconcileActiveFocusSession(userId);
        if (res.source === 'remote' && res.record) {
          get().applyRemoteActiveSession(res.record);
        } else if (
          res.source === 'local' &&
          res.record &&
          get().status === 'idle' &&
          (res.record.status === 'running' || res.record.status === 'paused')
        ) {
          get().applyRemoteActiveSession(res.record);
        }
      } catch {
        // Ignore offline/missing-table errors
      }
    },

    applyRemoteActiveSession: (record) => {
      const state = get();
      if (record) {
        const key = buildTransitionKey(record);
        if (lastLocalPushedKey === key) {
          return;
        }
        const incomingMs = Date.parse(record.updatedAt);
        const currentMs = state.activeSessionUpdatedAt
          ? Date.parse(state.activeSessionUpdatedAt)
          : 0;
        const isDifferentNewActive =
          state.status === 'idle' &&
          (record.status === 'running' || record.status === 'paused') &&
          state.activeSessionId !== record.id;
        if (
          !isDifferentNewActive &&
          Number.isFinite(incomingMs) &&
          Number.isFinite(currentMs) &&
          currentMs > 0 &&
          incomingMs <= currentMs
        ) {
          return;
        }
      }

      if (record === null || record.status === 'cancelled') {
        const matchesActive =
          record === null
            ? state.isRemoteSession
            : state.activeSessionId === record.id || state.isRemoteSession;
        if (
          matchesActive &&
          (state.status === 'running' || state.status === 'paused')
        ) {
          stopTicker();
          cancelScheduledLocalNotification(FOCUS_COMPLETION_NOTIFICATION_ID);
          void getFocusBlockerService().stopBlocking();
          const shouldStopAudio =
            state.stopSoundOnEnd && state.soundscape !== 'off';
          if (shouldStopAudio) {
            applyAmbientSound({
              soundscape: 'off',
              volume: state.soundVolume,
              muted: state.soundMuted,
            });
          }
          set({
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
            activeSessionUpdatedAt: record?.updatedAt ?? state.activeSessionUpdatedAt,
            ...(shouldStopAudio ? { soundscape: 'off' as const } : {}),
          });
          saveTimerCheckpoint(get());
        } else if (record?.updatedAt) {
          set({ activeSessionUpdatedAt: record.updatedAt });
        }
        return;
      }

      if (record.status === 'completed') {
        cancelScheduledLocalNotification(FOCUS_COMPLETION_NOTIFICATION_ID);
        const matchesActive =
          state.activeSessionId === record.id &&
          (state.status === 'running' || state.status === 'paused');

        if (matchesActive) {
          const alreadyCompleted = completedSessionIds.has(record.id);
          markSessionCompleted(record.id);
          if (startedLocallySessionId === record.id) {
            startedLocallySessionId = null;
          }
          stopTicker();
          void getFocusBlockerService().stopBlocking();
          const shouldStopAudio =
            state.stopSoundOnEnd && state.soundscape !== 'off';
          if (shouldStopAudio) {
            applyAmbientSound({
              soundscape: 'off',
              volume: state.soundVolume,
              muted: state.soundMuted,
            });
          }

          set({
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
            activeSessionUpdatedAt: record.updatedAt,
            ...(shouldStopAudio ? { soundscape: 'off' as const } : {}),
          });
          saveTimerCheckpoint(get());

          const authUserId = getCurrentAuthUserId();
          if (
            authUserId &&
            !safeIsLocalWorkspace() &&
            typeof syncFocusSessionsWithSupabase === 'function'
          ) {
            void Promise.resolve(syncFocusSessionsWithSupabase(authUserId))
              .then((applied) => (applied ? get().refreshSessions() : undefined))
              .catch(() => undefined);
          }

          if (!alreadyCompleted) {
            emitInAppNotification({
              title:
                record.mode === 'break'
                  ? 'Break ended on another device'
                  : 'Focus session completed',
              body: `Finished on ${formatFocusSourceDeviceLabel(record.sourceDevice)}.`,
              route: '/focus',
              category: 'focus',
            });
          }
        } else {
          set({ activeSessionUpdatedAt: record.updatedAt });
        }
        return;
      }

      const mapped = fromActiveSessionMode(record.mode);
      const isRemote = startedLocallySessionId !== record.id;
      const keepMirroring =
        state.activeSessionId === record.id && state.isMirroringLockIn;

      if (record.status === 'running') {
        const now = Date.now();
        const startedAtMs = Date.parse(record.startedAt) || now;
        const endAtMs =
          mapped.mode === 'countdown' && record.endAt
            ? Date.parse(record.endAt)
            : null;

        if (mapped.mode === 'countdown' && endAtMs !== null && endAtMs <= now) {
          cancelScheduledLocalNotification(FOCUS_COMPLETION_NOTIFICATION_ID);
          stopTicker();
          markSessionCompleted(record.id);
          if (
            state.activeSessionId === record.id &&
            (state.status === 'running' || state.status === 'paused')
          ) {
            void getFocusBlockerService().stopBlocking();
            set({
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
              activeSessionUpdatedAt: record.updatedAt,
            });
            saveTimerCheckpoint(get());
          } else {
            set({ activeSessionUpdatedAt: record.updatedAt });
          }
          const authUserId = getCurrentAuthUserId();
          if (
            authUserId &&
            !safeIsLocalWorkspace() &&
            typeof syncFocusSessionsWithSupabase === 'function'
          ) {
            void Promise.resolve(syncFocusSessionsWithSupabase(authUserId))
              .then((applied) => (applied ? get().refreshSessions() : undefined))
              .catch(() => undefined);
          }
          return;
        }

        const durationSeconds =
          mapped.mode === 'stopwatch'
            ? Math.max(0, record.durationSeconds)
            : Math.max(1, record.durationSeconds);
        const targetMinutes =
          mapped.mode === 'stopwatch'
            ? state.targetMinutes
            : Math.max(1, Math.round(durationSeconds / 60));

        const elapsedMs =
          mapped.mode === 'countdown' && endAtMs !== null
            ? Math.max(0, durationSeconds * 1000 - Math.max(0, endAtMs - now))
            : Math.max(0, now - startedAtMs);

        set({
          phase: mapped.phase,
          mode: mapped.mode,
          targetMinutes,
          durationSeconds,
          status: 'running',
          startedAtMs,
          endAtMs,
          pausedRemainingSeconds: null,
          accumulatedMs: 0,
          elapsedMs,
          activeSessionId: record.id,
          linkedTaskId: record.taskId,
          linkedTaskTitle: record.taskTitle,
          strictLockIn: record.strictLockIn,
          sourceDevice: record.sourceDevice,
          isRemoteSession: isRemote,
          isMirroringLockIn: keepMirroring,
          activeSessionUpdatedAt: record.updatedAt,
          lastCompletedSession: null,
        });
        saveTimerCheckpoint(get());
        startTicker();

        if (mapped.mode === 'countdown' && endAtMs !== null) {
          scheduleCountdownCompletionNotification({
            phase: mapped.phase,
            durationSeconds,
            endAtMs,
            taskTitle: record.taskTitle,
          });
        }
        return;
      }

      // record.status === 'paused'
      stopTicker();
      cancelScheduledLocalNotification(FOCUS_COMPLETION_NOTIFICATION_ID);

      const durationSeconds = Math.max(0, record.durationSeconds);
      const targetMinutes =
        mapped.mode === 'stopwatch'
          ? state.targetMinutes
          : Math.max(1, Math.round(Math.max(60, durationSeconds) / 60));
      const elapsedMs =
        mapped.mode === 'countdown'
          ? Math.max(
              0,
              durationSeconds * 1000 -
                Math.max(
                  0,
                  (record.pausedRemainingSeconds ?? durationSeconds) * 1000,
                ),
            )
          : Math.max(0, durationSeconds * 1000);

      set({
        phase: mapped.phase,
        mode: mapped.mode,
        targetMinutes,
        durationSeconds,
        status: 'paused',
        startedAtMs: null,
        endAtMs: null,
        accumulatedMs: elapsedMs,
        elapsedMs,
        pausedRemainingSeconds: record.pausedRemainingSeconds,
        activeSessionId: record.id,
        linkedTaskId: record.taskId,
        linkedTaskTitle: record.taskTitle,
        strictLockIn: record.strictLockIn,
        sourceDevice: record.sourceDevice,
        isRemoteSession: isRemote,
        isMirroringLockIn: keepMirroring,
        activeSessionUpdatedAt: record.updatedAt,
        lastCompletedSession: null,
      });
      saveTimerCheckpoint(get());
    },

    joinMirrorLockIn: () => {
      const state = get();
      if (state.status !== 'running' && state.status !== 'paused') return;
      set({ isMirroringLockIn: true });
      if (state.status === 'running') {
        activateNativeBlocker(state.phase, state.mode, state.endAtMs);
        get().syncClock();
      }
    },

    setSoundscape: (soundscape) => {
      const { soundVolume, soundMuted } = get();
      const nextMuted = soundscape === 'off' ? false : soundMuted;
      applyAmbientSound({
        soundscape,
        volume: soundVolume,
        muted: nextMuted,
      });
      set({ soundscape, soundMuted: nextMuted });
    },

    setSoundVolume: (volume) => {
      const clamped = Number.isFinite(volume)
        ? Math.max(0, Math.min(1, volume))
        : 0.65;
      const { soundscape, soundMuted, stopSoundOnEnd, completionSound } = get();
      persistAudioPrefs({ soundVolume: clamped, stopSoundOnEnd, completionSound });
      applyAmbientSound({
        soundscape,
        volume: clamped,
        muted: soundMuted,
      });
      set({ soundVolume: clamped });
    },

    toggleSoundMuted: () => {
      const { soundscape, soundVolume, soundMuted } = get();
      const nextMuted = !soundMuted;
      applyAmbientSound({
        soundscape,
        volume: soundVolume,
        muted: nextMuted,
      });
      set({ soundMuted: nextMuted });
    },

    setStopSoundOnEnd: (enabled) => {
      const { soundVolume, completionSound } = get();
      persistAudioPrefs({ soundVolume, stopSoundOnEnd: enabled, completionSound });
      set({ stopSoundOnEnd: enabled });
    },

    setCompletionSound: (completionSound) => {
      const { soundVolume, stopSoundOnEnd } = get();
      persistAudioPrefs({ soundVolume, stopSoundOnEnd, completionSound });
      set({ completionSound });
    },

    setShieldPreset: (preset) => {
      const { shieldBlocklist, deviceMode, strictLockIn, osBlockingEnabled } = get();
      const nextStrict = preset === 'strict' ? true : preset === 'off' ? false : strictLockIn;
      persistShieldPrefs({
        shieldPreset: preset,
        shieldBlocklist,
        deviceMode,
        strictLockIn: nextStrict,
        osBlockingEnabled,
      });
      set({
        shieldPreset: preset,
        strictLockIn: nextStrict,
        ...(preset === 'off' ? { isMirroringLockIn: false } : {}),
      });
    },

    toggleShieldBlockItem: (item) => {
      const clean = item.trim();
      if (!clean) return;
      const { shieldPreset, shieldBlocklist, deviceMode, strictLockIn, osBlockingEnabled } = get();
      const exists = shieldBlocklist.some(
        (entry) => entry.toLowerCase() === clean.toLowerCase(),
      );
      const nextList = exists
        ? shieldBlocklist.filter(
            (entry) => entry.toLowerCase() !== clean.toLowerCase(),
          )
        : [...shieldBlocklist, clean];
      persistShieldPrefs({
        shieldPreset,
        shieldBlocklist: nextList,
        deviceMode,
        strictLockIn,
        osBlockingEnabled,
      });
      set({ shieldBlocklist: nextList });
    },

    addShieldBlockItem: (item) => {
      const clean = item.trim();
      if (!clean) return;
      const { shieldPreset, shieldBlocklist, deviceMode, strictLockIn, osBlockingEnabled } = get();
      const exists = shieldBlocklist.some(
        (entry) => entry.toLowerCase() === clean.toLowerCase(),
      );
      if (exists) return;
      const nextList = [...shieldBlocklist, clean];
      persistShieldPrefs({
        shieldPreset,
        shieldBlocklist: nextList,
        deviceMode,
        strictLockIn,
        osBlockingEnabled,
      });
      set({ shieldBlocklist: nextList });
    },

    setDeviceMode: (mode) => {
      const { shieldPreset, shieldBlocklist, strictLockIn, osBlockingEnabled } = get();
      persistShieldPrefs({
        shieldPreset,
        shieldBlocklist,
        deviceMode: mode,
        strictLockIn,
        osBlockingEnabled,
      });
      set({ deviceMode: mode });

      const userId = getCurrentAuthUserId();
      if (mode === 'synced' && userId && !safeIsLocalWorkspace()) {
        get().startRealtimeSync(userId);
      } else {
        get().stopRealtimeSync();
      }
    },

    setStrictLockIn: (enabled) => {
      const { shieldPreset, shieldBlocklist, deviceMode, osBlockingEnabled } = get();
      persistShieldPrefs({
        shieldPreset,
        shieldBlocklist,
        deviceMode,
        strictLockIn: enabled,
        osBlockingEnabled,
      });
      set({ strictLockIn: enabled });
    },

    setOsBlockingEnabled: (enabled) => {
      const { shieldPreset, shieldBlocklist, deviceMode, strictLockIn } = get();
      persistShieldPrefs({
        shieldPreset,
        shieldBlocklist,
        deviceMode,
        strictLockIn,
        osBlockingEnabled: enabled,
      });
      set({ osBlockingEnabled: enabled });
    },

    refreshBlocklist: async () => {
      const blocklistItems = await listFocusBlocklistItems().catch(
        () => [] as FocusBlocklistItemRecord[],
      );
      set({ blocklistItems });
    },

    addBlocklistItem: async (label, kind) => {
      const userId = getCurrentAuthUserId() ?? 'local';
      await repoAddFocusBlocklistItem({ userId, label, kind });
      await get().refreshBlocklist();
    },

    toggleBlocklistItem: async (id) => {
      await repoToggleFocusBlocklistItem(id);
      await get().refreshBlocklist();
    },

    removeBlocklistItem: async (id) => {
      await repoDeleteFocusBlocklistItem(id);
      await get().refreshBlocklist();
    },

    applyBlocklistPreset: async (presetId) => {
      const userId = getCurrentAuthUserId() ?? 'local';
      const items = await repoApplyFocusBlocklistPreset(presetId, userId);
      set({ blocklistItems: items });
    },
  };
});

/**
 * Selector returning true when a Focus Lock-In session is actively running or
 * paused with a shield enabled, strict lock-in active, or mirrored from another
 * device — used by Desktop/Mobile shells to hide chrome.
 */
export function isFocusLockInActive(state: {
  status: FocusTimerStatus;
  phase: FocusPhase;
  shieldPreset: FocusShieldPreset;
  strictLockIn?: boolean;
  isMirroringLockIn?: boolean;
}): boolean {
  return (
    (state.status === 'running' || state.status === 'paused') &&
    state.phase === 'focus' &&
    (state.shieldPreset !== 'off' ||
      Boolean(state.strictLockIn) ||
      Boolean(state.isMirroringLockIn))
  );
}
