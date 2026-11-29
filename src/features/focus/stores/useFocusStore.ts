import { create } from 'zustand';
import {
  createFocusSession,
  listFocusSessions,
  type FocusSessionRecord,
  type TaskRecord,
} from '@/services';
import { useAuthStore } from '@/stores/useAuthStore';
import {
  applyAmbientSound,
  playCompletionChime,
  type FocusSoundscape,
} from '../utils/focusAudio';
import type { FocusMode } from '../utils/focusUtils';

const FOCUS_AUDIO_PREFS_KEY = 'nexus:focus-audio-prefs';

interface PersistedFocusAudioPrefs {
  soundVolume: number;
  stopSoundOnEnd: boolean;
}

function loadAudioPrefs(): PersistedFocusAudioPrefs {
  const defaults: PersistedFocusAudioPrefs = {
    soundVolume: 0.65,
    stopSoundOnEnd: true,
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
    return { soundVolume, stopSoundOnEnd };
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

  mode: FocusMode;
  targetMinutes: number;
  status: FocusTimerStatus;
  startedAtMs: number | null;
  accumulatedMs: number;
  elapsedMs: number;

  linkedTaskId: string | null;
  linkedTaskTitle: string | null;

  soundscape: FocusSoundscape;
  soundVolume: number;
  soundMuted: boolean;
  stopSoundOnEnd: boolean;

  lastCompletedSession: FocusSessionRecord | null;

  initialize: (force?: boolean) => Promise<void>;
  refreshSessions: () => Promise<void>;
  selectTask: (task: TaskRecord | null) => void;
  launchForTask: (task: TaskRecord) => void;
  setPresetMinutes: (minutes: number) => void;
  setStopwatchMode: () => void;
  start: () => void;
  pause: () => void;
  toggleRunning: () => void;
  reset: () => void;
  finishSession: (options?: {
    playChime?: boolean;
    countFullTarget?: boolean;
  }) => Promise<FocusSessionRecord>;
  extendSession: (extraMinutes?: number) => void;
  dismissCompletion: () => void;
  setSoundscape: (soundscape: FocusSoundscape) => void;
  setSoundVolume: (volume: number) => void;
  toggleSoundMuted: () => void;
  setStopSoundOnEnd: (enabled: boolean) => void;
}

let tickerId: number | null = null;
let inflightInit: Promise<void> | null = null;

function stopTicker(): void {
  if (tickerId !== null && typeof window !== 'undefined') {
    window.clearInterval(tickerId);
    tickerId = null;
  }
}

export const useFocusStore = create<FocusStoreState>((set, get) => {
  const startTicker = () => {
    stopTicker();
    if (typeof window === 'undefined') return;
    tickerId = window.setInterval(() => {
      const state = get();
      if (state.status !== 'running' || state.startedAtMs === null) {
        stopTicker();
        return;
      }

      const nextElapsed = state.accumulatedMs + (Date.now() - state.startedAtMs);
      const targetMs = state.targetMinutes * 60_000;

      if (state.mode === 'countdown' && nextElapsed >= targetMs) {
        set({ elapsedMs: targetMs });
        void state.finishSession({ playChime: true, countFullTarget: true });
        return;
      }

      set({ elapsedMs: nextElapsed });
    }, 250);
  };

  const initialAudioPrefs = loadAudioPrefs();

  return {
    initialized: false,
    loading: false,
    sessions: [],

    mode: 'countdown',
    targetMinutes: 25,
    status: 'idle',
    startedAtMs: null,
    accumulatedMs: 0,
    elapsedMs: 0,

    linkedTaskId: null,
    linkedTaskTitle: null,

    soundscape: 'off',
    soundVolume: initialAudioPrefs.soundVolume,
    soundMuted: false,
    stopSoundOnEnd: initialAudioPrefs.stopSoundOnEnd,

    lastCompletedSession: null,

    initialize: async (force = false) => {
      if (get().initialized && !force) return;
      if (inflightInit) return inflightInit;

      inflightInit = (async () => {
        set({ loading: true });
        try {
          const sessions = await listFocusSessions();
          set({ sessions, initialized: true, loading: false });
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

      set({
        linkedTaskId: task.id,
        linkedTaskTitle: task.title,
        ...(status === 'idle' && hasDuration
          ? {
              mode: 'countdown' as const,
              targetMinutes: Math.max(1, Math.round(task.durationMinutes!)),
              accumulatedMs: 0,
              elapsedMs: 0,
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
        mode: 'countdown',
        targetMinutes,
        status: 'idle',
        startedAtMs: null,
        accumulatedMs: 0,
        elapsedMs: 0,
        linkedTaskId: task.id,
        linkedTaskTitle: task.title,
        lastCompletedSession: null,
      });
    },

    setPresetMinutes: (minutes) => {
      const { status } = get();
      if (status === 'running' || status === 'paused') return;
      set({
        mode: 'countdown',
        targetMinutes: Math.max(1, Math.round(minutes)),
        status: 'idle',
        startedAtMs: null,
        accumulatedMs: 0,
        elapsedMs: 0,
        lastCompletedSession: null,
      });
    },

    setStopwatchMode: () => {
      const { status } = get();
      if (status === 'running' || status === 'paused') return;
      set({
        mode: 'stopwatch',
        status: 'idle',
        startedAtMs: null,
        accumulatedMs: 0,
        elapsedMs: 0,
        lastCompletedSession: null,
      });
    },

    start: () => {
      const state = get();
      if (state.status === 'running') return;
      const baseAccumulated =
        state.status === 'completed' ? 0 : state.accumulatedMs;

      set({
        status: 'running',
        startedAtMs: Date.now(),
        accumulatedMs: baseAccumulated,
        elapsedMs: baseAccumulated,
        lastCompletedSession: null,
      });
      startTicker();
    },

    pause: () => {
      const state = get();
      if (state.status !== 'running') return;
      stopTicker();
      const nextElapsed =
        state.accumulatedMs +
        (state.startedAtMs !== null ? Date.now() - state.startedAtMs : 0);

      set({
        status: 'paused',
        startedAtMs: null,
        accumulatedMs: nextElapsed,
        elapsedMs: nextElapsed,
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

    reset: () => {
      stopTicker();
      set({
        status: 'idle',
        startedAtMs: null,
        accumulatedMs: 0,
        elapsedMs: 0,
        lastCompletedSession: null,
      });
    },

    finishSession: async (options) => {
      stopTicker();
      const state = get();
      const finalElapsed =
        state.accumulatedMs +
        (state.startedAtMs !== null ? Date.now() - state.startedAtMs : 0);

      const durationMinutes = options?.countFullTarget
        ? state.targetMinutes
        : Math.max(1, Math.round(finalElapsed / 60_000));

      const userId = useAuthStore.getState().session?.user.id ?? 'local';
      const saved = await createFocusSession({
        userId,
        taskId: state.linkedTaskId,
        taskTitle: state.linkedTaskTitle,
        durationMinutes,
      });

      const shouldStopAudio = state.stopSoundOnEnd && state.soundscape !== 'off';
      if (shouldStopAudio) {
        applyAmbientSound({
          soundscape: 'off',
          volume: state.soundVolume,
          muted: state.soundMuted,
        });
      }

      const sessions = await listFocusSessions();
      set({
        sessions,
        status: 'completed',
        startedAtMs: null,
        accumulatedMs: 0,
        elapsedMs:
          state.mode === 'countdown' ? state.targetMinutes * 60_000 : finalElapsed,
        ...(shouldStopAudio ? { soundscape: 'off' as const } : {}),
        lastCompletedSession: saved,
      });

      if (options?.playChime) {
        playCompletionChime();
      }

      return saved;
    },

    extendSession: (extraMinutes = 15) => {
      stopTicker();
      set({
        mode: 'countdown',
        targetMinutes: extraMinutes,
        status: 'running',
        startedAtMs: Date.now(),
        accumulatedMs: 0,
        elapsedMs: 0,
        lastCompletedSession: null,
      });
      startTicker();
    },

    dismissCompletion: () => {
      stopTicker();
      set({
        status: 'idle',
        startedAtMs: null,
        accumulatedMs: 0,
        elapsedMs: 0,
        lastCompletedSession: null,
      });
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
      const { soundscape, soundMuted, stopSoundOnEnd } = get();
      persistAudioPrefs({ soundVolume: clamped, stopSoundOnEnd });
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
      const { soundVolume } = get();
      persistAudioPrefs({ soundVolume, stopSoundOnEnd: enabled });
      set({ stopSoundOnEnd: enabled });
    },
  };
});
