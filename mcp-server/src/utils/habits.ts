import type { McpHabit, McpHabitLog } from '../types.js';
import { addDays, getWeekdayIndex, getTodayDateKey } from './calendar.js';

export function isHabitScheduledOnDate(
  habit: Pick<McpHabit, 'frequency' | 'targetDays'>,
  dateKey: string,
): boolean {
  const dayIdx = getWeekdayIndex(dateKey);
  if (habit.frequency === 'daily') return true;
  if (habit.frequency === 'weekdays') return dayIdx >= 1 && dayIdx <= 5;
  return habit.targetDays.includes(dayIdx);
}

export function buildHabitCompletedSetMap(
  logs: readonly McpHabitLog[],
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

export function calculateHabitStreak(
  habit: Pick<McpHabit, 'frequency' | 'targetDays'>,
  completedDates: ReadonlySet<string>,
  todayKey: string = getTodayDateKey(),
): number {
  if (completedDates.size === 0) return 0;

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
