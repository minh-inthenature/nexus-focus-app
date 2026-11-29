import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Check,
  ChevronDown,
  CloudRain,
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
import { useFocusStore } from './stores/useFocusStore';
import type { FocusSoundscape } from './utils/focusAudio';
import {
  computeRingProgress,
  FOCUS_PRESET_MINUTES,
  formatFocusClock,
  formatFocusedToday,
  sortFocusTasks,
} from './utils/focusUtils';

const RING_RADIUS = 130;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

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
 * Serene, minimalist Focus workspace centered around four quiet elements:
 * active task pill, hairline SVG progress ring, minimal transport controls,
 * and an offline Ambient Sound selector paired with today's focused total.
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
    mode,
    targetMinutes,
    status,
    elapsedMs,
    linkedTaskId,
    linkedTaskTitle,
    lastCompletedSession,
    initialize: initializeFocus,
    selectTask,
    setPresetMinutes,
    setStopwatchMode,
    toggleRunning,
    reset,
    finishSession,
    extendSession,
    dismissCompletion,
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
  const [completingTask, setCompletingTask] = useState(false);
  const taskMenuRef = useRef<HTMLDivElement | null>(null);
  const soundMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!initialized) void initializeFocus();
    if (!tasksInitialized) void initializeTasks();
  }, [initialized, initializeFocus, tasksInitialized, initializeTasks]);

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

  const targetMs = targetMinutes * 60_000;
  const clockMs =
    mode === 'countdown' ? Math.max(0, targetMs - elapsedMs) : elapsedMs;
  const clockLabel = formatFocusClock(
    clockMs,
    mode === 'countdown' ? 'ceil' : 'floor',
  );

  const progress = computeRingProgress(mode, elapsedMs, targetMinutes);
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - progress);

  const isIdleOrCompleted = status === 'idle' || status === 'completed';
  const showCustomTaskDuration =
    linkedTask?.durationMinutes &&
    linkedTask.durationMinutes > 0 &&
    !FOCUS_PRESET_MINUTES.includes(
      linkedTask.durationMinutes as (typeof FOCUS_PRESET_MINUTES)[number],
    );

  const handleMarkTaskComplete = async () => {
    if (!linkedTask) return;
    setCompletingTask(true);
    try {
      await toggleTaskCompleted(linkedTask.id);
      dismissCompletion();
      navigate('/tasks');
    } finally {
      setCompletingTask(false);
    }
  };

  return (
    <div
      className="flex min-h-full w-full flex-col justify-between bg-[#111614] px-4 py-6 text-[#E4E8E6] sm:px-8 sm:py-8 font-['Plus_Jakarta_Sans','Inter',sans-serif]"
      data-testid="focus-page"
    >
      {/* 1. Active Task Pill */}
      <div className="mx-auto flex w-full max-w-md justify-center pt-1">
        <div className="relative w-full max-w-xs sm:max-w-sm" ref={taskMenuRef}>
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
                  status === 'running'
                    ? 'bg-[#6E9E88]'
                    : activeTitle
                      ? 'bg-[#D4846A]'
                      : 'bg-[#7E8B85]/50',
                )}
                aria-hidden="true"
              />
              <span className="truncate text-[#E4E8E6]">
                {activeTitle ? (
                  <>
                    <span className="text-[#7E8B85]">Focusing on: </span>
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
      </div>

      {/* 2 & 3. Centered Timer Ring + Minimal Control Row */}
      <div className="mx-auto my-auto flex w-full max-w-lg flex-col items-center justify-center py-6">
        <div className="relative flex h-64 w-64 items-center justify-center sm:h-72 sm:w-72">
          <svg
            viewBox="0 0 280 280"
            className="h-full w-full -rotate-90"
            aria-hidden="true"
          >
            <circle
              cx="140"
              cy="140"
              r={RING_RADIUS}
              fill="none"
              stroke="#1E2623"
              strokeWidth="2"
            />
            <circle
              cx="140"
              cy="140"
              r={RING_RADIUS}
              fill="none"
              stroke="#6E9E88"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={strokeDashoffset}
              className="transition-[stroke-dashoffset] duration-300 ease-out"
            />
          </svg>

          <div className="absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
            <div
              className="text-5xl font-light tracking-tight text-[#E4E8E6] tabular-nums sm:text-[64px] sm:leading-none"
              data-testid="focus-clock"
            >
              {clockLabel}
            </div>

            {isIdleOrCompleted ? (
              <div
                className="mt-4 flex flex-wrap items-center justify-center gap-1"
                role="group"
                aria-label="Duration presets"
              >
                {showCustomTaskDuration && linkedTask?.durationMinutes ? (
                  <button
                    type="button"
                    onClick={() => setPresetMinutes(linkedTask.durationMinutes!)}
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
              </div>
            ) : (
              <span className="mt-3 text-[11px] tracking-wide text-[#7E8B85] uppercase">
                {mode === 'stopwatch'
                  ? status === 'paused'
                    ? 'Paused'
                    : 'Counting up'
                  : status === 'paused'
                    ? 'Paused'
                    : 'Focusing'}
              </span>
            )}
          </div>
        </div>

        {/* 3. Minimal Control Row or Gentle Completion Sheet */}
        {status === 'completed' ? (
          <div
            className="mt-6 w-full max-w-sm rounded-xl border border-[#1E2623] bg-[#0D1210] p-4 text-center"
            data-testid="focus-completion-sheet"
          >
            <p className="text-xs font-medium text-[#E4E8E6]">
              Session saved ·{' '}
              <span className="text-[#6E9E88] tabular-nums">
                {lastCompletedSession?.durationMinutes ?? targetMinutes}m
              </span>
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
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
                status === 'running' ? 'bg-[#D4846A]' : 'bg-[#6E9E88]',
              )}
            >
              {status === 'running' ? (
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
              title="Finish and save session"
              aria-label="Finish session"
              className="flex h-10 w-10 items-center justify-center rounded-full border border-[#1E2623] bg-[#0D1210] text-[#7E8B85] transition-colors hover:border-[#6E9E88]/60 hover:text-[#6E9E88] disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
            >
              <Check className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {/* 4. Quiet Footer Bar */}
      <footer className="mx-auto flex w-full max-w-2xl items-center justify-between border-t border-[#1E2623] pt-4 text-xs text-[#7E8B85]">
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
            {soundscape !== 'off' && !muted ? (
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#6E9E88]"
                aria-hidden="true"
              />
            ) : null}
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

        <span className="tabular-nums" data-testid="focused-today-total">
          Focused today: {focusedTodayLabel}
        </span>
      </footer>
    </div>
  );
}
