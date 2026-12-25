import { formatLocalDateKey } from '@/features/calendar/utils/calendarDateUtils';
import {
  isTaskDueToday,
  isTaskInBacklog,
  isTaskOverdue,
} from '@/features/tasks/utils/taskFilters';
import type { FocusSessionRecord, TaskPriority, TaskRecord } from '@/services';

export const FOCUS_PRESET_MINUTES = [25, 45, 60, 90] as const;
export const BREAK_PRESET_MINUTES = [5, 10, 15] as const;

export const FREEDOM_DURATION_PRESETS: ReadonlyArray<{
  readonly minutes: number;
  readonly label: string;
}> = [
  { minutes: 15, label: '15 MIN' },
  { minutes: 25, label: '25 MIN' },
  { minutes: 45, label: '45 MIN' },
  { minutes: 60, label: '1 HR' },
  { minutes: 120, label: '2 HRS' },
];

export const FREEDOM_BREAK_PRESETS: ReadonlyArray<{
  readonly minutes: number;
  readonly label: string;
}> = [
  { minutes: 5, label: '5 MIN' },
  { minutes: 10, label: '10 MIN' },
  { minutes: 15, label: '15 MIN' },
];

/**
 * Parses a 24-hour `HH:MM` string and returns the delta in minutes from `now`
 * (wrapping to the next day when `target <= now`), clamped to `1..480`.
 * Returns `null` when the input is not a valid `HH:MM` time.
 */
export function computeMinutesUntilTime(
  timeHHMM: string,
  now: Date = new Date(),
): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timeHHMM.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const target = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    hours,
    minutes,
    0,
    0,
  );
  if (target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + 1);
  }
  const diffMinutes = Math.round((target.getTime() - now.getTime()) / 60_000);
  return Math.max(1, Math.min(480, diffMinutes));
}

/**
 * Formats `now + durationMinutes` as a 24-hour `HH:MM` value suitable for
 * `<input type="time">`.
 */
export function formatDefaultEndTimeInput(
  durationMinutes: number,
  now: Date = new Date(),
): string {
  const safeMins = Math.max(1, Math.round(durationMinutes));
  const target = new Date(now.getTime() + safeMins * 60_000);
  return `${String(target.getHours()).padStart(2, '0')}:${String(target.getMinutes()).padStart(2, '0')}`;
}

export type FocusMode = 'countdown' | 'stopwatch';
export type FocusPhase = 'focus' | 'break';

/**
 * Formats milliseconds into a clean tabular clock string (`MM:SS`, or `H:MM:SS`
 * when total minutes reach 100 or higher).
 */
export function formatFocusClock(
  ms: number,
  rounding: 'floor' | 'ceil' = 'floor',
): string {
  const safeMs = Math.max(0, ms);
  const totalSeconds =
    rounding === 'ceil'
      ? Math.ceil(safeMs / 1000)
      : Math.floor(safeMs / 1000);

  const totalMinutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  if (totalMinutes >= 100) {
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }

  return `${String(totalMinutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Formats integer minutes into compact duration text (e.g., `0m`, `45m`, `1h 30m`).
 */
export function formatDurationCompact(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  if (safe <= 0) return '0m';
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

/**
 * Formats an estimated local finish time (e.g. `10:52 PM`) for an active countdown.
 */
export function formatEstimatedEndTime(
  remainingMs: number,
  now: Date = new Date(),
): string {
  const target = new Date(now.getTime() + Math.max(0, remainingMs));
  return target.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}

/**
 * Computes today's completed focus minutes and session count.
 */
export function getTodaySessionStats(
  sessions: readonly FocusSessionRecord[],
  todayKey: string,
): { totalMinutes: number; sessionCount: number } {
  let totalMinutes = 0;
  let sessionCount = 0;

  for (const session of sessions) {
    const parsed = new Date(session.completedAt);
    if (Number.isNaN(parsed.getTime())) continue;
    if (formatLocalDateKey(parsed) === todayKey) {
      totalMinutes += Math.max(0, Math.round(session.durationMinutes));
      sessionCount += 1;
    }
  }

  return { totalMinutes, sessionCount };
}

/**
 * Formats compact total focus duration for today (e.g., `0m`, `45m`, `1h 30m`).
 */
export function formatFocusedToday(
  sessions: readonly FocusSessionRecord[],
  todayKey: string,
): string {
  return formatDurationCompact(getTodaySessionStats(sessions, todayKey).totalMinutes);
}

const PRIORITY_WEIGHT: Record<TaskPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

function getFocusTaskTier(task: TaskRecord, todayDateKey: string): number {
  if (task.isStarred) return 0;
  if (
    !isTaskInBacklog(task) &&
    (isTaskOverdue(task, todayDateKey) || isTaskDueToday(task, todayDateKey))
  ) {
    return 1;
  }
  if (!isTaskInBacklog(task)) return 2;
  return 3;
}

/**
 * Sorts incomplete tasks for the Focus task selector, surfacing Starred and
 * Today/Overdue tasks first, followed by remaining active and backlog tasks.
 */
export function sortFocusTasks(
  tasks: readonly TaskRecord[],
  todayDateKey: string,
): TaskRecord[] {
  return tasks
    .filter((task) => !task.deletedAt && task.status !== 'done')
    .sort((a, b) => {
      const tierDiff =
        getFocusTaskTier(a, todayDateKey) - getFocusTaskTier(b, todayDateKey);
      if (tierDiff !== 0) return tierDiff;

      const prioDiff = PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority];
      if (prioDiff !== 0) return prioDiff;

      const dueA = a.dueDate ?? '9999-12-31';
      const dueB = b.dueDate ?? '9999-12-31';
      if (dueA !== dueB) return dueA.localeCompare(dueB);

      return b.updatedAt.localeCompare(a.updatedAt);
    });
}

/**
 * Computes normalized SVG progress (`0..1`) for the hairline timer ring.
 */
export function computeRingProgress(
  mode: FocusMode,
  elapsedMs: number,
  targetMinutes: number,
): number {
  const safeElapsed = Math.max(0, elapsedMs);
  if (mode === 'stopwatch') {
    const cycleMs = 60 * 60_000;
    if (safeElapsed === 0) return 0;
    return Math.max(0, Math.min(1, (safeElapsed % cycleMs) / cycleMs));
  }
  const totalMs = Math.max(1, targetMinutes * 60_000);
  return Math.max(0, Math.min(1, safeElapsed / totalMs));
}

function aggregateMinutesByDate(
  sessions: readonly FocusSessionRecord[],
): {
  byDate: Map<string, { minutes: number; count: number }>;
  totalMinutes: number;
  totalCount: number;
} {
  const byDate = new Map<string, { minutes: number; count: number }>();
  let totalMinutes = 0;
  let totalCount = 0;

  for (const session of sessions) {
    const parsed = new Date(session.completedAt);
    if (Number.isNaN(parsed.getTime())) continue;
    const key = formatLocalDateKey(parsed);
    const mins = Math.max(0, Math.round(session.durationMinutes));
    const current = byDate.get(key);
    if (current) {
      current.minutes += mins;
      current.count += 1;
    } else {
      byDate.set(key, { minutes: mins, count: 1 });
    }
    totalMinutes += mins;
    totalCount += 1;
  }

  return { byDate, totalMinutes, totalCount };
}

function addLocalDays(base: Date, deltaDays: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + deltaDays);
}

/**
 * Computes summary metrics for Focus Insights (today, 7-day week, streak, average).
 */
export function computeFocusSummary(
  sessions: readonly FocusSessionRecord[],
  today: Date = new Date(),
): {
  todayMinutes: number;
  todaySessions: number;
  weekMinutes: number;
  streakDays: number;
  avgSessionMinutes: number;
} {
  const { byDate, totalMinutes, totalCount } = aggregateMinutesByDate(sessions);
  const todayKey = formatLocalDateKey(today);
  const todayBucket = byDate.get(todayKey);

  let weekMinutes = 0;
  for (let i = 0; i < 7; i += 1) {
    const key = formatLocalDateKey(addLocalDays(today, -i));
    weekMinutes += byDate.get(key)?.minutes ?? 0;
  }

  let streakDays = 0;
  const startOffset = (todayBucket?.count ?? 0) > 0 ? 0 : 1;
  for (let offset = startOffset; offset < 3650; offset += 1) {
    const key = formatLocalDateKey(addLocalDays(today, -offset));
    if ((byDate.get(key)?.count ?? 0) > 0) {
      streakDays += 1;
    } else {
      break;
    }
  }

  return {
    todayMinutes: todayBucket?.minutes ?? 0,
    todaySessions: todayBucket?.count ?? 0,
    weekMinutes,
    streakDays,
    avgSessionMinutes: totalCount > 0 ? Math.round(totalMinutes / totalCount) : 0,
  };
}

/**
 * Returns daily focus minutes for the last 7 local days (oldest → today).
 */
export function computeLast7DaysFocus(
  sessions: readonly FocusSessionRecord[],
  today: Date = new Date(),
): Array<{
  dateKey: string;
  label: string;
  shortLabel: string;
  minutes: number;
  sessionCount: number;
}> {
  const { byDate } = aggregateMinutesByDate(sessions);
  const result: Array<{
    dateKey: string;
    label: string;
    shortLabel: string;
    minutes: number;
    sessionCount: number;
  }> = [];

  for (let i = 6; i >= 0; i -= 1) {
    const day = addLocalDays(today, -i);
    const dateKey = formatLocalDateKey(day);
    const bucket = byDate.get(dateKey);
    result.push({
      dateKey,
      shortLabel: day.toLocaleDateString([], { weekday: 'short' }),
      label: day.toLocaleDateString([], {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      }),
      minutes: bucket?.minutes ?? 0,
      sessionCount: bucket?.count ?? 0,
    });
  }

  return result;
}

/**
 * Returns 90 days of consistency cells (oldest → today) with 5 intensity levels.
 */
export function computeHeatmap90Days(
  sessions: readonly FocusSessionRecord[],
  today: Date = new Date(),
): Array<{
  dateKey: string;
  minutes: number;
  intensity: 0 | 1 | 2 | 3 | 4;
}> {
  const { byDate } = aggregateMinutesByDate(sessions);
  const cells: Array<{
    dateKey: string;
    minutes: number;
    intensity: 0 | 1 | 2 | 3 | 4;
  }> = [];

  for (let i = 89; i >= 0; i -= 1) {
    const day = addLocalDays(today, -i);
    const dateKey = formatLocalDateKey(day);
    const minutes = byDate.get(dateKey)?.minutes ?? 0;
    const intensity: 0 | 1 | 2 | 3 | 4 =
      minutes <= 0
        ? 0
        : minutes < 30
          ? 1
          : minutes < 60
            ? 2
            : minutes < 120
              ? 3
              : 4;
    cells.push({ dateKey, minutes, intensity });
  }

  return cells;
}

/**
 * Aggregates focus minutes over the last 7 local days by task group or task title.
 */
export function computeTaskBreakdown(
  sessions: readonly FocusSessionRecord[],
  tasks: readonly TaskRecord[],
  today: Date = new Date(),
): Array<{
  key: string;
  label: string;
  minutes: number;
  percent: number;
}> {
  const weekDateKeys = new Set<string>();
  for (let i = 0; i < 7; i += 1) {
    weekDateKeys.add(formatLocalDateKey(addLocalDays(today, -i)));
  }

  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const buckets = new Map<string, { label: string; minutes: number }>();
  let totalMinutes = 0;

  for (const session of sessions) {
    const parsed = new Date(session.completedAt);
    if (Number.isNaN(parsed.getTime())) continue;
    if (!weekDateKeys.has(formatLocalDateKey(parsed))) continue;

    const mins = Math.max(0, Math.round(session.durationMinutes));
    if (mins <= 0) continue;

    const linkedTask = session.taskId ? taskById.get(session.taskId) : undefined;
    const groupName = linkedTask?.group?.trim();
    const taskTitle = linkedTask?.title?.trim() || session.taskTitle?.trim();

    let key: string;
    let label: string;
    if (groupName) {
      key = `group:${groupName.toLowerCase()}`;
      label = groupName;
    } else if (taskTitle) {
      key = session.taskId ? `task:${session.taskId}` : `title:${taskTitle.toLowerCase()}`;
      label = taskTitle;
    } else {
      key = 'unassigned';
      label = 'Unassigned';
    }

    const existing = buckets.get(key);
    if (existing) {
      existing.minutes += mins;
    } else {
      buckets.set(key, { label, minutes: mins });
    }
    totalMinutes += mins;
  }

  return Array.from(buckets.entries())
    .map(([key, item]) => ({
      key,
      label: item.label,
      minutes: item.minutes,
      percent: totalMinutes > 0 ? Math.round((item.minutes / totalMinutes) * 100) : 0,
    }))
    .sort((a, b) => b.minutes - a.minutes || a.label.localeCompare(b.label));
}
