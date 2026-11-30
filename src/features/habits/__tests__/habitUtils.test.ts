import { describe, expect, it } from 'vitest';
import {
  calculateHabitCompletionRate,
  calculateHabitStreak,
  getAvailableHabitCategories,
  getLast30DateKeys,
  getWeekDateKeys,
  isHabitScheduledOnDate,
  calculateBestHabitStreak,
  calculateHabitConsistency,
  calculateHabitsSummaryPulse,
  getHabitMatrixCellMeta,
  getTwelveWeekMatrixColumns,
} from '../utils/habitUtils';

describe('habitUtils streak, schedule, and consistency helpers', () => {
  it('computes Monday-Sunday local week keys and 30-day trailing keys accurately', () => {
    // 2026-11-28 is a Saturday
    const week = getWeekDateKeys('2026-11-28');
    expect(week).toEqual([
      '2026-11-23',
      '2026-11-24',
      '2026-11-25',
      '2026-11-26',
      '2026-11-27',
      '2026-11-28',
      '2026-11-29',
    ]);

    const last30 = getLast30DateKeys('2026-11-28');
    expect(last30).toHaveLength(30);
    expect(last30[0]).toBe('2026-10-30');
    expect(last30[29]).toBe('2026-11-28');
  });

  it('respects daily, weekdays, and custom_days schedules', () => {
    const daily = { frequency: 'daily' as const, targetDays: [0, 1, 2, 3, 4, 5, 6] };
    const weekdays = { frequency: 'weekdays' as const, targetDays: [1, 2, 3, 4, 5] };
    const monWedFri = { frequency: 'custom_days' as const, targetDays: [1, 3, 5] };

    // 2026-11-28 = Saturday (6), 2026-11-27 = Friday (5)
    expect(isHabitScheduledOnDate(daily, '2026-11-28')).toBe(true);
    expect(isHabitScheduledOnDate(weekdays, '2026-11-28')).toBe(false);
    expect(isHabitScheduledOnDate(weekdays, '2026-11-27')).toBe(true);
    expect(isHabitScheduledOnDate(monWedFri, '2026-11-27')).toBe(true);
    expect(isHabitScheduledOnDate(monWedFri, '2026-11-26')).toBe(false); // Thu
  });

  it('calculates streaks keeping yesterday active when today is pending and skipping rest days', () => {
    const daily = { frequency: 'daily' as const, targetDays: [0, 1, 2, 3, 4, 5, 6] };
    // Checked Thu + Fri, today Sat still unchecked -> streak = 2
    expect(
      calculateHabitStreak(
        daily,
        new Set(['2026-11-26', '2026-11-27']),
        '2026-11-28',
      ),
    ).toBe(2);

    // Checked Thu + Fri + Sat -> streak = 3
    expect(
      calculateHabitStreak(
        daily,
        new Set(['2026-11-26', '2026-11-27', '2026-11-28']),
        '2026-11-28',
      ),
    ).toBe(3);

    // Weekdays habit completed Thu + Fri; evaluated on Sunday (2026-11-29): Saturday rest day skipped -> streak = 2
    const weekdays = { frequency: 'weekdays' as const, targetDays: [1, 2, 3, 4, 5] };
    expect(
      calculateHabitStreak(
        weekdays,
        new Set(['2026-11-26', '2026-11-27']),
        '2026-11-29',
      ),
    ).toBe(2);

    // Missing a scheduled weekday resets the streak before Friday
    expect(
      calculateHabitStreak(
        weekdays,
        new Set(['2026-11-25', '2026-11-27']),
        '2026-11-29',
      ),
    ).toBe(1);
  });

  it('calculates trailing 30-day scheduled completion rate cleanly', () => {
    const daily = { frequency: 'daily' as const, targetDays: [0, 1, 2, 3, 4, 5, 6] };
    const completed = new Set(['2026-11-26', '2026-11-27', '2026-11-28']);
    expect(
      calculateHabitCompletionRate(daily, completed, '2026-11-28', 3),
    ).toBe(100);
    expect(
      calculateHabitCompletionRate(daily, completed, '2026-11-28', 30),
    ).toBe(10); // 3 / 30 = 10%
  });
});

describe('habit focus card metrics and 12-week matrix', () => {
  it('builds 12 Mon-Sun weekly columns (84 days) ending at the current week', () => {
    const cols = getTwelveWeekMatrixColumns('2026-11-29');
    expect(cols).toHaveLength(12);
    cols.forEach((col) => expect(col).toHaveLength(7));
    expect(cols[11]?.[0]).toBe('2026-11-23'); // Mon
    expect(cols[11]?.[6]).toBe('2026-11-29'); // Sun
    expect(cols[0]?.[0]).toBe('2026-09-07'); // 11 weeks earlier Mon
  });

  it('computes day-1 completed consistency as 100% (1/1)', () => {
    const habit = {
      frequency: 'daily' as const,
      targetDays: [0, 1, 2, 3, 4, 5, 6],
      createdAt: '2026-11-29T09:00:00',
    };
    const result = calculateHabitConsistency(
      habit,
      new Set(['2026-11-29']),
      '2026-11-29',
    );
    expect(result).toEqual({ completed: 1, scheduled: 1, percentage: 100 });
  });

  it('computes consistency and best streak across scheduled days since creation', () => {
    const habit = {
      frequency: 'weekdays' as const,
      targetDays: [0, 1, 2, 3, 4],
      createdAt: '2026-11-16T08:00:00', // Mon Nov 16 -> 10 weekdays through Fri Nov 27 (Nov 29 is Sun)
    };
    const completed = new Set([
      '2026-11-16',
      '2026-11-17',
      '2026-11-18',
      '2026-11-19',
      // Missed Fri Nov 20
      '2026-11-23',
      '2026-11-24',
    ]);
    expect(calculateHabitConsistency(habit, completed, '2026-11-29')).toEqual({
      completed: 6,
      scheduled: 10,
      percentage: 60,
    });
    expect(calculateBestHabitStreak(habit, completed, '2026-11-29')).toBe(4);
  });

  it('classifies Completed, Missed, and Before habit created / Rest day cells accurately', () => {
    const habit = {
      frequency: 'weekdays' as const,
      targetDays: [0, 1, 2, 3, 4],
      createdAt: '2026-11-27T08:00:00',
    };
    const completed = new Set(['2026-11-28']);

    const pre = getHabitMatrixCellMeta(
      habit,
      '2026-11-26',
      '2026-11-27',
      completed,
      '2026-11-29',
    );
    expect(pre.state).toBe('pre_creation');
    expect(pre.tooltip).toContain('Before habit created');

    const missed = getHabitMatrixCellMeta(
      habit,
      '2026-11-27',
      '2026-11-27',
      completed,
      '2026-11-29',
    );
    expect(missed.state).toBe('missed');
    expect(missed.tooltip).toContain('Missed');

    const done = getHabitMatrixCellMeta(
      habit,
      '2026-11-28',
      '2026-11-27',
      completed,
      '2026-11-29',
    );
    expect(done.state).toBe('completed');
    expect(done.tooltip).toBe('Sat, Nov 28 · Completed');

    const rest = getHabitMatrixCellMeta(
      habit,
      '2026-11-29',
      '2026-11-27',
      completed,
      '2026-11-29',
    );
    expect(rest.state).toBe('rest');
    expect(rest.tooltip).toContain('Rest day');
  });

  it('calculates the header summary pulse across active habits', () => {
    const activeHabits = [
      {
        id: 'h1',
        userId: 'u1',
        title: 'Read',
        category: 'Personal' as const,
        frequency: 'daily' as const,
        targetDays: [0, 1, 2, 3, 4, 5, 6],
        accentColor: 'sage' as const,
        isArchived: false,
        sortOrder: 0,
        createdAt: '2026-11-29T08:00:00',
        updatedAt: '2026-11-29T08:00:00',
      },
    ];
    const completedMap = new Map<string, ReadonlySet<string>>([
      ['h1', new Set(['2026-11-29'])],
    ]);
    const weekKeys = [
      '2026-11-23',
      '2026-11-24',
      '2026-11-25',
      '2026-11-26',
      '2026-11-27',
      '2026-11-28',
      '2026-11-29',
    ];
    expect(
      calculateHabitsSummaryPulse(activeHabits, completedMap, weekKeys, '2026-11-29'),
    ).toEqual({
      weekRangeLabel: 'Nov 23 – 29',
      todayDone: 1,
      todayTotal: 1,
      weekRate: 100,
      bestStreak: 1,
    });
  });

  it('merges default habit categories with unique custom categories', () => {
    const categories = getAvailableHabitCategories([
      { category: 'Personal' },
      { category: 'Mindfulness' },
      { category: 'Languages' },
      { category: 'Mindfulness' },
      { category: '  ' },
    ]);
    expect(categories).toEqual([
      'Study',
      'Health',
      'Focus',
      'Personal',
      'Mindfulness',
      'Languages',
    ]);
  });
});
