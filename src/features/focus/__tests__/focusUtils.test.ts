import { describe, expect, it, vi } from 'vitest';
import type { FocusSessionRecord, TaskRecord } from '@/services';
import {
  computeFocusSummary,
  computeHeatmap90Days,
  computeLast7DaysFocus,
  computeMinutesUntilTime,
  computeRingProgress,
  computeTaskBreakdown,
  formatDefaultEndTimeInput,
  formatEstimatedEndTime,
  formatFocusClock,
  formatFocusedToday,
  sortFocusTasks,
} from '../utils/focusUtils';

function makeTask(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 't-1',
    userId: 'u-1',
    title: 'Sample Task',
    status: 'todo',
    priority: 'medium',
    tags: [],
    linkedNoteIds: [],
    createdAt: '2026-11-29T08:00:00.000Z',
    updatedAt: '2026-11-29T08:00:00.000Z',
    revision: 1,
    ...overrides,
  };
}

describe('focusUtils helpers', () => {
  it('formats countdown and stopwatch clocks cleanly in tabular MM:SS / H:MM:SS', () => {
    expect(formatFocusClock(25 * 60_000, 'ceil')).toBe('25:00');
    expect(formatFocusClock(90 * 60_000, 'ceil')).toBe('90:00');
    expect(formatFocusClock(90 * 60_000 - 1500, 'ceil')).toBe('89:59');
    expect(formatFocusClock(0, 'ceil')).toBe('00:00');
    expect(formatFocusClock(100 * 60_000, 'floor')).toBe('1:40:00');
  });

  it('aggregates local today focused minutes cleanly', () => {
    const sessions: FocusSessionRecord[] = [
      {
        id: 's1',
        userId: 'u1',
        taskId: 't1',
        taskTitle: 'Study',
        durationMinutes: 60,
        completedAt: '2026-11-29T09:30:00',
      },
      {
        id: 's2',
        userId: 'u1',
        taskId: null,
        taskTitle: null,
        durationMinutes: 30,
        completedAt: '2026-11-29T11:00:00',
      },
      {
        id: 's3',
        userId: 'u1',
        taskId: null,
        taskTitle: null,
        durationMinutes: 45,
        completedAt: '2026-11-28T20:00:00',
      },
    ];

    expect(formatFocusedToday(sessions, '2026-11-29')).toBe('1h 30m');
    expect(formatFocusedToday(sessions, '2026-11-28')).toBe('45m');
    expect(formatFocusedToday(sessions, '2026-11-27')).toBe('0m');
  });

  it('surfaces starred and Today tasks first while filtering out completed tasks', () => {
    const tasks: TaskRecord[] = [
      makeTask({ id: 'done', title: 'Finished', status: 'done', isStarred: true }),
      makeTask({ id: 'backlog', title: 'Later', isBacklog: true, priority: 'high' }),
      makeTask({ id: 'active', title: 'Normal Active', dueDate: '2026-12-02' }),
      makeTask({ id: 'today', title: 'Due Today', dueDate: '2026-11-29' }),
      makeTask({ id: 'starred', title: 'Starred Focus', isStarred: true }),
    ];

    const sorted = sortFocusTasks(tasks, '2026-11-29');
    expect(sorted.map((t) => t.id)).toEqual([
      'starred',
      'today',
      'active',
      'backlog',
    ]);
  });

  it('computes normalized progress for countdown and stopwatch modes', () => {
    expect(computeRingProgress('countdown', 0, 25)).toBe(0);
    expect(computeRingProgress('countdown', 12.5 * 60_000, 25)).toBeCloseTo(0.5);
    expect(computeRingProgress('countdown', 30 * 60_000, 25)).toBe(1);
    expect(computeRingProgress('stopwatch', 15 * 60_000, 25)).toBeCloseTo(0.25);
  });

  it('computes summary, 7-day bars, 90-day heatmap, task breakdown, and estimated end time', () => {
    const today = new Date(2026, 11, 8, 10, 0, 0, 0);
    const sessions: FocusSessionRecord[] = [
      {
        id: 's1',
        userId: 'u1',
        taskId: 't-grp',
        taskTitle: 'Read Paper',
        durationMinutes: 60,
        completedAt: new Date(2026, 11, 8, 9, 0, 0).toISOString(),
      },
      {
        id: 's2',
        userId: 'u1',
        taskId: null,
        taskTitle: null,
        durationMinutes: 30,
        completedAt: new Date(2026, 11, 7, 14, 0, 0).toISOString(),
      },
      {
        id: 's3',
        userId: 'u1',
        taskId: 't-solo',
        taskTitle: 'Draft Outline',
        durationMinutes: 120,
        completedAt: new Date(2026, 11, 6, 16, 0, 0).toISOString(),
      },
    ];
    const tasks: TaskRecord[] = [
      makeTask({ id: 't-grp', title: 'Read Paper', group: 'Research' }),
      makeTask({ id: 't-solo', title: 'Draft Outline' }),
    ];

    expect(computeFocusSummary(sessions, today)).toEqual({
      todayMinutes: 60,
      todaySessions: 1,
      weekMinutes: 210,
      streakDays: 3,
      avgSessionMinutes: 70,
    });

    const last7 = computeLast7DaysFocus(sessions, today);
    expect(last7).toHaveLength(7);
    expect(last7[6]?.minutes).toBe(60);
    expect(last7[5]?.minutes).toBe(30);
    expect(last7[4]?.minutes).toBe(120);

    const heatmap = computeHeatmap90Days(sessions, today);
    expect(heatmap).toHaveLength(90);
    expect(heatmap[89]?.intensity).toBe(3); // 60m -> step 3
    expect(heatmap[88]?.intensity).toBe(2); // 30m -> step 2
    expect(heatmap[87]?.intensity).toBe(4); // 120m -> step 4
    expect(heatmap[0]?.intensity).toBe(0);

    const breakdown = computeTaskBreakdown(sessions, tasks, today);
    expect(breakdown.map((b) => b.label)).toEqual([
      'Draft Outline',
      'Research',
      'Unassigned',
    ]);
    expect(breakdown[0]?.minutes).toBe(120);
    expect(breakdown[1]?.minutes).toBe(60);

    const endLabel = formatEstimatedEndTime(25 * 60_000, today);
    expect(endLabel.length).toBeGreaterThan(0);
  });
});

const createSessionSpy = vi.fn(async (input: {
  userId?: string;
  taskId?: string | null;
  taskTitle?: string | null;
  durationMinutes: number;
}) => ({
  id: 'sess-mock-1',
  userId: input.userId ?? 'local',
  taskId: input.taskId ?? null,
  taskTitle: input.taskTitle ?? null,
  durationMinutes: Math.max(1, Math.round(input.durationMinutes)),
  completedAt: '2026-11-29T14:45:00.000Z',
}));
const deleteSessionSpy = vi.fn(async () => undefined);

vi.mock('@/services', async () => {
  const actual =
    await vi.importActual<typeof import('@/services')>('@/services');
  return {
    ...actual,
    createFocusSession: (...args: Parameters<typeof createSessionSpy>) =>
      createSessionSpy(...args),
    deleteFocusSession: (...args: Parameters<typeof deleteSessionSpy>) =>
      deleteSessionSpy(...args),
    listFocusSessions: vi.fn(async () => []),
  };
});

import { useFocusStore } from '../stores/useFocusStore';

describe('useFocusStore ambient soundscape controls', () => {
  it('switches soundscapes, clamps volume, toggles mute, and stops on session end', async () => {
    const store = useFocusStore.getState();

    store.setSoundscape('forest');
    expect(useFocusStore.getState().soundscape).toBe('forest');
    expect(useFocusStore.getState().soundMuted).toBe(false);

    store.setSoundVolume(1.5);
    expect(useFocusStore.getState().soundVolume).toBe(1);
    store.setSoundVolume(-0.2);
    expect(useFocusStore.getState().soundVolume).toBe(0);
    store.setSoundVolume(0.7);
    expect(useFocusStore.getState().soundVolume).toBe(0.7);

    store.toggleSoundMuted();
    expect(useFocusStore.getState().soundMuted).toBe(true);
    store.toggleSoundMuted();
    expect(useFocusStore.getState().soundMuted).toBe(false);

    store.setStopSoundOnEnd(true);
    store.start();
    await store.finishSession({ countFullTarget: true });

    expect(useFocusStore.getState().soundscape).toBe('off');
    expect(useFocusStore.getState().status).toBe('completed');
    expect(useFocusStore.getState().lastCompletedPhase).toBe('focus');
    store.dismissCompletion();
  });

  it('supports break mode without logging a focus session and deletes sessions cleanly', async () => {
    createSessionSpy.mockClear();
    deleteSessionSpy.mockClear();

    const store = useFocusStore.getState();
    store.startBreak(5);
    expect(useFocusStore.getState().phase).toBe('break');
    expect(useFocusStore.getState().targetMinutes).toBe(5);
    expect(useFocusStore.getState().status).toBe('running');

    const res = await store.finishSession({ countFullTarget: true });
    expect(res).toBeNull();
    expect(createSessionSpy).not.toHaveBeenCalled();
    expect(useFocusStore.getState().lastCompletedPhase).toBe('break');

    store.setPhase('focus');
    expect(useFocusStore.getState().phase).toBe('focus');
    expect(useFocusStore.getState().targetMinutes).toBe(25);

    await store.deleteSession('sess-mock-1');
    expect(deleteSessionSpy).toHaveBeenCalledWith('sess-mock-1');
  });
});

describe('Freedom lock-in duration and shield preferences', () => {
  it('computes minutes until a target HH:MM time with next-day wraparound and clamping', () => {
    const now = new Date(2026, 11, 25, 14, 30, 0, 0);
    expect(computeMinutesUntilTime('15:15', now)).toBe(45);
    expect(computeMinutesUntilTime('16:30', now)).toBe(120);
    expect(computeMinutesUntilTime('14:30', now)).toBe(480); // wraps next day, clamped to 480
    expect(computeMinutesUntilTime('14:00', now)).toBe(480);
    expect(computeMinutesUntilTime('invalid', now)).toBeNull();
    expect(computeMinutesUntilTime('25:00', now)).toBeNull();
    expect(formatDefaultEndTimeInput(45, now)).toBe('15:15');
  });

  it('updates Focus Shield preset, blocklist items, and device mode', () => {
    const store = useFocusStore.getState();

    store.setShieldPreset('distractions_off');
    expect(useFocusStore.getState().shieldPreset).toBe('distractions_off');

    store.addShieldBlockItem('Reddit');
    expect(useFocusStore.getState().shieldBlocklist).toContain('Reddit');

    // Duplicate case-insensitive add is ignored
    const countBefore = useFocusStore.getState().shieldBlocklist.length;
    store.addShieldBlockItem('reddit');
    expect(useFocusStore.getState().shieldBlocklist.length).toBe(countBefore);

    store.toggleShieldBlockItem('Reddit');
    expect(useFocusStore.getState().shieldBlocklist).not.toContain('Reddit');

    store.setDeviceMode('this_device');
    expect(useFocusStore.getState().deviceMode).toBe('this_device');
    store.setDeviceMode('synced');
    expect(useFocusStore.getState().deviceMode).toBe('synced');
  });
});
