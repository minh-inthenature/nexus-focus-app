import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AudioLines,
  BarChart2,
  Bell,
  BellOff,
  CalendarClock,
  Check,
  ChevronRight,
  CloudRain,
  Coffee,
  EyeOff,
  Laptop,
  Lock,
  LogOut,
  Maximize2,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Shield,
  Smartphone,
  Trees,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { getTodayDateKey } from '@/features/calendar/utils/calendarDateUtils';
import { useTasksStore } from '@/features/tasks/stores/useTasksStore';
import { getTodayDateString } from '@/features/tasks/utils/taskFilters';
import { useFocusAudio } from '@/hooks/useFocusAudio';
import { getPlatform } from '@/platform';
import {
  formatFocusSourceDeviceLabel,
  getFocusBlockerService,
  type FocusBlockerPermissionStatus,
} from '@/services';
import { useAuthStore } from '@/stores/useAuthStore';
import { useSyncStore } from '@/stores/useSyncStore';
import { cn } from '@/utils/cn';
import {
  getNotificationPermission,
  getNotificationPermissionAsync,
  isNotificationSupported,
  isNotificationsEnabled,
  NOTIFICATIONS_PREF_EVENT,
  notify,
  requestNotificationPermission,
  setNotificationsEnabled,
  subscribeInAppNotifications,
  type InAppNotificationToast,
} from '@/utils/notifications';
import { FocusActiveStatusBanner } from './components/FocusActiveStatusBanner';
import { FocusShieldModal } from './components/FocusShieldModal';
import { FocusStatsDrawer } from './components/FocusStatsDrawer';
import { FocusTaskSelector } from './components/FocusTaskSelector';
import { StrictExitGateModal } from './components/StrictExitGateModal';
import {
  FOCUS_SHIELD_PRESET_META,
  isFocusLockInActive,
  useFocusStore,
} from './stores/useFocusStore';
import {
  playCompletionChime,
  type FocusCompletionSound,
  type FocusSoundscape,
} from './utils/focusAudio';
import {
  computeMinutesUntilTime,
  computeRingProgress,
  formatDefaultEndTimeInput,
  formatDurationCompact,
  formatEstimatedEndTime,
  formatFocusClock,
  formatFocusedToday,
  FREEDOM_BREAK_PRESETS,
  FREEDOM_DURATION_PRESETS,
  getTodaySessionStats,
  sortFocusTasks,
} from './utils/focusUtils';

const STATS_OPEN_STORAGE_KEY = 'nexus:focus-insights-open';
const FOCUS_NOTIF_PROMPT_DISMISSED_KEY = 'nexus:focus-notif-prompt-dismissed';

type ScheduleTab = 'now' | 'later' | 'recurring';
type DurationInputMode = 'length' | 'end_time';

function loadStatsOpen(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(STATS_OPEN_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function saveStatsOpen(open: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STATS_OPEN_STORAGE_KEY, String(open));
  } catch {
    // ignore storage errors
  }
}

function loadFocusNotifPromptDismissed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(FOCUS_NOTIF_PROMPT_DISMISSED_KEY) === 'true';
  } catch {
    return false;
  }
}

function saveFocusNotifPromptDismissed(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FOCUS_NOTIF_PROMPT_DISMISSED_KEY, 'true');
  } catch {
    // ignore storage errors
  }
}

const DIAL_CENTER = 140;
const RING_RADIUS = 122;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const TICK_COUNT = 60;

const DIAL_TICKS = Array.from({ length: TICK_COUNT }, (_, index) => {
  const angle = (index / TICK_COUNT) * Math.PI * 2 - Math.PI / 2;
  const isMajor = index % 5 === 0;
  const outerR = 135;
  const innerR = isMajor ? 129 : 132;
  return {
    index,
    isMajor,
    x1: DIAL_CENTER + Math.cos(angle) * innerR,
    y1: DIAL_CENTER + Math.sin(angle) * innerR,
    x2: DIAL_CENTER + Math.cos(angle) * outerR,
    y2: DIAL_CENTER + Math.sin(angle) * outerR,
  };
});

const SOUNDSCAPE_OPTIONS: ReadonlyArray<{
  id: FocusSoundscape;
  label: string;
  pillLabel: string;
}> = [
  { id: 'off', label: 'Off', pillLabel: 'Sound' },
  { id: 'rain', label: 'Rain', pillLabel: 'Rain' },
  { id: 'forest', label: 'Forest', pillLabel: 'Forest' },
  { id: 'brown', label: 'Brown Noise', pillLabel: 'Brown' },
];

const COMPLETION_SOUND_OPTIONS: ReadonlyArray<{
  id: FocusCompletionSound;
  label: string;
}> = [
  { id: 'chime', label: 'Chime' },
  { id: 'piano', label: 'Piano' },
  { id: 'off', label: 'Off' },
];

/**
 * Freedom-inspired "Lock-In" Focus view for both Desktop and Mobile.
 * Switches cleanly between the high-contrast Session Setup composer (`idle`)
 * and the calm precision SVG dial during active/paused/completed sessions,
 * backed by existing IndexedDB + Supabase sync and cross-platform notifications.
 */
export function FocusPage() {
  const navigate = useNavigate();

  const tasks = useTasksStore((s) => s.tasks);
  const tasksInitialized = useTasksStore((s) => s.initialized);
  const initializeTasks = useTasksStore((s) => s.initialize);
  const createTask = useTasksStore((s) => s.createTask);
  const toggleTaskCompleted = useTasksStore((s) => s.toggleCompleted);

  const {
    initialized,
    sessions,
    phase,
    mode,
    targetMinutes,
    status,
    elapsedMs,
    linkedTaskId,
    linkedTaskTitle,
    sourceDevice,
    isRemoteSession,
    lastCompletedSession,
    lastCompletedPhase,
    shieldPreset,
    blocklistItems,
    deviceMode,
    strictLockIn,
    osBlockingEnabled,
    completionSound,
    initialize: initializeFocus,
    selectTask,
    setPhase,
    startBreak,
    setPresetMinutes,
    setStopwatchMode,
    start,
    toggleRunning,
    syncClock,
    reset,
    finishSession,
    extendSession,
    dismissCompletion,
    deleteSession,
    setShieldPreset,
    setDeviceMode,
    setStrictLockIn,
    setOsBlockingEnabled,
    setCompletionSound,
    addBlocklistItem,
    toggleBlocklistItem,
    removeBlocklistItem,
    applyBlocklistPreset,
  } = useFocusStore();

  const authUserId = useAuthStore((s) => s.session?.user.id ?? null);
  const authStatus = useAuthStore((s) => s.status);
  const syncStatus = useSyncStore((s) => s.status);

  const {
    soundscape,
    volume,
    muted,
    stopSoundOnEnd,
    setSoundscape,
    setVolume,
    toggleMuted,
    setStopSoundOnEnd,
  } = useFocusAudio();

  const [scheduleTab, setScheduleTab] = useState<ScheduleTab>('now');
  const [durationInputMode, setDurationInputMode] =
    useState<DurationInputMode>('length');
  const [customExpanded, setCustomExpanded] = useState(false);
  const [customMinutesDraft, setCustomMinutesDraft] = useState(String(targetMinutes));
  const [endTimeDraft, setEndTimeDraft] = useState(() =>
    formatDefaultEndTimeInput(targetMinutes),
  );
  const [shieldModalOpen, setShieldModalOpen] = useState(false);
  const [strictExitOpen, setStrictExitOpen] = useState(false);

  const [taskMenuOpen, setTaskMenuOpen] = useState(false);
  const [soundMenuOpen, setSoundMenuOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState<boolean>(loadStatsOpen);
  const [zenMode, setZenMode] = useState(false);
  const [autoDimmed, setAutoDimmed] = useState(false);
  const [completingTask, setCompletingTask] = useState(false);
  const [notifMenuOpen, setNotifMenuOpen] = useState(false);
  const [notifPermission, setNotifPermission] = useState(getNotificationPermission);
  const [notifEnabled, setNotifEnabled] = useState(isNotificationsEnabled);
  const [notifPromptDismissed, setNotifPromptDismissed] = useState(
    loadFocusNotifPromptDismissed,
  );
  const [blockerPermission, setBlockerPermission] =
    useState<FocusBlockerPermissionStatus>({
      granted: false,
      status: getFocusBlockerService().supportsNativeBlocking
        ? 'prompt'
        : 'unsupported',
    });
  const [inAppToast, setInAppToast] = useState<InAppNotificationToast | null>(null);

  const soundMenuRef = useRef<HTMLDivElement | null>(null);
  const notifMenuRef = useRef<HTMLDivElement | null>(null);

  const focusBlocker = getFocusBlockerService();
  const blockerSupported = focusBlocker.supportsNativeBlocking;
  const platformRuntime = getPlatform().runtime;
  const notifSupported = isNotificationSupported();
  const notifActive =
    notifSupported && notifPermission === 'granted' && notifEnabled;

  const toggleStats = () => {
    setStatsOpen((prev) => {
      const next = !prev;
      saveStatsOpen(next);
      return next;
    });
  };

  useEffect(() => {
    if (!initialized) void initializeFocus();
    if (!tasksInitialized) void initializeTasks();
  }, [initialized, initializeFocus, tasksInitialized, initializeTasks]);

  useEffect(() => {
    const syncNotif = () => {
      setNotifEnabled(isNotificationsEnabled());
      void getNotificationPermissionAsync()
        .then(setNotifPermission)
        .catch(() => setNotifPermission(getNotificationPermission()));
    };
    syncNotif();
    window.addEventListener(NOTIFICATIONS_PREF_EVENT, syncNotif);
    return () => {
      window.removeEventListener(NOTIFICATIONS_PREF_EVENT, syncNotif);
    };
  }, []);

  useEffect(() => {
    let dismissTimer: number | null = null;
    const unsubscribe = subscribeInAppNotifications((toast) => {
      if (toast.category && toast.category !== 'focus') return;
      setInAppToast(toast);
      if (dismissTimer !== null) {
        window.clearTimeout(dismissTimer);
      }
      dismissTimer = window.setTimeout(() => {
        setInAppToast((current) => (current?.id === toast.id ? null : current));
      }, 6000);
    });
    return () => {
      unsubscribe();
      if (dismissTimer !== null) {
        window.clearTimeout(dismissTimer);
      }
    };
  }, []);

  // Recalculate timestamp delta & refresh native blocker permissions when returning
  useEffect(() => {
    const syncBlockerPerms = () => {
      void getFocusBlockerService()
        .hasPermissions()
        .then(setBlockerPermission)
        .catch(() => undefined);
    };
    syncBlockerPerms();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncClock();
        syncBlockerPerms();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleVisibility);
    };
  }, [syncClock]);

  // Auto-dim secondary chrome 3 seconds after starting the timer
  useEffect(() => {
    if (status !== 'running') {
      setAutoDimmed(false);
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setAutoDimmed(true);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [status]);

  useEffect(() => {
    if (!soundMenuOpen && !notifMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (soundMenuOpen && soundMenuRef.current && !soundMenuRef.current.contains(target)) {
        setSoundMenuOpen(false);
      }
      if (notifMenuOpen && notifMenuRef.current && !notifMenuRef.current.contains(target)) {
        setNotifMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSoundMenuOpen(false);
        setNotifMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [soundMenuOpen, notifMenuOpen]);

  // Subscribe to Supabase Realtime active focus session changes & reconcile on mount
  useEffect(() => {
    if (deviceMode !== 'synced' || authStatus !== 'authenticated' || !authUserId) {
      return;
    }
    const store = useFocusStore.getState();
    store.startRealtimeSync(authUserId);
    void store.reconcileActiveSessionNow();
  }, [deviceMode, authStatus, authUserId]);

  useEffect(() => {
    setCustomMinutesDraft(String(targetMinutes));
  }, [targetMinutes]);

  const todayKey = getTodayDateKey();
  const todayTaskDate = getTodayDateString();

  const sortedTasks = useMemo(
    () => sortFocusTasks(tasks, todayTaskDate),
    [tasks, todayTaskDate],
  );

  const linkedTask = useMemo(
    () => (linkedTaskId ? tasks.find((t) => t.id === linkedTaskId) ?? null : null),
    [tasks, linkedTaskId],
  );

  const activeTitle = linkedTask?.title ?? linkedTaskTitle;

  const focusedTodayLabel = useMemo(
    () => formatFocusedToday(sessions, todayKey),
    [sessions, todayKey],
  );

  const todayStats = useMemo(
    () => getTodaySessionStats(sessions, todayKey),
    [sessions, todayKey],
  );

  const targetMs = targetMinutes * 60_000;
  const clockMs =
    mode === 'countdown' ? Math.max(0, targetMs - elapsedMs) : elapsedMs;
  const clockLabel = formatFocusClock(
    clockMs,
    mode === 'countdown' ? 'ceil' : 'floor',
  );

  const progress = computeRingProgress(mode, elapsedMs, targetMinutes);
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - progress);

  const isSetup = status === 'idle';
  const isRunning = status === 'running';
  const isBreak = phase === 'break';
  const isLockedIn = isFocusLockInActive({ status, phase, shieldPreset });
  const requiresStrictExit =
    strictLockIn &&
    phase === 'focus' &&
    (status === 'running' || status === 'paused');
  const activeBlocklistCount = useMemo(
    () => blocklistItems.filter((item) => item.enabled).length,
    [blocklistItems],
  );
  const syncBadgeLabel = useMemo(() => {
    if (deviceMode !== 'synced' || authStatus !== 'authenticated') {
      return 'This device';
    }
    if (!syncStatus.isOnline || syncStatus.state === 'offline') {
      return 'Offline · Local';
    }
    if (isRemoteSession && sourceDevice) {
      return `Synced · Started on ${formatFocusSourceDeviceLabel(sourceDevice)}`;
    }
    if (syncStatus.state === 'syncing') {
      return 'Syncing…';
    }
    return 'Synced across devices';
  }, [
    deviceMode,
    authStatus,
    syncStatus.isOnline,
    syncStatus.state,
    isRemoteSession,
    sourceDevice,
  ]);
  const zenActive =
    !isSetup &&
    (zenMode || autoDimmed) &&
    !taskMenuOpen &&
    !soundMenuOpen &&
    !notifMenuOpen &&
    !statsOpen &&
    !strictExitOpen;
  const chromeFadeClass = cn(
    'transition-opacity duration-500',
    zenActive
      ? 'opacity-25 hover:opacity-100 focus-within:opacity-100'
      : 'opacity-100',
  );

  const accentHex = isBreak ? '#D4846A' : '#8FB580';
  const shieldMeta = FOCUS_SHIELD_PRESET_META[shieldPreset];
  const presets = isBreak ? FREEDOM_BREAK_PRESETS : FREEDOM_DURATION_PRESETS;
  const presetMatch =
    mode === 'countdown' && presets.some((p) => p.minutes === targetMinutes);
  const isCustomActive = customExpanded || mode === 'stopwatch' || !presetMatch;

  const handleStartSession = () => {
    start();
  };

  const handleToggleRunning = () => {
    toggleRunning();
  };

  const handleRequestExit = () => {
    if (requiresStrictExit) {
      setStrictExitOpen(true);
      return;
    }
    reset();
  };

  const handleConfirmStrictExit = () => {
    setStrictExitOpen(false);
    reset();
  };

  const handleSelectDurationMode = (next: DurationInputMode) => {
    setDurationInputMode(next);
    if (next === 'end_time') {
      setEndTimeDraft(formatDefaultEndTimeInput(targetMinutes));
    }
  };

  const handleEndTimeChange = (value: string) => {
    setEndTimeDraft(value);
    const delta = computeMinutesUntilTime(value);
    if (delta !== null) {
      setPresetMinutes(delta);
    }
  };

  const handleEndTimeOffset = (offsetMinutes: number) => {
    setPresetMinutes(offsetMinutes);
    setEndTimeDraft(formatDefaultEndTimeInput(offsetMinutes));
  };

  const handleApplyCustomMinutes = (raw: string) => {
    setCustomMinutesDraft(raw);
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 240) {
      setPresetMinutes(parsed);
    }
  };

  const handleNotificationToggleClick = async () => {
    if (!notifSupported || notifPermission === 'denied') {
      setNotifMenuOpen((prev) => !prev);
      return;
    }
    if (notifPermission === 'default') {
      const nextPerm = await requestNotificationPermission();
      setNotifPermission(nextPerm);
      setNotifEnabled(isNotificationsEnabled());
      if (nextPerm === 'denied') {
        setNotifMenuOpen(true);
      }
      return;
    }
    const nextEnabled = !notifEnabled;
    setNotificationsEnabled(nextEnabled);
    setNotifEnabled(nextEnabled);
  };

  const handleEnablePermissionFromCard = async () => {
    if (notifPermission === 'denied') {
      setNotifMenuOpen(true);
      return;
    }
    const nextPerm = await requestNotificationPermission();
    setNotifPermission(nextPerm);
    setNotifEnabled(isNotificationsEnabled());
  };

  const handleEnableBlockingPermissions = async () => {
    const nextStatus = await getFocusBlockerService().requestPermissions();
    setBlockerPermission(nextStatus);
  };

  const handleDismissNotifCard = () => {
    saveFocusNotifPromptDismissed();
    setNotifPromptDismissed(true);
  };

  const handleQuickCreateTask = async (input: {
    title: string;
    group?: string;
  }) => {
    return createTask({
      title: input.title,
      status: 'todo',
      ...(input.group ? { group: input.group } : {}),
    });
  };

  const handleToggleZen = () => {
    setZenMode((prev) => {
      const next = !prev;
      if (!next) {
        setAutoDimmed(false);
      }
      return next;
    });
  };

  const handleMarkTaskComplete = async () => {
    if (!linkedTask) return;
    const wasCompleted = linkedTask.status === 'done';
    setCompletingTask(true);
    try {
      await toggleTaskCompleted(linkedTask.id);
      if (!wasCompleted) {
        notify(
          'Focus Task Completed · Nexus',
          `"${linkedTask.title}" marked complete.`,
          '/tasks',
          'focus',
        );
      }
      dismissCompletion();
      navigate('/tasks');
    } finally {
      setCompletingTask(false);
    }
  };

  const dotCount = Math.min(6, todayStats.sessionCount);
  const extraDots = Math.max(0, todayStats.sessionCount - dotCount);
  const showBlockerPermissionCard =
    isSetup &&
    blockerSupported &&
    osBlockingEnabled &&
    blockerPermission.status !== 'granted';
  const showImportantCard =
    !showBlockerPermissionCard &&
    isSetup &&
    notifSupported &&
    notifPermission !== 'granted' &&
    !notifPromptDismissed;

  return (
    <div
      className="flex h-full w-full overflow-hidden bg-[#111614] text-[#E4E8E6] font-['Plus_Jakarta_Sans','Inter',sans-serif]"
      data-testid="focus-page"
    >
      <div className="flex h-full min-w-0 flex-1 flex-col items-center justify-between overflow-y-auto px-4 py-5 sm:px-6 sm:py-6">
        {/* 1. Top Bar: Mode Switcher (Setup) OR Task Pill & Zen (Active) */}
        <header
          className={cn(
            'flex w-full max-w-2xl shrink-0 items-center justify-between gap-3',
            chromeFadeClass,
          )}
        >
          {isSetup ? (
            <>
              <div className="hidden w-9 sm:block" aria-hidden="true" />
              <div
                role="tablist"
                aria-label="Session schedule"
                className="inline-flex items-center rounded-full border border-[#232E29] bg-[#0D1210] p-1"
              >
                {(
                  [
                    { id: 'now', label: 'Now' },
                    { id: 'later', label: 'Later' },
                    { id: 'recurring', label: 'Recurring' },
                  ] as const
                ).map((tab) => {
                  const selected = scheduleTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      data-testid={`focus-schedule-tab-${tab.id}`}
                      onClick={() => setScheduleTab(tab.id)}
                      className={cn(
                        'rounded-full px-4 py-1.5 text-xs font-semibold transition-colors cursor-pointer',
                        selected
                          ? 'bg-[#8FB580] text-[#0B110D]'
                          : 'text-[#7E8B85] hover:text-[#E4E8E6]',
                      )}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={toggleStats}
                data-testid="focus-insights-button"
                title="Focus Insights"
                aria-label={statsOpen ? 'Close Focus Insights' : 'Open Focus Insights'}
                aria-pressed={statsOpen}
                className={cn(
                  'flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-colors cursor-pointer',
                  statsOpen
                    ? 'border-[#8FB580]/60 bg-[#8FB580]/15 text-[#E4E8E6]'
                    : 'border-[#232E29] bg-[#0D1210] text-[#7E8B85] hover:border-[#2F3D37] hover:text-[#E4E8E6]',
                )}
              >
                <BarChart2
                  className={cn('h-4 w-4', statsOpen && 'text-[#8FB580]')}
                  aria-hidden="true"
                />
              </button>
            </>
          ) : (
            <>
              <div className="flex shrink-0 items-center gap-1.5">
                {isLockedIn ? (
                  <button
                    type="button"
                    onClick={handleRequestExit}
                    data-testid="focus-lockin-exit"
                    aria-label="Exit Lock-In session"
                    className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[#232E29] bg-[#0D1210] px-3 text-[11px] font-medium text-[#7E8B85] transition-colors hover:border-[#D4846A]/50 hover:text-[#D4846A] cursor-pointer"
                  >
                    <LogOut className="h-3 w-3" aria-hidden="true" />
                    <span>Exit</span>
                  </button>
                ) : (
                  <div className="hidden w-16 sm:block" aria-hidden="true" />
                )}
              </div>

              {isLockedIn ? (
                <div
                  data-testid="focus-sync-badge"
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#232E29] bg-[#0D1210] px-3 py-1.5 text-[11px] text-[#7E8B85]"
                >
                  {syncStatus.isOnline &&
                  deviceMode === 'synced' &&
                  authStatus === 'authenticated' ? (
                    <Wifi className="h-3 w-3 text-[#8FB580]" aria-hidden="true" />
                  ) : (
                    <WifiOff className="h-3 w-3 text-[#7E8B85]" aria-hidden="true" />
                  )}
                  <span className="truncate">{syncBadgeLabel}</span>
                </div>
              ) : (
                <FocusTaskSelector
                  open={taskMenuOpen}
                  onOpenChange={setTaskMenuOpen}
                  allTasks={tasks}
                  sortedTasks={sortedTasks}
                  linkedTaskId={linkedTaskId}
                  activeTitle={activeTitle}
                  isRunning={isRunning}
                  isBreak={isBreak}
                  todayTaskDate={todayTaskDate}
                  variant="pill"
                  onSelectTask={selectTask}
                  onCreateTask={handleQuickCreateTask}
                />
              )}

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleToggleZen}
                  aria-pressed={zenMode}
                  data-testid="focus-zen-toggle"
                  title={zenMode ? 'Exit Zen mode' : 'Enter Zen mode'}
                  aria-label={zenMode ? 'Exit Zen mode' : 'Enter Zen mode'}
                  className={cn(
                    'flex h-8 w-8 items-center justify-center rounded-full border transition-colors cursor-pointer',
                    zenMode || autoDimmed
                      ? 'border-[#8FB580]/60 bg-[#8FB580]/15 text-[#E4E8E6]'
                      : 'border-[#232E29] bg-[#0D1210] text-[#7E8B85] hover:text-[#E4E8E6]',
                  )}
                >
                  {zenMode ? (
                    <EyeOff className="h-3.5 w-3.5 text-[#8FB580]" aria-hidden="true" />
                  ) : (
                    <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={toggleStats}
                  data-testid="focus-insights-button"
                  title="Focus Insights"
                  aria-label={statsOpen ? 'Close Focus Insights' : 'Open Focus Insights'}
                  aria-pressed={statsOpen}
                  className={cn(
                    'flex h-8 w-8 items-center justify-center rounded-full border transition-colors cursor-pointer',
                    statsOpen
                      ? 'border-[#8FB580]/60 bg-[#8FB580]/15 text-[#E4E8E6]'
                      : 'border-[#232E29] bg-[#0D1210] text-[#7E8B85] hover:border-[#2F3D37] hover:text-[#E4E8E6]',
                  )}
                >
                  <BarChart2
                    className={cn('h-3.5 w-3.5', statsOpen && 'text-[#8FB580]')}
                    aria-hidden="true"
                  />
                </button>
              </div>
            </>
          )}
        </header>

        {/* 2. Main Body: Setup Composer (Idle) OR Active Lock-In Dial */}
        {isSetup ? (
          <main className="my-auto flex w-full max-w-lg flex-col gap-3.5 py-5">
            {/* Non-intrusive Important Permission Card (Blocking first, then Notifications) */}
            {showBlockerPermissionCard ? (
              <section
                aria-label="Important blocking permission"
                data-testid="focus-important-blocking-card"
                className="flex items-start gap-3 rounded-2xl border border-[#D4846A]/45 bg-[#151C19] p-4"
              >
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#D4846A]/35 bg-[#D4846A]/15 text-[#D4846A]">
                  <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <span className="block text-[10px] font-semibold uppercase tracking-[0.16em] text-[#D4846A]">
                    Important · Enable Blocking Permissions
                  </span>
                  <p className="text-xs leading-relaxed text-[#C8D0CC]">
                    {platformRuntime.isAndroid
                      ? 'Open Android Accessibility Services or Usage Access settings so Nexus can keep you locked in during active Focus sessions.'
                      : 'Enable Desktop Focus Window Lock-In permissions (hosts-file blocking uses an optional elevated helper).'}
                  </p>
                  <button
                    type="button"
                    data-testid="focus-enable-blocking-btn"
                    onClick={() => void handleEnableBlockingPermissions()}
                    className="inline-flex items-center rounded-full bg-[#D4846A] px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-[#0B110D] transition-opacity hover:opacity-90 cursor-pointer"
                  >
                    Enable Blocking Permissions
                  </button>
                </div>
              </section>
            ) : showImportantCard ? (
              <section
                aria-label="Important notification permission"
                data-testid="focus-important-permission-card"
                className="flex items-start gap-3 rounded-2xl border border-[#D4846A]/40 bg-[#151C19] p-4"
              >
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#D4846A]/35 bg-[#D4846A]/15 text-[#D4846A]">
                  <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#D4846A]">
                      Important
                    </span>
                    <button
                      type="button"
                      onClick={handleDismissNotifCard}
                      aria-label="Dismiss notification permission card"
                      className="flex h-6 w-6 items-center justify-center rounded-full text-[#7E8B85] transition-colors hover:text-[#E4E8E6] cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <p className="text-xs leading-relaxed text-[#C8D0CC]">
                    {notifPermission === 'denied'
                      ? 'Notifications are currently blocked in your device settings. Re-enable them for session-complete alerts.'
                      : platformRuntime.isDesktop
                        ? 'Enable desktop notifications so Nexus can alert you the moment your lock-in session finishes.'
                        : 'Enable notifications so Nexus can alert you the moment your lock-in session finishes.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleEnablePermissionFromCard()}
                    className="inline-flex items-center rounded-full bg-[#D4846A] px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-[#0B110D] transition-opacity hover:opacity-90 cursor-pointer"
                  >
                    {notifPermission === 'denied' ? 'How to enable' : 'Enable'}
                  </button>
                </div>
              </section>
            ) : null}

            {/* Active Session Status Banner */}
            <FocusActiveStatusBanner compact />

            {scheduleTab === 'now' ? (
              <>
                {/* Session Config Card (Freedom-style) */}
                <section
                  aria-label="Session configuration"
                  className="divide-y divide-[#1E2623] overflow-visible rounded-2xl border border-[#232E29] bg-[#151C19]"
                >
                  {/* Row 1: Session Name / Task */}
                  <div className="relative">
                    <FocusTaskSelector
                      open={taskMenuOpen}
                      onOpenChange={setTaskMenuOpen}
                      allTasks={tasks}
                      sortedTasks={sortedTasks}
                      linkedTaskId={linkedTaskId}
                      activeTitle={activeTitle}
                      isRunning={false}
                      isBreak={isBreak}
                      todayTaskDate={todayTaskDate}
                      variant="row"
                      onSelectTask={selectTask}
                      onCreateTask={handleQuickCreateTask}
                    />
                  </div>

                  {/* Row 2: Focus Shield / Blocklist */}
                  <button
                    type="button"
                    onClick={() => setShieldModalOpen(true)}
                    data-testid="focus-shield-row"
                    className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[#1A231F] cursor-pointer"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#232E29] bg-[#0D1210] text-[#8FB580]">
                        <Shield className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7E8B85]">
                          Focus Shield
                        </span>
                        <span className="mt-0.5 flex items-center gap-2 truncate text-sm font-medium text-[#E4E8E6]">
                          <span className="truncate">{shieldMeta.label}</span>
                          {shieldPreset !== 'off' && activeBlocklistCount > 0 ? (
                            <span className="shrink-0 rounded-full border border-[#8FB580]/35 bg-[#8FB580]/12 px-2 py-0.5 text-[10px] font-medium text-[#8FB580] tabular-nums">
                              {activeBlocklistCount} blocked
                            </span>
                          ) : null}
                        </span>
                      </span>
                    </span>
                    <ChevronRight
                      className="h-4 w-4 shrink-0 text-[#7E8B85]"
                      aria-hidden="true"
                    />
                  </button>

                  {/* Row 2b: Strict Lock-In Toggle */}
                  <div className="flex w-full items-center justify-between gap-3 px-4 py-3.5">
                    <span className="flex min-w-0 items-center gap-3">
                      <span
                        className={cn(
                          'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#232E29] bg-[#0D1210]',
                          strictLockIn ? 'text-[#8FB580]' : 'text-[#7E8B85]',
                        )}
                      >
                        <Lock className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7E8B85]">
                          Strict Lock-In
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-[#9BA8A2]">
                          Hold 3s or type phrase to exit early
                        </span>
                      </span>
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={strictLockIn}
                      aria-label="Toggle Strict Lock-In"
                      data-testid="focus-strict-lockin-toggle"
                      onClick={() => setStrictLockIn(!strictLockIn)}
                      className={cn(
                        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer',
                        strictLockIn
                          ? 'border-[#8FB580] bg-[#8FB580]'
                          : 'border-[#232E29] bg-[#0D1210]',
                      )}
                    >
                      <span
                        className={cn(
                          'inline-block h-3.5 w-3.5 rounded-full transition-transform',
                          strictLockIn
                            ? 'translate-x-4 bg-[#0B110D]'
                            : 'translate-x-0.5 bg-[#7E8B85]',
                        )}
                      />
                    </button>
                  </div>

                  {/* Row 3: Mode / Devices */}
                  <button
                    type="button"
                    onClick={() =>
                      setDeviceMode(
                        deviceMode === 'synced' ? 'this_device' : 'synced',
                      )
                    }
                    data-testid="focus-device-mode-row"
                    className="flex w-full items-center justify-between gap-3 rounded-b-2xl px-4 py-3.5 text-left transition-colors hover:bg-[#1A231F] cursor-pointer"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#232E29] bg-[#0D1210] text-[#8FB580]">
                        {deviceMode === 'synced' ? (
                          <Laptop className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Smartphone className="h-4 w-4" aria-hidden="true" />
                        )}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7E8B85]">
                          Mode / Devices
                        </span>
                        <span className="mt-0.5 block truncate text-sm font-medium text-[#E4E8E6]">
                          {deviceMode === 'synced'
                            ? 'Desktop + Mobile Synced'
                            : 'This Device'}
                        </span>
                      </span>
                    </span>
                    <span className="shrink-0 rounded-full border border-[#232E29] bg-[#0D1210] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#8FB580]">
                      Switch
                    </span>
                  </button>
                </section>

                {/* Duration Selector Card */}
                <section
                  aria-label="Session duration"
                  className="space-y-3.5 rounded-2xl border border-[#232E29] bg-[#151C19] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {/* Focus | Break switch */}
                    <div
                      role="tablist"
                      aria-label="Timer phase"
                      className="inline-flex items-center rounded-full border border-[#232E29] bg-[#0D1210] p-0.5"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={!isBreak}
                        onClick={() => {
                          setPhase('focus');
                          setCustomExpanded(false);
                        }}
                        data-testid="focus-mode-tab"
                        className={cn(
                          'rounded-full px-3 py-1 text-[11px] font-semibold transition-colors cursor-pointer',
                          !isBreak
                            ? 'bg-[#1D2823] text-[#8FB580]'
                            : 'text-[#7E8B85] hover:text-[#E4E8E6]',
                        )}
                      >
                        Focus
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={isBreak}
                        onClick={() => {
                          setPhase('break');
                          setCustomExpanded(false);
                        }}
                        data-testid="break-mode-tab"
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold transition-colors cursor-pointer',
                          isBreak
                            ? 'bg-[#261B18] text-[#D4846A]'
                            : 'text-[#7E8B85] hover:text-[#E4E8E6]',
                        )}
                      >
                        <Coffee className="h-3 w-3" aria-hidden="true" />
                        <span>Break</span>
                      </button>
                    </div>

                    {/* Length | End Time toggle pill */}
                    <div
                      role="tablist"
                      aria-label="Duration selection mode"
                      className="inline-flex items-center rounded-full border border-[#232E29] bg-[#0D1210] p-0.5"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={durationInputMode === 'length'}
                        data-testid="focus-duration-mode-length"
                        onClick={() => handleSelectDurationMode('length')}
                        className={cn(
                          'rounded-full px-3 py-1 text-[11px] font-semibold transition-colors cursor-pointer',
                          durationInputMode === 'length'
                            ? 'bg-[#8FB580]/15 text-[#8FB580]'
                            : 'text-[#7E8B85] hover:text-[#E4E8E6]',
                        )}
                      >
                        Length
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={durationInputMode === 'end_time'}
                        data-testid="focus-duration-mode-endtime"
                        onClick={() => handleSelectDurationMode('end_time')}
                        className={cn(
                          'rounded-full px-3 py-1 text-[11px] font-semibold transition-colors cursor-pointer',
                          durationInputMode === 'end_time'
                            ? 'bg-[#8FB580]/15 text-[#8FB580]'
                            : 'text-[#7E8B85] hover:text-[#E4E8E6]',
                        )}
                      >
                        End Time
                      </button>
                    </div>
                  </div>

                  {durationInputMode === 'length' ? (
                    <>
                      <div
                        className={cn(
                          'grid gap-2',
                          isBreak ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3',
                        )}
                        role="group"
                        aria-label="Duration presets"
                      >
                        {presets.map((preset) => {
                          const selected =
                            !customExpanded &&
                            mode === 'countdown' &&
                            targetMinutes === preset.minutes;
                          return (
                            <button
                              key={preset.minutes}
                              type="button"
                              onClick={() => {
                                setCustomExpanded(false);
                                setPresetMinutes(preset.minutes);
                              }}
                              className={cn(
                                'rounded-full border py-2.5 text-xs font-semibold tracking-[0.06em] tabular-nums transition-colors cursor-pointer',
                                selected
                                  ? isBreak
                                    ? 'border-[#D4846A] bg-[#D4846A] text-[#0B110D]'
                                    : 'border-[#8FB580] bg-[#8FB580] text-[#0B110D]'
                                  : 'border-[#232E29] bg-[#0D1210] text-[#C8D0CC] hover:border-[#2F3D37] hover:text-[#E4E8E6]',
                              )}
                            >
                              {preset.label}
                            </button>
                          );
                        })}

                        <button
                          type="button"
                          onClick={() => setCustomExpanded((prev) => !prev)}
                          className={cn(
                            'rounded-full border py-2.5 text-xs font-semibold tracking-[0.06em] transition-colors cursor-pointer',
                            isCustomActive
                              ? isBreak
                                ? 'border-[#D4846A] bg-[#D4846A]/18 text-[#D4846A]'
                                : 'border-[#8FB580]/60 bg-[#8FB580]/15 text-[#8FB580]'
                              : 'border-[#232E29] bg-[#0D1210] text-[#C8D0CC] hover:border-[#2F3D37] hover:text-[#E4E8E6]',
                          )}
                        >
                          CUSTOM
                        </button>
                      </div>

                      {customExpanded ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#232E29] bg-[#0D1210] p-2.5">
                          <label className="flex items-center gap-2 text-xs text-[#7E8B85]">
                            <span>Minutes</span>
                            <input
                              type="number"
                              min={1}
                              max={240}
                              value={customMinutesDraft}
                              onChange={(e) =>
                                handleApplyCustomMinutes(e.target.value)
                              }
                              aria-label="Custom duration in minutes"
                              className="w-20 rounded-lg border border-[#232E29] bg-[#151C19] px-2.5 py-1.5 text-xs font-medium text-[#E4E8E6] tabular-nums focus:border-[#8FB580]/60 focus:outline-none"
                            />
                          </label>

                          {!isBreak ? (
                            <button
                              type="button"
                              onClick={setStopwatchMode}
                              className={cn(
                                'rounded-full border px-3 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer',
                                mode === 'stopwatch'
                                  ? 'border-[#8FB580] bg-[#8FB580] text-[#0B110D]'
                                  : 'border-[#232E29] bg-[#151C19] text-[#7E8B85] hover:text-[#E4E8E6]',
                              )}
                            >
                              Open-ended Stopwatch
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#232E29] bg-[#0D1210] p-3">
                      <label className="flex items-center gap-2.5 text-xs text-[#7E8B85]">
                        <span>Finish at</span>
                        <input
                          type="time"
                          value={endTimeDraft}
                          onChange={(e) => handleEndTimeChange(e.target.value)}
                          aria-label="Session end time"
                          className="rounded-lg border border-[#232E29] bg-[#151C19] px-2.5 py-1.5 text-sm font-semibold text-[#E4E8E6] tabular-nums [color-scheme:dark] focus:border-[#8FB580]/60 focus:outline-none"
                        />
                      </label>
                      <div className="flex items-center gap-1.5">
                        {[30, 60].map((offset) => (
                          <button
                            key={offset}
                            type="button"
                            onClick={() => handleEndTimeOffset(offset)}
                            className="rounded-full border border-[#232E29] bg-[#151C19] px-3 py-1 text-[11px] font-semibold text-[#8FB580] transition-colors hover:border-[#8FB580]/50 cursor-pointer"
                          >
                            +{offset === 60 ? '1h' : `${offset}m`}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between text-[11px] text-[#7E8B85] tabular-nums">
                    <span>
                      {mode === 'stopwatch'
                        ? 'Open-ended stopwatch'
                        : `${formatDurationCompact(targetMinutes)} session`}
                    </span>
                    <span>
                      {mode === 'stopwatch'
                        ? 'Counts up until you finish'
                        : `Ends at ${formatEstimatedEndTime(targetMinutes * 60_000)}`}
                    </span>
                  </div>
                </section>

                {/* Full-Width Primary CTA */}
                <button
                  type="button"
                  onClick={handleStartSession}
                  data-testid="focus-start-session-cta"
                  className={cn(
                    'flex w-full items-center justify-center gap-2 rounded-full py-3.5 text-sm font-semibold uppercase tracking-[0.1em] text-[#0B110D] shadow-lg transition-all active:scale-[0.99] cursor-pointer',
                    isBreak
                      ? 'bg-[#D4846A] hover:bg-[#DC937B]'
                      : 'bg-[#8FB580] hover:bg-[#9CC18E]',
                  )}
                >
                  <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                  <span>{isBreak ? 'Start Break' : 'Start the Session'}</span>
                </button>
              </>
            ) : (
              <section className="flex flex-col items-center gap-3 rounded-2xl border border-[#232E29] bg-[#151C19] px-6 py-10 text-center">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[#8FB580]/30 bg-[#8FB580]/12 text-[#8FB580]">
                  {scheduleTab === 'later' ? (
                    <CalendarClock className="h-5 w-5" aria-hidden="true" />
                  ) : (
                    <Repeat className="h-5 w-5" aria-hidden="true" />
                  )}
                </div>
                <div className="space-y-1">
                  <h2 className="text-sm font-semibold text-[#E4E8E6]">
                    {scheduleTab === 'later'
                      ? 'Scheduled Sessions — Coming Soon'
                      : 'Recurring Lock-Ins — Coming Soon'}
                  </h2>
                  <p className="mx-auto max-w-xs text-xs leading-relaxed text-[#7E8B85]">
                    {scheduleTab === 'later'
                      ? 'Schedule future Focus Shield sessions directly onto your Nexus calendar.'
                      : 'Automate daily or weekday deep-work blocks that start with one tap.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setScheduleTab('now')}
                  className="mt-1 rounded-full bg-[#8FB580] px-5 py-2 text-xs font-semibold uppercase tracking-[0.08em] text-[#0B110D] transition-colors hover:bg-[#9CC18E] cursor-pointer"
                >
                  Switch to Now
                </button>
              </section>
            )}
          </main>
        ) : (
          /* Active Lock-In Timer View */
          <main className="my-auto flex w-full max-w-lg flex-col items-center justify-center py-4">
            {!isBreak && shieldPreset !== 'off' ? (
              <div className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-[#8FB580]/35 bg-[#8FB580]/12 px-3 py-1 text-[11px] font-medium text-[#8FB580]">
                <Shield className="h-3 w-3" aria-hidden="true" />
                <span>{shieldMeta.label}</span>
              </div>
            ) : null}

            {activeTitle ? (
              <p
                data-testid="focus-editorial-task"
                className="mb-4 max-w-md truncate px-4 text-center font-editorial text-xl italic text-[#E4E8E6] sm:text-2xl"
              >
                {activeTitle}
              </p>
            ) : null}

            {/* Precision Dial */}
            <div className="relative flex h-64 w-64 items-center justify-center sm:h-72 sm:w-72">
              {isRunning ? (
                <div
                  aria-hidden="true"
                  className="nexus-focus-breathe pointer-events-none absolute -inset-4 rounded-full"
                  style={{
                    background: isBreak
                      ? 'radial-gradient(circle, rgba(212, 132, 106, 0.08) 0%, rgba(212, 132, 106, 0) 68%)'
                      : 'radial-gradient(circle, rgba(143, 181, 128, 0.09) 0%, rgba(143, 181, 128, 0) 68%)',
                  }}
                />
              ) : null}

              <svg
                viewBox="0 0 280 280"
                className="relative h-full w-full"
                aria-hidden="true"
              >
                <g>
                  {DIAL_TICKS.map((tick) => (
                    <line
                      key={tick.index}
                      x1={tick.x1}
                      y1={tick.y1}
                      x2={tick.x2}
                      y2={tick.y2}
                      stroke={tick.isMajor ? '#2F3D37' : '#1E2623'}
                      strokeWidth={tick.isMajor ? '1.25' : '0.85'}
                      strokeLinecap="round"
                    />
                  ))}
                </g>

                <g transform="rotate(-90 140 140)">
                  <circle
                    cx={DIAL_CENTER}
                    cy={DIAL_CENTER}
                    r={RING_RADIUS}
                    fill="none"
                    stroke="#1E2623"
                    strokeWidth="2.5"
                  />
                  <circle
                    cx={DIAL_CENTER}
                    cy={DIAL_CENTER}
                    r={RING_RADIUS}
                    fill="none"
                    stroke={accentHex}
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeDasharray={RING_CIRCUMFERENCE}
                    strokeDashoffset={strokeDashoffset}
                    className="transition-[stroke-dashoffset,stroke] duration-300 ease-out"
                  />
                </g>
              </svg>

              <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
                <span
                  data-testid="focus-phase-label"
                  className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.22em] text-[#7E8B85]"
                >
                  {isBreak ? 'BREAK' : 'LOCKED IN'}
                </span>

                <div
                  className={cn(
                    'font-light tracking-tight text-[#F0F4F2] tabular-nums leading-none',
                    clockLabel.length > 5
                      ? 'text-5xl md:text-6xl'
                      : 'text-6xl md:text-7xl',
                  )}
                  data-testid="focus-clock"
                >
                  {clockLabel}
                </div>

                <div className="mt-2.5 min-h-[1rem] text-xs text-[#7E8B85] tabular-nums">
                  {isRunning ? (
                    mode === 'countdown' ? (
                      <span data-testid="focus-ends-at">
                        Ends at {formatEstimatedEndTime(clockMs)}
                      </span>
                    ) : (
                      <span>Counting up</span>
                    )
                  ) : status === 'paused' ? (
                    <span className="text-[#D4846A]">Paused</span>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Transport Controls or Gentle Completion Sheet */}
            {status === 'completed' ? (
              <div
                className="mt-6 w-full max-w-sm rounded-2xl border border-[#232E29] bg-[#151C19] p-4 text-center"
                data-testid="focus-completion-sheet"
              >
                {lastCompletedPhase === 'break' ? (
                  <>
                    <p className="text-xs font-medium text-[#E4E8E6]">
                      Break complete ·{' '}
                      <span className="text-[#D4846A] tabular-nums">
                        {targetMinutes}m
                      </span>
                    </p>
                    <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPhase('focus')}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#8FB580] px-4 py-2 text-xs font-semibold text-[#0B110D] transition-colors hover:bg-[#9CC18E] cursor-pointer"
                      >
                        <span>Back to Focus</span>
                      </button>
                      <button
                        type="button"
                        onClick={dismissCompletion}
                        className="rounded-full px-3 py-2 text-xs text-[#7E8B85] transition-colors hover:text-[#E4E8E6] cursor-pointer"
                      >
                        Done
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-xs font-medium text-[#E4E8E6]">
                      Session saved ·{' '}
                      <span className="text-[#8FB580] tabular-nums">
                        {lastCompletedSession?.durationMinutes ?? targetMinutes}m
                      </span>
                    </p>
                    <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => startBreak(5)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#D4846A]/50 bg-[#D4846A]/12 px-3.5 py-2 text-xs font-medium text-[#D4846A] transition-colors hover:bg-[#D4846A]/20 cursor-pointer"
                      >
                        <Coffee className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Take 5m Break</span>
                      </button>

                      {linkedTask && linkedTask.status !== 'done' ? (
                        <button
                          type="button"
                          disabled={completingTask}
                          onClick={() => void handleMarkTaskComplete()}
                          className="inline-flex items-center gap-1.5 rounded-full bg-[#8FB580] px-4 py-2 text-xs font-semibold text-[#0B110D] transition-colors hover:bg-[#9CC18E] disabled:opacity-60 cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5 stroke-[2.25]" />
                          <span className="max-w-[180px] truncate">
                            Mark &ldquo;{linkedTask.title}&rdquo; Complete
                          </span>
                        </button>
                      ) : null}

                      <button
                        type="button"
                        onClick={() => extendSession(15)}
                        className="inline-flex items-center gap-1 rounded-full border border-[#232E29] bg-[#0D1210] px-3.5 py-2 text-xs font-medium text-[#E4E8E6] transition-colors hover:border-[#2F3D37] cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5 text-[#D4846A]" />
                        <span>Add +15m</span>
                      </button>

                      <button
                        type="button"
                        onClick={dismissCompletion}
                        className="rounded-full px-3 py-2 text-xs text-[#7E8B85] transition-colors hover:text-[#E4E8E6] cursor-pointer"
                      >
                        Done
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={handleRequestExit}
                  title={requiresStrictExit ? 'Exit Strict Lock-In' : 'End & return to setup'}
                  aria-label="Reset timer"
                  className="flex h-11 w-11 items-center justify-center rounded-full border border-[#232E29] bg-[#0D1210] text-[#7E8B85] transition-colors hover:border-[#2F3D37] hover:text-[#E4E8E6] cursor-pointer"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={handleToggleRunning}
                  className={cn(
                    'inline-flex h-11 min-w-[132px] items-center justify-center gap-2 rounded-full px-7 text-sm font-semibold text-[#0B110D] transition-all active:scale-[0.98] cursor-pointer',
                    isRunning || isBreak
                      ? 'bg-[#D4846A] hover:bg-[#DC937B]'
                      : 'bg-[#8FB580] hover:bg-[#9CC18E]',
                  )}
                >
                  {isRunning ? (
                    <>
                      <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                      <span>Resume</span>
                    </>
                  )}
                </button>

                {mode === 'countdown' ? (
                  <button
                    type="button"
                    onClick={() => extendSession(15)}
                    data-testid="focus-extend-15m-btn"
                    title="Extend session by 15 minutes"
                    aria-label="Extend session by 15 minutes"
                    className="inline-flex h-11 items-center gap-1 rounded-full border border-[#232E29] bg-[#0D1210] px-3.5 text-xs font-semibold text-[#E4E8E6] transition-colors hover:border-[#8FB580]/50 hover:text-[#8FB580] cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5 text-[#D4846A]" aria-hidden="true" />
                    <span className="tabular-nums">15m</span>
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={() => void finishSession()}
                  title={isBreak ? 'Finish break' : 'Finish and save session'}
                  aria-label="Finish session"
                  className="flex h-11 w-11 items-center justify-center rounded-full border border-[#232E29] bg-[#0D1210] text-[#7E8B85] transition-colors hover:border-[#8FB580]/60 hover:text-[#8FB580] cursor-pointer"
                >
                  <Check className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}
          </main>
        )}

        {/* 3. Quiet Footer Bar */}
        <footer
          className={cn(
            'flex w-full max-w-2xl shrink-0 items-center justify-between gap-3 border-t border-[#1E2623] pt-4 text-xs text-[#7E8B85]',
            chromeFadeClass,
          )}
        >
          <div className="flex items-center gap-2">
            {/* Ambient Sound Pill + 3-bar Equalizer */}
            <div className="relative" ref={soundMenuRef}>
              <button
                type="button"
                onClick={() => setSoundMenuOpen((prev) => !prev)}
                aria-expanded={soundMenuOpen}
                aria-haspopup="dialog"
                data-testid="focus-sound-pill"
                className={cn(
                  'inline-flex items-center gap-2 rounded-full border px-3 py-1.5 transition-colors cursor-pointer',
                  soundscape !== 'off' && !muted
                    ? 'border-[#8FB580]/60 bg-[#8FB580]/12 text-[#E4E8E6]'
                    : 'border-[#232E29] bg-[#0D1210] text-[#7E8B85] hover:text-[#E4E8E6]',
                )}
              >
                {soundscape === 'off' || muted ? (
                  <VolumeX className="h-3.5 w-3.5 text-[#7E8B85]" aria-hidden="true" />
                ) : soundscape === 'rain' ? (
                  <CloudRain className="h-3.5 w-3.5 text-[#8FB580]" aria-hidden="true" />
                ) : soundscape === 'forest' ? (
                  <Trees className="h-3.5 w-3.5 text-[#8FB580]" aria-hidden="true" />
                ) : (
                  <AudioLines className="h-3.5 w-3.5 text-[#8FB580]" aria-hidden="true" />
                )}
                <span>
                  {soundscape === 'off'
                    ? 'Sound'
                    : muted
                      ? 'Muted'
                      : SOUNDSCAPE_OPTIONS.find((opt) => opt.id === soundscape)
                          ?.pillLabel ?? 'Sound'}
                </span>
                {soundscape !== 'off' && !muted ? (
                  <span
                    className="flex h-3 items-end gap-[2px]"
                    aria-hidden="true"
                    data-testid="focus-sound-equalizer"
                  >
                    <span
                      className="nexus-eq-bar h-2.5 w-[2px] rounded-full bg-[#8FB580]"
                      style={{ animationDelay: '0ms' }}
                    />
                    <span
                      className="nexus-eq-bar h-3 w-[2px] rounded-full bg-[#8FB580]"
                      style={{ animationDelay: '220ms' }}
                    />
                    <span
                      className="nexus-eq-bar h-2 w-[2px] rounded-full bg-[#8FB580]"
                      style={{ animationDelay: '440ms' }}
                    />
                  </span>
                ) : null}
              </button>

              {soundMenuOpen ? (
                <div
                  role="dialog"
                  aria-label="Ambient soundscape controls"
                  data-testid="focus-sound-popover"
                  className="absolute bottom-11 left-0 z-30 w-64 max-w-[calc(100vw-2rem)] rounded-2xl border border-[#232E29] bg-[#151C19] p-3 shadow-2xl"
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[11px] font-medium text-[#E4E8E6]">
                      Ambient Sound
                    </span>
                    {soundscape !== 'off' ? (
                      <button
                        type="button"
                        onClick={toggleMuted}
                        className="text-[11px] text-[#7E8B85] transition-colors hover:text-[#E4E8E6] cursor-pointer"
                      >
                        {muted ? 'Unmute' : 'Mute'}
                      </button>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    {SOUNDSCAPE_OPTIONS.map((option) => {
                      const active = soundscape === option.id;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          data-testid={`soundscape-option-${option.id}`}
                          onClick={() => setSoundscape(option.id)}
                          className={cn(
                            'flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors cursor-pointer',
                            active
                              ? 'border-[#8FB580] bg-[#8FB580]/15 text-[#E4E8E6]'
                              : 'border-[#232E29] bg-[#0D1210] text-[#7E8B85] hover:text-[#E4E8E6]',
                          )}
                        >
                          <span>{option.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-3 space-y-1.5 border-t border-[#1E2623] pt-2.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#7E8B85]">Volume</span>
                      <span className="tabular-nums text-[#E4E8E6]">
                        {Math.round(volume * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(volume * 100)}
                      onChange={(e) => setVolume(Number(e.target.value) / 100)}
                      aria-label="Ambient sound volume"
                      className="h-1.5 w-full cursor-pointer accent-[#8FB580]"
                    />
                  </div>

                  <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[#1E2623] pt-2.5">
                    <span className="text-[11px] text-[#7E8B85]">
                      Stop sound when timer ends
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={stopSoundOnEnd}
                      aria-label="Stop sound when timer ends"
                      onClick={() => setStopSoundOnEnd(!stopSoundOnEnd)}
                      className={cn(
                        'relative inline-flex h-4 w-7 shrink-0 items-center rounded-full border transition-colors cursor-pointer',
                        stopSoundOnEnd
                          ? 'border-[#8FB580] bg-[#8FB580]'
                          : 'border-[#232E29] bg-[#0D1210]',
                      )}
                    >
                      <span
                        className={cn(
                          'inline-block h-2.5 w-2.5 rounded-full transition-transform',
                          stopSoundOnEnd
                            ? 'translate-x-3.5 bg-[#0B110D]'
                            : 'translate-x-0.5 bg-[#7E8B85]',
                        )}
                      />
                    </button>
                  </div>

                  <div className="mt-2.5 space-y-1.5 border-t border-[#1E2623] pt-2.5">
                    <span className="block text-[11px] text-[#7E8B85]">
                      Completion sound
                    </span>
                    <div
                      className="grid grid-cols-3 gap-1"
                      role="radiogroup"
                      aria-label="Completion sound"
                    >
                      {COMPLETION_SOUND_OPTIONS.map((option) => {
                        const active = completionSound === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            data-testid={`completion-sound-${option.id}`}
                            onClick={() => {
                              setCompletionSound(option.id);
                              if (option.id !== 'off') {
                                playCompletionChime(option.id);
                              }
                            }}
                            className={cn(
                              'rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer',
                              active
                                ? 'border-[#8FB580] bg-[#8FB580]/15 text-[#E4E8E6]'
                                : 'border-[#232E29] bg-[#0D1210] text-[#7E8B85] hover:text-[#E4E8E6]',
                            )}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>

            {/* Notification Toggle */}
            <div className="relative" ref={notifMenuRef}>
              <button
                type="button"
                onClick={() => void handleNotificationToggleClick()}
                aria-pressed={notifActive}
                aria-label={
                  !notifSupported
                    ? 'Notifications unavailable'
                    : notifPermission === 'denied'
                      ? 'Notifications blocked'
                      : notifActive
                        ? 'Mute session notifications'
                        : 'Enable session notifications'
                }
                title={
                  !notifSupported
                    ? 'In-app alerts & chime active'
                    : notifPermission === 'denied'
                      ? 'Notifications blocked — click for details'
                      : notifPermission === 'default'
                        ? platformRuntime.isDesktop
                          ? 'Enable desktop notifications'
                          : 'Enable notifications'
                        : notifActive
                          ? 'Session notifications on'
                          : 'Session notifications off'
                }
                data-testid="focus-notification-toggle"
                className={cn(
                  'inline-flex h-[30px] items-center gap-1.5 rounded-full border px-2.5 py-1.5 transition-colors cursor-pointer',
                  notifActive
                    ? 'border-[#8FB580]/60 bg-[#8FB580]/12 text-[#E4E8E6]'
                    : 'border-[#232E29] bg-[#0D1210] text-[#7E8B85] hover:text-[#E4E8E6]',
                )}
              >
                {notifActive ? (
                  <Bell className="h-3.5 w-3.5 text-[#8FB580]" aria-hidden="true" />
                ) : (
                  <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">
                  {notifActive ? 'Alerts' : 'Alerts off'}
                </span>
              </button>

              {notifMenuOpen ? (
                <div
                  role="dialog"
                  aria-label="Notification status"
                  className="absolute bottom-11 left-0 z-30 w-64 max-w-[calc(100vw-2rem)] rounded-2xl border border-[#232E29] bg-[#151C19] p-3 text-[11px] text-[#7E8B85] shadow-2xl"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-medium text-[#E4E8E6]">
                      {!notifSupported
                        ? 'Notifications unsupported'
                        : 'Notifications blocked'}
                    </p>
                    <button
                      type="button"
                      onClick={() => setNotifMenuOpen(false)}
                      aria-label="Close notification info"
                      className="text-[#7E8B85] hover:text-[#E4E8E6] cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <p className="mt-1.5 leading-relaxed">
                    {!notifSupported
                      ? 'System notifications are not available here. You will still see in-app alerts and hear the completion chime.'
                      : platformRuntime.isDesktop
                        ? 'Notifications are blocked in your OS notification settings. In-app alerts and the completion chime will still notify you.'
                        : platformRuntime.isAndroid
                          ? 'Notifications are blocked in your device app settings. In-app alerts and the completion chime will still notify you.'
                          : 'Notifications are blocked in your browser site settings. In-app alerts and the completion chime will still notify you.'}
                  </p>
                </div>
              ) : null}
            </div>
          </div>

          {/* Bottom-right: Daily Session Dots + Stats Trigger */}
          <button
            type="button"
            onClick={toggleStats}
            data-testid="focused-today-total"
            aria-pressed={statsOpen}
            className={cn(
              'inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs tabular-nums transition-colors cursor-pointer',
              statsOpen
                ? 'border-[#8FB580]/60 bg-[#8FB580]/12 text-[#E4E8E6]'
                : 'border-[#232E29] bg-[#0D1210] text-[#7E8B85] hover:border-[#8FB580]/50 hover:text-[#E4E8E6]',
            )}
          >
            {dotCount > 0 ? (
              <span className="flex items-center gap-1" aria-hidden="true">
                {Array.from({ length: dotCount }, (_, i) => (
                  <span
                    key={i}
                    className="h-1.5 w-1.5 rounded-full bg-[#8FB580]"
                  />
                ))}
                {extraDots > 0 ? (
                  <span className="text-[10px] text-[#8FB580]">+{extraDots}</span>
                ) : null}
              </span>
            ) : null}
            <span>{focusedTodayLabel} today</span>
            <span className="text-[#8FB580]">Stats →</span>
          </button>
        </footer>
      </div>

      <FocusStatsDrawer
        open={statsOpen}
        sessions={sessions}
        tasks={tasks}
        onDeleteSession={deleteSession}
      />

      <FocusShieldModal
        open={shieldModalOpen}
        onClose={() => setShieldModalOpen(false)}
        preset={shieldPreset}
        strictLockIn={strictLockIn}
        osBlockingEnabled={osBlockingEnabled}
        blockerSupported={blockerSupported}
        blockerPermission={blockerPermission}
        blocklistItems={blocklistItems}
        onSelectPreset={setShieldPreset}
        onToggleStrictLockIn={setStrictLockIn}
        onToggleOsBlocking={setOsBlockingEnabled}
        onRequestBlockerPermission={handleEnableBlockingPermissions}
        onAddBlockItem={addBlocklistItem}
        onToggleBlockItem={toggleBlocklistItem}
        onRemoveBlockItem={removeBlocklistItem}
        onApplyBlocklistPreset={applyBlocklistPreset}
      />

      <StrictExitGateModal
        open={strictExitOpen}
        onCancel={() => setStrictExitOpen(false)}
        onConfirmExit={handleConfirmStrictExit}
      />

      {inAppToast ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="focus-in-app-toast"
          className={cn(
            'fixed right-4 bottom-20 z-50 flex max-w-xs items-start gap-2.5 rounded-2xl border bg-[#151C19] px-3.5 py-2.5 text-xs text-[#E4E8E6] shadow-2xl sm:bottom-6',
            isBreak ? 'border-[#D4846A]/50' : 'border-[#8FB580]/50',
          )}
        >
          <Bell
            className={cn(
              'mt-0.5 h-3.5 w-3.5 shrink-0',
              isBreak ? 'text-[#D4846A]' : 'text-[#8FB580]',
            )}
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <p className="font-medium text-[#E4E8E6]">{inAppToast.title}</p>
            <p className="mt-0.5 text-[11px] text-[#7E8B85]">{inAppToast.body}</p>
          </div>
          <button
            type="button"
            onClick={() => setInAppToast(null)}
            aria-label="Dismiss alert"
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[#7E8B85] transition-colors hover:text-[#E4E8E6] cursor-pointer"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
