import {
  addDays,
  formatLocalDateKey,
  getTodayDateKey,
  parseDateKeyToLocal,
} from '@/features/calendar/utils/calendarDateUtils';
import type {
  HabitAccentColor,
  HabitCategory,
  HabitFrequency,
  HabitLogRecord,
  HabitRecord,
} from '@/services';

export const HABIT_CATEGORIES: readonly HabitCategory[] = [
  'Study',
  'Health',
  'Focus',
  'Personal',
];

/**
 * Collects built-in habit categories alongside any custom categories/tags
 * already used on active or archived habits.
 */
export function getAvailableHabitCategories(
  habits: readonly Pick<HabitRecord, 'category'>[],
): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const preset of HABIT_CATEGORIES) {
    seen.add(preset.toLowerCase());
    ordered.push(preset);
  }
  for (const h of habits) {
    const trimmed = h.category.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      ordered.push(trimmed);
    }
  }
  return ordered;
}

export const HABIT_FREQUENCIES: readonly {
  id: HabitFrequency;
  label: string;
}[] = [
  { id: 'daily', label: 'Daily' },
  { id: 'weekdays', label: 'Weekdays' },
  { id: 'custom_days', label: 'Custom' },
];

export const WEEKDAY_LABELS_MON_FIRST: readonly {
  dayIndex: number;
  label: string;
  shortLabel: string;
}[] = [
  { dayIndex: 1, label: 'Mon', shortLabel: 'M' },
  { dayIndex: 2, label: 'Tue', shortLabel: 'T' },
  { dayIndex: 3, label: 'Wed', shortLabel: 'W' },
  { dayIndex: 4, label: 'Thu', shortLabel: 'T' },
  { dayIndex: 5, label: 'Fri', shortLabel: 'F' },
  { dayIndex: 6, label: 'Sat', shortLabel: 'S' },
  { dayIndex: 0, label: 'Sun', shortLabel: 'S' },
];

export interface HabitAccentMeta {
  readonly id: HabitAccentColor;
  readonly label: string;
  readonly dotClass: string;
  readonly ringClass: string;
  readonly checkedCircleClass: string;
  readonly heatTileClass: string;
  readonly pillClass: string;
}

export const HABIT_ACCENT_OPTIONS: readonly HabitAccentMeta[] = [
  {
    id: 'sage',
    label: 'Sage',
    dotClass: 'bg-[#74a88e]',
    ringClass: 'ring-[#74a88e]/45',
    checkedCircleClass:
      'border-[#74a88e]/65 bg-[#74a88e]/20 text-[#9ad0b5]',
    heatTileClass: 'bg-[#74a88e]/65 border-[#74a88e]/45',
    pillClass: 'border-[#74a88e]/35 bg-[#74a88e]/15 text-[#9ad0b5]',
  },
  {
    id: 'amber',
    label: 'Amber',
    dotClass: 'bg-[#d9a04e]',
    ringClass: 'ring-[#d9a04e]/45',
    checkedCircleClass:
      'border-[#d9a04e]/65 bg-[#d9a04e]/20 text-[#f0c27b]',
    heatTileClass: 'bg-[#d9a04e]/65 border-[#d9a04e]/45',
    pillClass: 'border-[#d9a04e]/35 bg-[#d9a04e]/15 text-[#f0c27b]',
  },
  {
    id: 'blue',
    label: 'Blue',
    dotClass: 'bg-[#5c9cc4]',
    ringClass: 'ring-[#5c9cc4]/45',
    checkedCircleClass:
      'border-[#5c9cc4]/65 bg-[#5c9cc4]/20 text-[#96cae8]',
    heatTileClass: 'bg-[#5c9cc4]/65 border-[#5c9cc4]/45',
    pillClass: 'border-[#5c9cc4]/35 bg-[#5c9cc4]/15 text-[#96cae8]',
  },
  {
    id: 'terracotta',
    label: 'Terracotta',
    dotClass: 'bg-[#d97757]',
    ringClass: 'ring-[#d97757]/45',
    checkedCircleClass:
      'border-[#d97757]/65 bg-[#d97757]/20 text-[#f0a287]',
    heatTileClass: 'bg-[#d97757]/65 border-[#d97757]/45',
    pillClass: 'border-[#d97757]/35 bg-[#d97757]/15 text-[#f0a287]',
  },
  {
    id: 'violet',
    label: 'Violet',
    dotClass: 'bg-[#9480c9]',
    ringClass: 'ring-[#9480c9]/45',
    checkedCircleClass:
      'border-[#9480c9]/65 bg-[#9480c9]/20 text-[#bfb2e6]',
    heatTileClass: 'bg-[#9480c9]/65 border-[#9480c9]/45',
    pillClass: 'border-[#9480c9]/35 bg-[#9480c9]/15 text-[#bfb2e6]',
  },
];

export function getHabitAccentMeta(accent: HabitAccentColor): HabitAccentMeta {
  return (
    HABIT_ACCENT_OPTIONS.find((opt) => opt.id === accent) ??
    HABIT_ACCENT_OPTIONS[0]!
  );
}

/**
 * Returns 7 local `YYYY-MM-DD` keys ordered Monday through Sunday containing `anchorDateKey`.
 */
export function getWeekDateKeys(
  anchorDateKey: string = getTodayDateKey(),
): string[] {
  const anchor = parseDateKeyToLocal(anchorDateKey);
  const dayOfWeek = anchor.getDay();
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const monday = new Date(
    anchor.getFullYear(),
    anchor.getMonth(),
    anchor.getDate() + diffToMonday,
  );
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(
      monday.getFullYear(),
      monday.getMonth(),
      monday.getDate() + i,
    );
    return formatLocalDateKey(d);
  });
}

/**
 * Returns the last 30 local `YYYY-MM-DD` date keys ending on `todayKey` (oldest -> newest).
 */
export function getLast30DateKeys(
  todayKey: string = getTodayDateKey(),
): string[] {
  return Array.from({ length: 30 }, (_, idx) => addDays(todayKey, idx - 29));
}

export function isHabitScheduledOnDate(
  habit: Pick<HabitRecord, 'frequency' | 'targetDays'>,
  dateKey: string,
): boolean {
  const dayIdx = parseDateKeyToLocal(dateKey).getDay();
  if (habit.frequency === 'daily') return true;
  if (habit.frequency === 'weekdays') return dayIdx >= 1 && dayIdx <= 5;
  return habit.targetDays.includes(dayIdx);
}

export function buildHabitCompletedSetMap(
  logs: readonly HabitLogRecord[],
): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const log of logs) {
    let set = map.get(log.habitId);
    if (!set) {
      set = new Set<string>();
      map.set(log.habitId, set);
    }
    set.add(log.completedDate);
  }
  return map;
}

/**
 * Computes consecutive completed scheduled days up to `todayKey`.
 * Leaving `todayKey` unchecked keeps a streak active through yesterday; missing a
 * prior scheduled day breaks the streak, while non-scheduled rest days are skipped.
 */
export function calculateHabitStreak(
  habit: Pick<HabitRecord, 'frequency' | 'targetDays'>,
  completedDates: ReadonlySet<string>,
  todayKey: string = getTodayDateKey(),
): number {
  if (completedDates.size === 0) return 0;
  // AUD-039: Avoid 3,650-day loops when custom_days has no target days configured.
  if (habit.frequency === 'custom_days' && habit.targetDays.length === 0) {
    return completedDates.has(todayKey) ? 1 : 0;
  }

  let streak = 0;
  let cursor = todayKey;

  if (completedDates.has(todayKey)) {
    streak = 1;
    cursor = addDays(todayKey, -1);
  } else {
    cursor = addDays(todayKey, -1);
  }

  for (let steps = 0; steps < 3650; steps += 1) {
    if (completedDates.has(cursor)) {
      streak += 1;
      cursor = addDays(cursor, -1);
      continue;
    }
    if (!isHabitScheduledOnDate(habit, cursor)) {
      cursor = addDays(cursor, -1);
      continue;
    }
    break;
  }

  return streak;
}

/**
 * Computes scheduled completion percentage (`0`–`100`) over the trailing `windowDays` window.
 */
export function calculateHabitCompletionRate(
  habit: Pick<HabitRecord, 'frequency' | 'targetDays'>,
  completedDates: ReadonlySet<string>,
  todayKey: string = getTodayDateKey(),
  windowDays = 30,
): number {
  let scheduledCount = 0;
  let completedCount = 0;

  for (let i = 0; i < windowDays; i += 1) {
    const key = addDays(todayKey, -i);
    if (isHabitScheduledOnDate(habit, key)) {
      scheduledCount += 1;
      if (completedDates.has(key)) {
        completedCount += 1;
      }
    }
  }

  if (scheduledCount === 0) return 0;
  return Math.min(100, Math.round((completedCount / scheduledCount) * 100));
}

export function formatShortHabitWeekRange(weekKeys: readonly string[]): string {
  if (weekKeys.length === 0) return '';
  const first = parseDateKeyToLocal(weekKeys[0]!);
  const last = parseDateKeyToLocal(weekKeys[weekKeys.length - 1]!);
  const startLabel = first.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
  const endLabel = last.toLocaleDateString('en-US', {
    month: first.getMonth() === last.getMonth() ? undefined : 'short',
    day: 'numeric',
  });
  return `${startLabel} – ${endLabel}`;
}

/**
 * Resolves the local `YYYY-MM-DD` creation date key for a habit.
 */
export function getHabitCreatedDateKey(
  habit: Pick<HabitRecord, 'createdAt'>,
  fallbackKey: string = getTodayDateKey(),
): string {
  const parsed = new Date(habit.createdAt);
  if (Number.isNaN(parsed.getTime())) {
    return fallbackKey;
  }
  return formatLocalDateKey(parsed);
}

/**
 * Returns 12 weekly columns (`7` rows Mon–Sun per column, `84` days total)
 * ending on the Monday–Sunday week containing `todayKey`.
 */
export function getTwelveWeekMatrixColumns(
  todayKey: string = getTodayDateKey(),
): string[][] {
  const currentWeek = getWeekDateKeys(todayKey);
  const currentMonday = currentWeek[0]!;
  return Array.from({ length: 12 }, (_, weekIdx) => {
    const offsetWeeks = weekIdx - 11;
    const weekMonday = addDays(currentMonday, offsetWeeks * 7);
    return Array.from({ length: 7 }, (__, dayIdx) =>
      addDays(weekMonday, dayIdx),
    );
  });
}

/**
 * Computes consistency (`completed / max(1, scheduled_days_since_creation)`) so
 * brand-new habits completed on day 1 read `100% (1/1d)` instead of dividing by 30.
 */
export function calculateHabitConsistency(
  habit: Pick<HabitRecord, 'frequency' | 'targetDays' | 'createdAt'>,
  completedDates: ReadonlySet<string>,
  todayKey: string = getTodayDateKey(),
): { completed: number; scheduled: number; percentage: number } {
  const createdKey = getHabitCreatedDateKey(habit, todayKey);
  let earliestKey = createdKey > todayKey ? todayKey : createdKey;

  for (const dateKey of completedDates) {
    if (dateKey <= todayKey && dateKey < earliestKey) {
      earliestKey = dateKey;
    }
  }

  let scheduled = 0;
  let completed = 0;
  let cursor = earliestKey;

  for (let steps = 0; steps < 3650 && cursor <= todayKey; steps += 1) {
    const isScheduled = isHabitScheduledOnDate(habit, cursor);
    const isCompleted = completedDates.has(cursor);
    if (isScheduled) {
      scheduled += 1;
    }
    if (isCompleted) {
      completed += 1;
    }
    cursor = addDays(cursor, 1);
  }

  const denominator = Math.max(1, scheduled);
  const percentage = Math.min(100, Math.round((completed / denominator) * 100));

  return {
    completed,
    scheduled: denominator,
    percentage,
  };
}

/**
 * Computes the longest consecutive scheduled streak from creation (or earliest log)
 * through `todayKey`, preserving active streaks through rest days and pending today.
 */
export function calculateBestHabitStreak(
  habit: Pick<HabitRecord, 'frequency' | 'targetDays' | 'createdAt'>,
  completedDates: ReadonlySet<string>,
  todayKey: string = getTodayDateKey(),
): number {
  if (completedDates.size === 0) return 0;

  let earliestKey = getHabitCreatedDateKey(habit, todayKey);
  for (const dateKey of completedDates) {
    if (dateKey <= todayKey && dateKey < earliestKey) {
      earliestKey = dateKey;
    }
  }

  let best = 0;
  let running = 0;
  let cursor = earliestKey;

  for (let steps = 0; steps < 3650 && cursor <= todayKey; steps += 1) {
    if (completedDates.has(cursor)) {
      running += 1;
      if (running > best) best = running;
    } else if (cursor < todayKey && isHabitScheduledOnDate(habit, cursor)) {
      running = 0;
    }
    cursor = addDays(cursor, 1);
  }

  const current = calculateHabitStreak(habit, completedDates, todayKey);
  return Math.max(best, current);
}

export type HabitMatrixCellState =
  | 'completed'
  | 'missed'
  | 'pre_creation'
  | 'rest'
  | 'upcoming';

export function formatHabitTooltipDate(dateKey: string): string {
  return parseDateKeyToLocal(dateKey).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

export function getHabitMatrixCellMeta(
  habit: Pick<HabitRecord, 'frequency' | 'targetDays' | 'createdAt'>,
  dateKey: string,
  createdDateKey: string,
  completedDates: ReadonlySet<string>,
  todayKey: string = getTodayDateKey(),
): { state: HabitMatrixCellState; tooltip: string } {
  const dateLabel = formatHabitTooltipDate(dateKey);
  if (completedDates.has(dateKey)) {
    return {
      state: 'completed',
      tooltip: `${dateLabel} · Completed`,
    };
  }
  if (dateKey > todayKey) {
    return {
      state: 'upcoming',
      tooltip: `${dateLabel} · Upcoming`,
    };
  }
  if (dateKey < createdDateKey) {
    return {
      state: 'pre_creation',
      tooltip: `${dateLabel} · Before habit created`,
    };
  }
  if (!isHabitScheduledOnDate(habit, dateKey)) {
    return {
      state: 'rest',
      tooltip: `${dateLabel} · Rest day`,
    };
  }
  return {
    state: 'missed',
    tooltip: `${dateLabel} · Missed`,
  };
}

export interface HabitsSummaryPulse {
  readonly weekRangeLabel: string;
  readonly todayDone: number;
  readonly todayTotal: number;
  readonly weekRate: number;
  readonly bestStreak: number;
}

/**
 * Computes the compact inline header pulse across all active habits.
 */
export function calculateHabitsSummaryPulse(
  activeHabits: readonly HabitRecord[],
  completedMap: ReadonlyMap<string, ReadonlySet<string>>,
  weekKeys: readonly string[],
  todayKey: string = getTodayDateKey(),
): HabitsSummaryPulse {
  const weekRangeLabel = formatShortHabitWeekRange(weekKeys);
  const scheduledToday = activeHabits.filter((h) =>
    isHabitScheduledOnDate(h, todayKey),
  );
  const todayDone = scheduledToday.filter((h) =>
    completedMap.get(h.id)?.has(todayKey),
  ).length;

  let weekScheduled = 0;
  let weekCompleted = 0;
  let bestStreak = 0;

  for (const habit of activeHabits) {
    const completedSet = completedMap.get(habit.id) ?? new Set<string>();
    const createdKey = getHabitCreatedDateKey(habit, todayKey);
    const habitBest = calculateBestHabitStreak(habit, completedSet, todayKey);
    if (habitBest > bestStreak) {
      bestStreak = habitBest;
    }

    for (const dateKey of weekKeys) {
      if (dateKey > todayKey) continue;
      if (completedSet.has(dateKey)) {
        weekCompleted += 1;
        weekScheduled += 1;
      } else if (
        dateKey >= createdKey &&
        isHabitScheduledOnDate(habit, dateKey)
      ) {
        weekScheduled += 1;
      }
    }
  }

  const weekRate =
    weekScheduled === 0
      ? 0
      : Math.min(100, Math.round((weekCompleted / weekScheduled) * 100));

  return {
    weekRangeLabel,
    todayDone,
    todayTotal: scheduledToday.length,
    weekRate,
    bestStreak,
  };
}
