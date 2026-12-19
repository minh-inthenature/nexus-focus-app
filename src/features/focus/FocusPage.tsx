import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  BarChart2,
  Check,
  ChevronDown,
  CloudRain,
  Coffee,
  EyeOff,
  Maximize2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Star,
  Trees,
  VolumeX,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { getTodayDateKey } from '@/features/calendar/utils/calendarDateUtils';
import { useTasksStore } from '@/features/tasks/stores/useTasksStore';
import {
  formatDurationLabel,
  getTodayDateString,
  isTaskDueToday,
  isTaskOverdue,
} from '@/features/tasks/utils/taskFilters';
import { useFocusAudio } from '@/hooks/useFocusAudio';
import { cn } from '@/utils/cn';
import { notify } from '@/utils/notifications';
import { FocusStatsDrawer } from './components/FocusStatsDrawer';
import { useFocusStore } from './stores/useFocusStore';
import type { FocusSoundscape } from './utils/focusAudio';
import {
  BREAK_PRESET_MINUTES,
  computeRingProgress,
  FOCUS_PRESET_MINUTES,
  formatEstimatedEndTime,
  formatFocusClock,
  formatFocusedToday,
  getTodaySessionStats,
  sortFocusTasks,
} from './utils/focusUtils';

const STATS_OPEN_STORAGE_KEY = 'nexus:focus-insights-open';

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

/**
 * Editorial Focus Room: calm Deep Forest Charcoal instrument with precision
 * minute-tick SVG dial, Focus/Break modes, Zen auto-dimming, offline ambient
 * soundscape equalizer, and zero-dependency Focus Insights.
 */
export function FocusPage() {
  const navigate = useNavigate();

  const tasks = useTasksStore((s) => s.tasks);
  const tasksInitialized = useTasksStore((s) => s.initialized);
  const initializeTasks = useTasksStore((s) => s.initialize);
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
    lastCompletedSession,
    lastCompletedPhase,
    initialize: initializeFocus,
    selectTask,
    setPhase,
    startBreak,
    setPresetMinutes,
    setStopwatchMode,
    toggleRunning,
    syncClock,
    reset,
    finishSession,
    extendSession,
    dismissCompletion,
    deleteSession,
  } = useFocusStore();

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

  const [taskMenuOpen, setTaskMenuOpen] = useState(false);
  const [soundMenuOpen, setSoundMenuOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState<boolean>(loadStatsOpen);
  const toggleStats = () => {
    setStatsOpen((prev) => {
      const next = !prev;
      saveStatsOpen(next);
      return next;
    });
  };
  const [zenMode, setZenMode] = useState(false);
  const [autoDimmed, setAutoDimmed] = useState(false);
  const [completingTask, setCompletingTask] = useState(false);
  const taskMenuRef = useRef<HTMLDivElement | null>(null);
  const soundMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!initialized) void initializeFocus();
    if (!tasksInitialized) void initializeTasks();
  }, [initialized, initializeFocus, tasksInitialized, initializeTasks]);

  // Recalculate timestamp delta immediately when returning to the tab
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncClock();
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
    if (!taskMenuOpen && !soundMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (taskMenuOpen && taskMenuRef.current && !taskMenuRef.current.contains(target)) {
        setTaskMenuOpen(false);
      }
      if (soundMenuOpen && soundMenuRef.current && !soundMenuRef.current.contains(target)) {
        setSoundMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setTaskMenuOpen(false);
        setSoundMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [taskMenuOpen, soundMenuOpen]);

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

  const isRunning = status === 'running';
  const isBreak = phase === 'break';
  const isIdleOrCompleted = status === 'idle' || status === 'completed';
  const zenActive =
    (zenMode || autoDimmed) && !taskMenuOpen && !soundMenuOpen && !statsOpen;
  const chromeFadeClass = cn(
    'transition-opacity duration-500',
    zenActive
      ? 'opacity-25 hover:opacity-100 focus-within:opacity-100'
      : 'opacity-100',
  );

  const accentHex = isBreak ? '#D4846A' : '#6E9E88';
  const showCustomTaskDuration =
    !isBreak &&
    linkedTask?.durationMinutes &&
    linkedTask.durationMinutes > 0 &&
    !FOCUS_PRESET_MINUTES.includes(
      linkedTask.durationMinutes as (typeof FOCUS_PRESET_MINUTES)[number],
    );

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

  return (
    <div
      className="flex h-full w-full overflow-hidden bg-[#111614] text-[#E4E8E6] font-['Plus_Jakarta_Sans','Inter',sans-serif]"
      data-testid="focus-page"
    >
      <div className="flex h-full min-w-0 flex-1 flex-col items-center justify-between overflow-y-auto px-6 py-6">
      {/* 1. Top Bar: Task Selector Pill + Zen & Insights Toggles */}
      <header
        className={cn(
          'flex w-full max-w-2xl shrink-0 items-center justify-between gap-3 pt-1',
          chromeFadeClass,
        )}
      >
        <div className="hidden w-16 sm:block" aria-hidden="true" />

        <div className="relative min-w-0 flex-1 max-w-xs sm:max-w-sm" ref={taskMenuRef}>
          <button
            type="button"
            onClick={() => setTaskMenuOpen((prev) => !prev)}
            aria-expanded={taskMenuOpen}
            aria-haspopup="listbox"
            className="flex w-full items-center justify-between gap-2.5 rounded-full border border-[#1E2623] bg-[#0D1210] px-4 py-2 text-xs transition-colors hover:border-[#2C3732] cursor-pointer"
          >
            <span className="flex min-w-0 items-center gap-2">
              <span
                className={cn(
                  'h-1.5 w-1.5 shrink-0 rounded-full',
                  isRunning
                    ? isBreak
                      ? 'bg-[#D4846A]'
                      : 'bg-[#6E9E88]'
                    : activeTitle
                      ? 'bg-[#D4846A]'
                      : 'bg-[#7E8B85]/50',
                )}
                aria-hidden="true"
              />
              <span className="truncate text-[#E4E8E6]">
                {activeTitle ? (
                  <>
                    <span className="text-[#7E8B85]">Task: </span>
                    <span className="font-medium">{activeTitle}</span>
                  </>
                ) : (
                  <span className="text-[#7E8B85]">Select a task...</span>
                )}
              </span>
            </span>
            <ChevronDown
              className={cn(
                'h-3.5 w-3.5 shrink-0 text-[#7E8B85] transition-transform',
                taskMenuOpen && 'rotate-180',
              )}
              aria-hidden="true"
            />
          </button>

          {taskMenuOpen ? (
            <div
              role="listbox"
              aria-label="Choose a task to focus on"
              className="absolute left-0 right-0 top-11 z-30 max-h-72 overflow-y-auto rounded-xl border border-[#1E2623] bg-[#0D1210] p-1.5"
            >
              {activeTitle ? (
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  onClick={() => {
                    selectTask(null);
                    setTaskMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[#7E8B85] transition-colors hover:bg-[#161D1A] hover:text-[#E4E8E6] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Clear linked task (free focus)</span>
                </button>
              ) : null}

              {sortedTasks.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-[#7E8B85]">
                  No active tasks found.
                </div>
              ) : (
                sortedTasks.map((task) => {
                  const isSelected = task.id === linkedTaskId;
                  const isToday =
                    isTaskOverdue(task, todayTaskDate) ||
                    isTaskDueToday(task, todayTaskDate);
                  const durLabel = formatDurationLabel(task.durationMinutes);
                  return (
                    <button
                      key={task.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => {
                        selectTask(task);
                        setTaskMenuOpen(false);
                      }}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors cursor-pointer',
                        isSelected
                          ? 'bg-[#18221E] text-[#E4E8E6]'
                          : 'text-[#E4E8E6] hover:bg-[#161D1A]',
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {task.isStarred ? (
                          <Star
                            className="h-3 w-3 shrink-0 fill-[#D4846A] text-[#D4846A]"
                            aria-hidden="true"
                          />
                        ) : (
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#6E9E88]/60"
                            aria-hidden="true"
                          />
                        )}
                        <span className="truncate font-medium">{task.title}</span>
                      </span>

                      <span className="flex shrink-0 items-center gap-1.5 text-[10px] text-[#7E8B85] tabular-nums">
                        {isToday ? (
                          <span className="text-[#D4846A]">Today</span>
                        ) : null}
                        {durLabel ? (
                          <span className="rounded border border-[#1E2623] px-1.5 py-0.5">
                            {durLabel}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          ) : null}
        </div>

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
                ? 'border-[#6E9E88]/60 bg-[#6E9E88]/10 text-[#E4E8E6]'
                : 'border-[#1E2623] bg-[#0D1210] text-[#7E8B85] hover:text-[#E4E8E6]',
            )}
          >
            {zenMode ? (
              <EyeOff className="h-3.5 w-3.5 text-[#6E9E88]" aria-hidden="true" />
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
                ? 'border-[#6E9E88]/60 bg-[#6E9E88]/10 text-[#E4E8E6]'
                : 'border-[#1E2623] bg-[#0D1210] text-[#7E8B85] hover:border-[#2C3732] hover:text-[#E4E8E6]',
            )}
          >
            <BarChart2 className={cn('h-3.5 w-3.5', statsOpen && 'text-[#6E9E88]')} aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* 2 & 3. Editorial Task Header + Precision SVG Dial + Presets + Controls */}
      <main className="my-auto flex w-full max-w-lg flex-col items-center justify-center py-4">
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
          {/* Faint radial ambient glow ONLY while running */}
          {isRunning ? (
            <div
              aria-hidden="true"
              className="nexus-focus-breathe pointer-events-none absolute -inset-4 rounded-full"
              style={{
                background: isBreak
                  ? 'radial-gradient(circle, rgba(212, 132, 106, 0.06) 0%, rgba(212, 132, 106, 0) 68%)'
                  : 'radial-gradient(circle, rgba(110, 158, 136, 0.06) 0%, rgba(110, 158, 136, 0) 68%)',
              }}
            />
          ) : null}

          <svg
            viewBox="0 0 280 280"
            className="relative h-full w-full"
            aria-hidden="true"
          >
            {/* Perimeter minute tick marks */}
            <g>
              {DIAL_TICKS.map((tick) => (
                <line
                  key={tick.index}
                  x1={tick.x1}
                  y1={tick.y1}
                  x2={tick.x2}
                  y2={tick.y2}
                  stroke={tick.isMajor ? '#2C3732' : '#1E2623'}
                  strokeWidth={tick.isMajor ? '1.25' : '0.85'}
                  strokeLinecap="round"
                />
              ))}
            </g>

            {/* Base ring + animated progress arc */}
            <g transform="rotate(-90 140 140)">
              <circle
                cx={DIAL_CENTER}
                cy={DIAL_CENTER}
                r={RING_RADIUS}
                fill="none"
                stroke="#1E2623"
                strokeWidth="2"
              />
              <circle
                cx={DIAL_CENTER}
                cy={DIAL_CENTER}
                r={RING_RADIUS}
                fill="none"
                stroke={accentHex}
                strokeWidth="2.25"
                strokeLinecap="round"
                strokeDasharray={RING_CIRCUMFERENCE}
                strokeDashoffset={strokeDashoffset}
                className="transition-[stroke-dashoffset,stroke] duration-300 ease-out"
              />
            </g>
          </svg>

          {/* Clean Inside-the-Ring Readout */}
          <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
            <span
              data-testid="focus-phase-label"
              className="mb-1.5 text-[11px] font-medium uppercase tracking-[0.22em] text-[#7E8B85]"
            >
              {isBreak ? 'BREAK' : 'FOCUS'}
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
                <span>Paused</span>
              ) : null}
            </div>
          </div>
        </div>

        {/* Focus | Break Switch + Presets Below the Ring */}
        <div
          className={cn(
            'mt-5 flex flex-col items-center gap-2.5 transition-all duration-300',
            isRunning
              ? 'pointer-events-none opacity-0 -translate-y-1 max-h-0 overflow-hidden mt-0'
              : cn('max-h-40 opacity-100 translate-y-0', chromeFadeClass),
          )}
        >
          {/* Focus | Break segmented switch */}
          <div
            role="tablist"
            aria-label="Timer mode"
            className="inline-flex items-center rounded-full border border-[#1E2623] bg-[#0D1210] p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={!isBreak}
              disabled={!isIdleOrCompleted}
              onClick={() => setPhase('focus')}
              data-testid="focus-mode-tab"
              className={cn(
                'rounded-full px-3 py-1 text-[11px] font-medium transition-colors cursor-pointer disabled:cursor-default',
                !isBreak
                  ? 'bg-[#18221E] text-[#E4E8E6]'
                  : 'text-[#7E8B85] hover:text-[#E4E8E6]',
              )}
            >
              Focus
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isBreak}
              disabled={!isIdleOrCompleted}
              onClick={() => setPhase('break')}
              data-testid="break-mode-tab"
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-medium transition-colors cursor-pointer disabled:cursor-default',
                isBreak
                  ? 'bg-[#261B18] text-[#D4846A]'
                  : 'text-[#7E8B85] hover:text-[#E4E8E6]',
              )}
            >
              <Coffee className="h-3 w-3" aria-hidden="true" />
              <span>Break</span>
            </button>
          </div>

          {/* Duration presets */}
          {isIdleOrCompleted ? (
            <div
              className="flex flex-wrap items-center justify-center gap-1"
              role="group"
              aria-label="Duration presets"
            >
              {isBreak ? (
                BREAK_PRESET_MINUTES.map((mins) => {
                  const selected =
                    mode === 'countdown' && targetMinutes === mins;
                  return (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => setPresetMinutes(mins)}
                      className={cn(
                        'rounded-full border px-2.5 py-0.5 text-[11px] font-medium tabular-nums transition-colors cursor-pointer',
                        selected
                          ? 'border-[#D4846A] bg-[#D4846A]/15 text-[#E4E8E6]'
                          : 'border-transparent text-[#7E8B85] hover:border-[#1E2623] hover:text-[#E4E8E6]',
                      )}
                    >
                      {mins}m
                    </button>
                  );
                })
              ) : (
                <>
                  {showCustomTaskDuration && linkedTask?.durationMinutes ? (
                    <button
                      type="button"
                      onClick={() =>
                        setPresetMinutes(linkedTask.durationMinutes!)
                      }
                      className={cn(
                        'rounded-full border px-2.5 py-0.5 text-[11px] font-medium tabular-nums transition-colors cursor-pointer',
                        mode === 'countdown' &&
                          targetMinutes === linkedTask.durationMinutes
                          ? 'border-[#6E9E88] bg-[#6E9E88]/15 text-[#E4E8E6]'
                          : 'border-[#1E2623] text-[#7E8B85] hover:text-[#E4E8E6]',
                      )}
                    >
                      {linkedTask.durationMinutes}m
                    </button>
                  ) : null}

                  {FOCUS_PRESET_MINUTES.map((mins) => {
                    const selected =
                      mode === 'countdown' && targetMinutes === mins;
                    return (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => setPresetMinutes(mins)}
                        className={cn(
                          'rounded-full border px-2.5 py-0.5 text-[11px] font-medium tabular-nums transition-colors cursor-pointer',
                          selected
                            ? 'border-[#6E9E88] bg-[#6E9E88]/15 text-[#E4E8E6]'
                            : 'border-transparent text-[#7E8B85] hover:border-[#1E2623] hover:text-[#E4E8E6]',
                        )}
                      >
                        {mins}m
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    onClick={setStopwatchMode}
                    className={cn(
                      'rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer',
                      mode === 'stopwatch'
                        ? 'border-[#6E9E88] bg-[#6E9E88]/15 text-[#E4E8E6]'
                        : 'border-transparent text-[#7E8B85] hover:border-[#1E2623] hover:text-[#E4E8E6]',
                    )}
                  >
                    Stopwatch
                  </button>
                </>
              )}
            </div>
          ) : null}
        </div>

        {/* Transport Controls or Gentle Completion Sheet */}
        {status === 'completed' ? (
          <div
            className="mt-6 w-full max-w-sm rounded-xl border border-[#1E2623] bg-[#0D1210] p-4 text-center"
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
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#6E9E88] px-4 py-2 text-xs font-medium text-[#0A0E0C] transition-opacity hover:opacity-90 cursor-pointer"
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
                  <span className="text-[#6E9E88] tabular-nums">
                    {lastCompletedSession?.durationMinutes ?? targetMinutes}m
                  </span>
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => startBreak(5)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#D4846A]/50 bg-[#D4846A]/10 px-3.5 py-2 text-xs font-medium text-[#D4846A] transition-colors hover:bg-[#D4846A]/20 cursor-pointer"
                  >
                    <Coffee className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Take 5m Break</span>
                  </button>

                  {linkedTask && linkedTask.status !== 'done' ? (
                    <button
                      type="button"
                      disabled={completingTask}
                      onClick={() => void handleMarkTaskComplete()}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#6E9E88] px-4 py-2 text-xs font-medium text-[#0A0E0C] transition-opacity hover:opacity-90 disabled:opacity-60 cursor-pointer"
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
                    className="inline-flex items-center gap-1 rounded-full border border-[#1E2623] bg-[#111614] px-3.5 py-2 text-xs font-medium text-[#E4E8E6] transition-colors hover:border-[#2C3732] cursor-pointer"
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
          <div className="mt-6 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={reset}
              disabled={status === 'idle' && elapsedMs === 0}
              title="Reset timer"
              aria-label="Reset timer"
              className="flex h-10 w-10 items-center justify-center rounded-full border border-[#1E2623] bg-[#0D1210] text-[#7E8B85] transition-colors hover:border-[#2C3732] hover:text-[#E4E8E6] disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={toggleRunning}
              className={cn(
                'inline-flex h-10 min-w-[116px] items-center justify-center gap-2 rounded-full px-6 text-sm font-medium text-[#0A0E0C] transition-opacity hover:opacity-90 cursor-pointer',
                isRunning
                  ? 'bg-[#D4846A]'
                  : isBreak
                    ? 'bg-[#D4846A]'
                    : 'bg-[#6E9E88]',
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
                  <span>{status === 'paused' ? 'Resume' : 'Start'}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => void finishSession()}
              disabled={status === 'idle'}
              title={isBreak ? 'Finish break' : 'Finish and save session'}
              aria-label="Finish session"
              className="flex h-10 w-10 items-center justify-center rounded-full border border-[#1E2623] bg-[#0D1210] text-[#7E8B85] transition-colors hover:border-[#6E9E88]/60 hover:text-[#6E9E88] disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
            >
              <Check className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}
      </main>

      {/* 4. Quiet Footer Bar */}
      <footer
        className={cn(
          'flex w-full max-w-2xl shrink-0 items-center justify-between gap-3 border-t border-[#1E2623] pt-4 text-xs text-[#7E8B85]',
          chromeFadeClass,
        )}
      >
        {/* Bottom-left: Ambient Sound Pill + 3-bar Equalizer */}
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
                ? 'border-[#6E9E88]/60 bg-[#6E9E88]/10 text-[#E4E8E6]'
                : 'border-[#1E2623] bg-[#0D1210] text-[#7E8B85] hover:text-[#E4E8E6]',
            )}
          >
            {soundscape === 'off' || muted ? (
              <VolumeX className="h-3.5 w-3.5 text-[#7E8B85]" aria-hidden="true" />
            ) : soundscape === 'rain' ? (
              <CloudRain className="h-3.5 w-3.5 text-[#6E9E88]" aria-hidden="true" />
            ) : soundscape === 'forest' ? (
              <Trees className="h-3.5 w-3.5 text-[#6E9E88]" aria-hidden="true" />
            ) : (
              <AudioLines className="h-3.5 w-3.5 text-[#6E9E88]" aria-hidden="true" />
            )}
            <span>
              {soundscape === 'off'
                ? 'Sound'
                : muted
                  ? 'Muted'
                  : SOUNDSCAPE_OPTIONS.find((opt) => opt.id === soundscape)?.pillLabel ?? 'Sound'}
            </span>
            {soundscape !== 'off' && !muted ? (
              <span
                className="flex h-3 items-end gap-[2px]"
                aria-hidden="true"
                data-testid="focus-sound-equalizer"
              >
                <span
                  className="nexus-eq-bar h-2.5 w-[2px] rounded-full bg-[#6E9E88]"
                  style={{ animationDelay: '0ms' }}
                />
                <span
                  className="nexus-eq-bar h-3 w-[2px] rounded-full bg-[#6E9E88]"
                  style={{ animationDelay: '220ms' }}
                />
                <span
                  className="nexus-eq-bar h-2 w-[2px] rounded-full bg-[#6E9E88]"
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
              className="absolute bottom-11 left-0 z-30 w-64 max-w-[calc(100vw-2rem)] rounded-xl border border-[#1E2623] bg-[#0D1210] p-3"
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
                          ? 'border-[#6E9E88] bg-[#6E9E88]/15 text-[#E4E8E6]'
                          : 'border-[#1E2623] bg-[#111614] text-[#7E8B85] hover:text-[#E4E8E6]',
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
                  className="h-1.5 w-full cursor-pointer accent-[#6E9E88]"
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
                      ? 'border-[#6E9E88] bg-[#6E9E88]'
                      : 'border-[#1E2623] bg-[#111614]',
                  )}
                >
                  <span
                    className={cn(
                      'inline-block h-2.5 w-2.5 rounded-full transition-transform',
                      stopSoundOnEnd
                        ? 'translate-x-3.5 bg-[#0A0E0C]'
                        : 'translate-x-0.5 bg-[#7E8B85]',
                    )}
                  />
                </button>
              </div>
            </div>
          ) : null}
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
              ? 'border-[#6E9E88]/60 bg-[#6E9E88]/10 text-[#E4E8E6]'
              : 'border-[#1E2623] bg-[#0D1210] text-[#7E8B85] hover:border-[#6E9E88]/50 hover:text-[#E4E8E6]',
          )}
        >
          {dotCount > 0 ? (
            <span className="flex items-center gap-1" aria-hidden="true">
              {Array.from({ length: dotCount }, (_, i) => (
                <span
                  key={i}
                  className="h-1.5 w-1.5 rounded-full bg-[#6E9E88]"
                />
              ))}
              {extraDots > 0 ? (
                <span className="text-[10px] text-[#6E9E88]">+{extraDots}</span>
              ) : null}
            </span>
          ) : null}
          <span>{focusedTodayLabel} today</span>
          <span className="text-[#6E9E88]">Stats →</span>
        </button>
      </footer>
      </div>

      <FocusStatsDrawer
        open={statsOpen}
        sessions={sessions}
        tasks={tasks}
        onDeleteSession={deleteSession}
      />
    </div>
  );
}
