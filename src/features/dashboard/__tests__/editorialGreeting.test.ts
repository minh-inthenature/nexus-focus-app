import { describe, expect, it } from 'vitest';
import type { TaskRecord } from '@/services/storage/db';
import {
  buildGreetingSequence,
  buildStatusSummary,
  getGreetingName,
  getGreetingPeriod,
  getGreetingPhrases,
  getRestingGreeting,
  GREETING_PHRASE_DURATION_MS,
  GREETING_TOTAL_DURATION_MS,
} from '../utils/editorialGreeting';
import {
  formatRelativeTimestamp,
  selectTodayFocusGroups,
} from '../utils/dashboardSelectors';
import { formatEditorialDate } from '@/utils/date';

const TODAY = '2026-12-06';
const YESTERDAY = '2026-12-05';
const TOMORROW = '2026-12-07';

function makeTask(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 't-1',
    userId: 'u-1',
    title: 'Task',
    status: 'todo',
    priority: 'medium',
    tags: [],
    linkedNoteIds: [],
    createdAt: '2026-12-06T08:00:00.000Z',
    updatedAt: '2026-12-06T08:00:00.000Z',
    revision: 1,
    ...overrides,
  };
}

describe('Editorial greeting sequence', () => {
  it('maps local hours to morning, afternoon, and evening periods', () => {
    expect(getGreetingPeriod(new Date(2026, 11, 6, 8, 0))).toBe('morning');
    expect(getGreetingPeriod(new Date(2026, 11, 6, 11, 59))).toBe('morning');
    expect(getGreetingPeriod(new Date(2026, 11, 6, 12, 0))).toBe('afternoon');
    expect(getGreetingPeriod(new Date(2026, 11, 6, 17, 59))).toBe('afternoon');
    expect(getGreetingPeriod(new Date(2026, 11, 6, 18, 0))).toBe('evening');
  });

  it('includes all 22 translations per period', () => {
    expect(getGreetingPhrases('morning')).toHaveLength(22);
    expect(getGreetingPhrases('afternoon')).toHaveLength(22);
    expect(getGreetingPhrases('evening')).toHaveLength(22);

    expect(getGreetingPhrases('morning')).toEqual(
      expect.arrayContaining([
        'Good morning',
        'Guten Morgen',
        'Bonjour',
        'Buenos días',
        'おはようございます',
        'Доброе утро',
        'Chào buổi sáng',
        'สวัสดีตอนเช้า',
        'صباح الخير',
        'सुप्रभात',
      ]),
    );
    expect(getGreetingPhrases('afternoon')).toEqual(
      expect.arrayContaining([
        'Good afternoon',
        'Guten Tag',
        'Bon après-midi',
        'Buenas tardes',
        'こんにちは',
        'Добрый день',
        'Chào buổi chiều',
        'สวัสดีตอนบ่าย',
        'نهارك سعيد',
        'शुभ दोपहर',
      ]),
    );
    expect(getGreetingPhrases('evening')).toEqual(
      expect.arrayContaining([
        'Good evening',
        'Guten Abend',
        'Bonsoir',
        'Buenas noches',
        'こんばんは',
        'Добрый вечер',
        'Chào buổi tối',
        'สวัสดีตอนเย็น',
        'مساء الخير',
        'शुभ संध्या',
      ]),
    );
  });

  it('picks 5 unique shuffled phrases and settles in ~10.5 seconds', () => {
    const sequence = buildGreetingSequence('morning', 'minh', () => 0.1);
    const morningPool = getGreetingPhrases('morning');

    expect(GREETING_PHRASE_DURATION_MS).toBeGreaterThanOrEqual(2000);
    expect(GREETING_PHRASE_DURATION_MS).toBeLessThanOrEqual(2200);
    expect(GREETING_TOTAL_DURATION_MS).toBe(GREETING_PHRASE_DURATION_MS * 5);
    expect(sequence).toHaveLength(6);

    const intro = sequence.slice(0, 5);
    expect(intro.every((p) => !p.isResting)).toBe(true);
    expect(intro.every((p) => morningPool.includes(p.text))).toBe(true);
    expect(new Set(intro.map((p) => p.text)).size).toBe(5);

    const resting = sequence[5];
    expect(resting).toEqual({
      text: 'Hi Minh',
      language: 'en',
      isResting: true,
    });
  });

  it('randomizes the resting phrase and always capitalizes the name', () => {
    expect(getRestingGreeting('morning', 'minh', () => 0)).toBe('Hi Minh');
    expect(getRestingGreeting('morning', 'minh', () => 0.99)).toBe(
      'Good morning, Minh',
    );
    expect(getRestingGreeting('afternoon', 'minh', () => 0.99)).toBe(
      'Good afternoon, Minh',
    );
    expect(getRestingGreeting('evening', 'minh', () => 0.99)).toBe(
      'Good evening, Minh',
    );
  });

  it('derives and capitalizes a friendly first name with a Minh fallback', () => {
    expect(getGreetingName('minh nguyen')).toBe('Minh');
    expect(getGreetingName('Minh Nguyen')).toBe('Minh');
    expect(getGreetingName(null)).toBe('Minh');
    expect(getGreetingName('   ')).toBe('Minh');
  });
});

describe('Editorial status summary', () => {
  it('formats the date and live counts into one quiet line', () => {
    expect(formatEditorialDate(new Date(2026, 11, 6))).toBe(
      'Sunday, December 6',
    );

    expect(
      buildStatusSummary({
        dateLabel: 'Sunday, December 6',
        activeTaskCount: 2,
        todayEventCount: 1,
        focusedLabel: '1h 15m',
      }),
    ).toBe('Sunday, December 6 · 2 tasks active · 1 event today · 1h 15m focused');
  });

  it('pluralizes correctly and hides a zero focus duration', () => {
    expect(
      buildStatusSummary({
        dateLabel: 'Sunday, December 6',
        activeTaskCount: 1,
        todayEventCount: 0,
        focusedLabel: '0m',
      }),
    ).toBe('Sunday, December 6 · 1 task active · 0 events today');
  });
});

describe('Relative note timestamps', () => {
  const now = new Date(2026, 11, 6, 15, 0, 0);

  it('reads as minutes, yesterday, days, then a short date', () => {
    expect(
      formatRelativeTimestamp(new Date(2026, 11, 6, 14, 55, 0).toISOString(), now),
    ).toBe('5m ago');
    expect(
      formatRelativeTimestamp(new Date(2026, 11, 5, 12, 0, 0).toISOString(), now),
    ).toBe('Yesterday');
    expect(
      formatRelativeTimestamp(new Date(2026, 11, 3, 12, 0, 0).toISOString(), now),
    ).toBe('3d ago');
    expect(
      formatRelativeTimestamp(new Date(2026, 10, 20, 12, 0, 0).toISOString(), now),
    ).toBe('Nov 20');
    expect(
      formatRelativeTimestamp(new Date(2026, 11, 6, 14, 59, 40).toISOString(), now),
    ).toBe('Just now');
  });
});

describe('Today focus grouping', () => {
  it('buckets overdue, due today, in progress, and active work in order', () => {
    const result = selectTodayFocusGroups(
      [
        makeTask({ id: 'overdue', dueDate: YESTERDAY }),
        makeTask({ id: 'due-today', dueDate: TODAY }),
        makeTask({ id: 'in-progress', status: 'in_progress', dueDate: TOMORROW }),
        makeTask({ id: 'active', dueDate: TOMORROW }),
        makeTask({ id: 'done', status: 'done', dueDate: TODAY }),
        makeTask({ id: 'backlog', isBacklog: true }),
      ],
      TODAY,
    );

    expect(result.totalCount).toBe(4);
    expect(result.groups.map((group) => group.key)).toEqual([
      'overdue',
      'dueToday',
      'inProgress',
      'active',
    ]);
    expect(result.groups.map((group) => group.label)).toEqual([
      'Overdue',
      'Due today',
      'In progress',
      'Active',
    ]);
    expect(
      result.groups.flatMap((group) => group.tasks.map((task) => task.id)),
    ).toEqual(['overdue', 'due-today', 'in-progress', 'active']);
  });

  it('floats starred and high-priority tasks first and caps display rows', () => {
    const result = selectTodayFocusGroups(
      [
        makeTask({ id: 'low', dueDate: TODAY, priority: 'low' }),
        makeTask({ id: 'high', dueDate: TODAY, priority: 'high' }),
        makeTask({
          id: 'starred',
          dueDate: TODAY,
          isStarred: true,
          updatedAt: '2026-12-06T08:00:00.000Z',
        }),
        makeTask({
          id: 'second-starred',
          dueDate: TODAY,
          isStarred: true,
          updatedAt: '2026-12-06T09:00:00.000Z',
        }),
        makeTask({ id: 'fifth', dueDate: TODAY }),
      ],
      TODAY,
      { perGroupLimit: 4, maxItems: 4 },
    );

    expect(result.totalCount).toBe(5);
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0]?.tasks.map((task) => task.id)).toEqual([
      'second-starred',
      'starred',
      'high',
      'fifth',
    ]);
  });
});
