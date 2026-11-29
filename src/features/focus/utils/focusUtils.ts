import { formatLocalDateKey } from '@/features/calendar/utils/calendarDateUtils';
import {
  isTaskDueToday,
  isTaskInBacklog,
  isTaskOverdue,
} from '@/features/tasks/utils/taskFilters';
import type { FocusSessionRecord, TaskPriority, TaskRecord } from '@/services';

export const FOCUS_PRESET_MINUTES = [25, 45, 60, 90] as const;

export type FocusMode = 'countdown' | 'stopwatch';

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
 * Formats compact total focus duration for today (e.g., `0m`, `45m`, `1h 30m`).
 */
export function formatFocusedToday(
  sessions: readonly FocusSessionRecord[],
  todayKey: string,
): string {
  let totalMinutes = 0;

  for (const session of sessions) {
    const parsed = new Date(session.completedAt);
    if (Number.isNaN(parsed.getTime())) continue;
    if (formatLocalDateKey(parsed) === todayKey) {
      totalMinutes += Math.max(0, Math.round(session.durationMinutes));
    }
  }

  if (totalMinutes <= 0) return '0m';
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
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
