import { describe, expect, it, vi } from 'vitest';
import type { FocusSessionRecord, TaskRecord } from '@/services';
import {
  computeRingProgress,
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
});

vi.mock('@/services', async () => {
  const actual =
    await vi.importActual<typeof import('@/services')>('@/services');
  return {
    ...actual,
    createFocusSession: vi.fn(async (input) => ({
      id: 'sess-mock-1',
      userId: input.userId ?? 'local',
      taskId: input.taskId ?? null,
      taskTitle: input.taskTitle ?? null,
      durationMinutes: Math.max(1, Math.round(input.durationMinutes)),
      completedAt: '2026-11-29T14:45:00.000Z',
    })),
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
    store.dismissCompletion();
  });
});
