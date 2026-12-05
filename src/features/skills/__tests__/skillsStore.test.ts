import { describe, expect, it, vi } from 'vitest';
import type {
  FocusSessionRecord,
  SkillTopicRecord,
  TaskRecord,
} from '@/services/storage/db';
import {
  mapRemoteTaskToLocal,
  upsertTaskRowToSupabase,
} from '@/services/sync/conflictResolver';
import * as supabaseClientModule from '@/services/auth/supabase.client';
import {
  pushSkillToSupabase,
  pushSkillTopicToSupabase,
} from '@/services/storage/skills.repository';
import {
  computeSkillFocusMinutes,
  computeSkillProgress,
} from '../useSkillStore';

function makeTopic(overrides: Partial<SkillTopicRecord> = {}): SkillTopicRecord {
  return {
    id: 'topic-1',
    skill_id: 'skill-1',
    section_name: 'Foundations',
    title: 'Big-O & Recurrences',
    is_completed: false,
    completed_at: null,
    order_index: 0,
    created_at: '2026-12-05T08:00:00.000Z',
    updated_at: '2026-12-05T08:00:00.000Z',
    deleted_at: null,
    ...overrides,
  };
}

function makeTask(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 'task-1',
    userId: 'user-1',
    title: 'Solve 5 DP problems',
    status: 'todo',
    priority: 'medium',
    tags: [],
    linkedNoteIds: [],
    createdAt: '2026-12-05T08:00:00.000Z',
    updatedAt: '2026-12-05T08:00:00.000Z',
    revision: 1,
    ...overrides,
  };
}

describe('skills store selectors and sync mapping', () => {
  it('computes skill progress excluding soft-deleted and other-skill topics', () => {
    const topics: SkillTopicRecord[] = [
      makeTopic({ id: 't1', skill_id: 'dsa', is_completed: true }),
      makeTopic({ id: 't2', skill_id: 'dsa', is_completed: false }),
      makeTopic({ id: 't3', skill_id: 'dsa', is_completed: true }),
      makeTopic({
        id: 't4',
        skill_id: 'dsa',
        is_completed: true,
        deleted_at: '2026-12-05T09:00:00.000Z',
      }),
      makeTopic({ id: 't5', skill_id: 'math', is_completed: true }),
    ];

    expect(computeSkillProgress(topics, 'dsa')).toEqual({
      completed: 2,
      total: 3,
      percentage: 67,
    });
    expect(computeSkillProgress(topics, 'signals')).toEqual({
      completed: 0,
      total: 0,
      percentage: 0,
    });
  });

  it('aggregates focus session minutes across non-deleted tasks belonging to a skill', () => {
    const tasks: TaskRecord[] = [
      makeTask({ id: 'task-a', skill_id: 'dsa' }),
      makeTask({ id: 'task-b', skill_id: 'dsa' }),
      makeTask({
        id: 'task-deleted',
        skill_id: 'dsa',
        deletedAt: '2026-12-05T10:00:00.000Z',
      }),
      makeTask({ id: 'task-other', skill_id: 'math' }),
    ];

    const sessions: FocusSessionRecord[] = [
      {
        id: 's1',
        userId: 'u1',
        taskId: 'task-a',
        taskTitle: 'Solve 5 DP problems',
        durationMinutes: 25,
        completedAt: '2026-12-05T08:30:00.000Z',
      },
      {
        id: 's2',
        userId: 'u1',
        taskId: 'task-b',
        taskTitle: 'Tree traversal',
        durationMinutes: 45,
        completedAt: '2026-12-05T09:30:00.000Z',
      },
      {
        id: 's3',
        userId: 'u1',
        taskId: 'task-deleted',
        taskTitle: 'Old task',
        durationMinutes: 30,
        completedAt: '2026-12-05T09:45:00.000Z',
      },
      {
        id: 's4',
        userId: 'u1',
        taskId: 'task-other',
        taskTitle: 'Linear algebra',
        durationMinutes: 60,
        completedAt: '2026-12-05T10:30:00.000Z',
      },
      {
        id: 's5',
        userId: 'u1',
        taskId: null,
        taskTitle: null,
        durationMinutes: 15,
        completedAt: '2026-12-05T11:00:00.000Z',
      },
    ];

    expect(computeSkillFocusMinutes(tasks, sessions, 'dsa')).toBe(70);
    expect(computeSkillFocusMinutes(tasks, sessions, 'math')).toBe(60);
    expect(computeSkillFocusMinutes(tasks, sessions, 'missing')).toBe(0);
  });

  it('preserves skill_id and topic_id when mapping and upserting synced tasks', async () => {
    const localTask = mapRemoteTaskToLocal(
      {
        id: 'task-99',
        userId: 'user-1',
        title: 'Convolutions Lab',
        status: 'in_progress',
        priority: 'high',
        tags: [],
        linkedNoteIds: [],
        skillId: 'skill-signals',
        topicId: 'topic-conv',
        revision: 3,
        createdAt: '2026-12-05T08:00:00.000Z',
        updatedAt: '2026-12-05T08:30:00.000Z',
      },
      'user-1',
    );

    expect(localTask.skill_id).toBe('skill-signals');
    expect(localTask.topic_id).toBe('topic-conv');

    const upsertCalls: Record<string, unknown>[] = [];
    const mockClient = {
      from: vi.fn().mockImplementation(() => ({
        upsert: (payload: Record<string, unknown>) => {
          upsertCalls.push(payload);
          return {
            select: () => ({
              single: async () => ({
                data: { updated_at: localTask.updatedAt, revision: 3 },
                error: null,
              }),
            }),
          };
        },
      })),
    };

    await upsertTaskRowToSupabase(mockClient as never, localTask, 'user-1');
    expect(upsertCalls[0]).toMatchObject({
      id: 'task-99',
      skill_id: 'skill-signals',
      topic_id: 'topic-conv',
    });
  });

  it('includes progress_note when pushing skill topics to Supabase', async () => {
    const upsertCalls: Record<string, unknown>[] = [];
    const mockClient = {
      from: vi.fn().mockImplementation(() => ({
        upsert: async (payload: Record<string, unknown>) => {
          upsertCalls.push(payload);
          return { error: null };
        },
      })),
    };

    const spy = vi
      .spyOn(supabaseClientModule, 'getSupabaseClient')
      .mockReturnValue(mockClient as never);

    try {
      await pushSkillTopicToSupabase(
        makeTopic({
          id: 'topic-roc',
          progress_note: 'Done slide 1-20, need to practice ROC exercises',
        }),
        'user-1',
      );

      expect(upsertCalls[0]).toMatchObject({
        id: 'topic-roc',
        user_id: 'user-1',
        progress_note: 'Done slide 1-20, need to practice ROC exercises',
      });
    } finally {
      spy.mockRestore();
    }
  });

  it('pushes mindmap_data and falls back cleanly when remote column is missing', async () => {
    const upsertCalls: Record<string, unknown>[] = [];
    const mockClient = {
      from: vi.fn().mockImplementation(() => ({
        upsert: async (payload: Record<string, unknown>) => {
          upsertCalls.push(payload);
          if ('mindmap_data' in payload) {
            return {
              error: {
                code: '42703',
                message: 'column "mindmap_data" of relation "skills" does not exist',
              },
            };
          }
          return { error: null };
        },
      })),
    };

    const spy = vi
      .spyOn(supabaseClientModule, 'getSupabaseClient')
      .mockReturnValue(mockClient as never);

    try {
      await pushSkillToSupabase(
        {
          id: 'skill-db',
          name: 'Database System',
          icon: 'layers',
          color: 'sage',
          mindmap_data: { elements: [{ id: 'n1', type: 'rectangle' }], appState: {} },
          order_index: 0,
          created_at: '2026-12-05T08:00:00.000Z',
          updated_at: '2026-12-05T08:00:00.000Z',
          deleted_at: null,
        },
        'user-1',
      );

      expect(upsertCalls).toHaveLength(2);
      expect(upsertCalls[0]).toHaveProperty('mindmap_data');
      expect(upsertCalls[1]).not.toHaveProperty('mindmap_data');
    } finally {
      spy.mockRestore();
    }
  });
});
