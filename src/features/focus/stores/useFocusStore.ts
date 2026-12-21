import { create } from 'zustand';
import {
  createFocusSession,
  deleteFocusSession,
  listFocusSessions,
  type FocusSessionRecord,
  type TaskRecord,
} from '@/services';
import { useAuthStore } from '@/stores/useAuthStore';
import { notify } from '@/utils/notifications';
import {
  applyAmbientSound,
  playCompletionChime,
  type FocusSoundscape,
} from '../utils/focusAudio';
import type { FocusMode, FocusPhase } from '../utils/focusUtils';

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

  phase: FocusPhase;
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
  setSoundscape: (soundscape: FocusSoundscape) => void;
  setSoundVolume: (volume: number) => void;
  toggleSoundMuted: () => void;
  setStopSoundOnEnd: (enabled: boolean) => void;
}

let tickerId: number | null = null;
let inflightInit: Promise<void> | null = null;
let isFinishingSession = false;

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

    phase: 'focus',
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
    lastCompletedPhase: null,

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
        phase: 'focus',
        mode: 'countdown',
        targetMinutes,
        status: 'idle',
        startedAtMs: null,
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
      set({
        phase,
        mode: 'countdown',
        targetMinutes: phase === 'break' ? 5 : 25,
        status: 'idle',
        startedAtMs: null,
        accumulatedMs: 0,
        elapsedMs: 0,
        lastCompletedSession: null,
        lastCompletedPhase: null,
      });
    },

    startBreak: (minutes = 5) => {
      stopTicker();
      set({
        phase: 'break',
        mode: 'countdown',
        targetMinutes: Math.max(1, Math.round(minutes)),
        status: 'running',
        startedAtMs: Date.now(),
        accumulatedMs: 0,
        elapsedMs: 0,
        lastCompletedSession: null,
        lastCompletedPhase: null,
      });
      startTicker();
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
        lastCompletedPhase: null,
      });
    },

    setStopwatchMode: () => {
      const { status } = get();
      if (status === 'running' || status === 'paused') return;
      set({
        phase: 'focus',
        mode: 'stopwatch',
        status: 'idle',
        startedAtMs: null,
        accumulatedMs: 0,
        elapsedMs: 0,
        lastCompletedSession: null,
        lastCompletedPhase: null,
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

    syncClock: () => {
      const state = get();
      if (state.status !== 'running' || state.startedAtMs === null) return;
      const nextElapsed = state.accumulatedMs + (Date.now() - state.startedAtMs);
      const targetMs = state.targetMinutes * 60_000;
      if (state.mode === 'countdown' && nextElapsed >= targetMs) {
        set({ elapsedMs: targetMs });
        void state.finishSession({ playChime: true, countFullTarget: true });
        return;
      }
      set({ elapsedMs: nextElapsed });
    },

    reset: () => {
      stopTicker();
      set({
        status: 'idle',
        startedAtMs: null,
        accumulatedMs: 0,
        elapsedMs: 0,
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
      isFinishingSession = true;
      try {
        stopTicker();
        const state = get();
        const finalElapsed =
          state.accumulatedMs +
          (state.startedAtMs !== null ? Date.now() - state.startedAtMs : 0);

        const shouldStopAudio = state.stopSoundOnEnd && state.soundscape !== 'off';
        if (shouldStopAudio) {
          applyAmbientSound({
            soundscape: 'off',
            volume: state.soundVolume,
            muted: state.soundMuted,
          });
        }

        if (state.phase === 'break') {
          set({
            status: 'completed',
            startedAtMs: null,
            accumulatedMs: 0,
            elapsedMs: state.targetMinutes * 60_000,
            ...(shouldStopAudio ? { soundscape: 'off' as const } : {}),
            lastCompletedSession: null,
            lastCompletedPhase: 'break',
          });
          saveTimerCheckpoint(get());

          if (options?.playChime) {
            playCompletionChime();
          }

          notify(
            'Break Complete · Nexus',
            'Ready to start your next focus session?',
            '/focus',
            'focus',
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
          accumulatedMs: 0,
          elapsedMs:
            state.mode === 'countdown' ? state.targetMinutes * 60_000 : finalElapsed,
          ...(shouldStopAudio ? { soundscape: 'off' as const } : {}),
          lastCompletedPhase: 'focus',
        });
        saveTimerCheckpoint(get());

        const userId = useAuthStore.getState().session?.user.id ?? 'local';
        const saved = await createFocusSession({
          userId,
          taskId: state.linkedTaskId,
          taskTitle: state.linkedTaskTitle,
          durationMinutes,
        });

        const sessions = await listFocusSessions();
        set({
          sessions,
          lastCompletedSession: saved,
        });

        if (options?.playChime) {
          playCompletionChime();
        }

        notify(
          'Focus Session Complete · Nexus',
          state.linkedTaskTitle
            ? `Completed ${durationMinutes}m on "${state.linkedTaskTitle}".`
            : `Completed a ${durationMinutes}-minute focus session.`,
          '/focus',
          'focus',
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
        lastCompletedPhase: null,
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
