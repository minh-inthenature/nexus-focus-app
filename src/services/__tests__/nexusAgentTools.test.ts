import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CalendarEventRecord,
  FolderRecord,
  HabitLogRecord,
  HabitRecord,
  NoteRecord,
  SkillRecord,
  SkillTopicRecord,
  TaskRecord,
} from '@/services/storage/db';

const state = vi.hoisted(() => ({
  calendarEvents: [] as CalendarEventRecord[],
  tasks: [] as TaskRecord[],
  notes: [] as NoteRecord[],
  folders: [] as FolderRecord[],
  habits: [] as HabitRecord[],
  habitLogs: [] as HabitLogRecord[],
  skills: [] as SkillRecord[],
  skillTopics: [] as SkillTopicRecord[],
  enqueuedChanges: [] as string[],
  uuidCounter: 0,
}));

vi.mock('@/services/sync/syncQueue', () => ({
  enqueueSyncChangeInTx: async (entityType: string, entityId: string, op: string) => {
    state.enqueuedChanges.push(`${entityType}:${entityId}:${op}`);
  },
  notifySyncQueueMutated: vi.fn(),
}));

vi.mock('@/services/storage/db', () => {
  const makeTable = <T extends { id: string }>(getter: () => T[]) => ({
    filter: (predicate: (item: T) => boolean) => ({
      toArray: async () => getter().filter(predicate),
    }),
    toArray: async () => [...getter()],
    get: async (id: string) => getter().find((item) => item.id === id),
  });

  return {
    createUuid: () => {
      state.uuidCounter += 1;
      return `agent-uuid-${state.uuidCounter}`;
    },
    db: {
      calendar_events: makeTable(() => state.calendarEvents),
      tasks: {
        ...makeTable(() => state.tasks),
        bulkAdd: async (records: TaskRecord[]) => {
          state.tasks.push(...records);
        },
      },
      notes: makeTable(() => state.notes),
      folders: makeTable(() => state.folders),
      habits: makeTable(() => state.habits),
      habit_logs: {
        where: () => ({
          equals: () => ({
            toArray: async () => [],
          }),
        }),
      },
      skills: makeTable(() => state.skills),
      skill_topics: {
        ...makeTable(() => state.skillTopics),
        where: () => ({
          equals: (skillId: string) => ({
            filter: (pred: (t: SkillTopicRecord) => boolean) => ({
              toArray: async () =>
                state.skillTopics.filter(
                  (t) => t.skill_id === skillId && pred(t),
                ),
            }),
          }),
        }),
      },
      sync_changes: {},
      transaction: async (
        _mode: string,
        _tables: unknown,
        fn: () => Promise<void>,
      ) => fn(),
    },
  };
});

vi.mock('@/services/storage/calendarEvents.repository', () => ({
  listCalendarEvents: async () => [...state.calendarEvents],
  createCalendarEvent: async (input: {
    userId?: string;
    title: string;
    startAt: string;
    endAt: string;
    allDay?: boolean;
    category?: 'study' | 'work' | 'personal' | 'meeting' | 'other';
    description?: string;
  }) => {
    const record: CalendarEventRecord = {
      id: 'ev-created-1',
      userId: input.userId || 'local',
      title: input.title,
      startAt: input.startAt,
      endAt: input.endAt,
      allDay: Boolean(input.allDay),
      category: input.category ?? 'study',
      ...(input.description ? { description: input.description } : {}),
      linkedNoteIds: [],
      linkedTaskIds: [],
      createdAt: '2026-12-13T10:00:00.000Z',
      updatedAt: '2026-12-13T10:00:00.000Z',
      revision: 1,
    };
    state.calendarEvents.push(record);
    return record;
  },
  deleteCalendarEvent: async (eventId: string) => {
    state.calendarEvents = state.calendarEvents.filter((e) => e.id !== eventId);
  },
}));

vi.mock('@/services/storage/tasks.repository', () => ({
  listTasks: async () => [...state.tasks],
  createTask: async (input: {
    userId?: string;
    title: string;
    description?: string;
    status?: 'todo' | 'in_progress' | 'done';
    priority?: 'low' | 'medium' | 'high';
    dueDate?: string;
    dueTime?: string;
    category?: string;
    group?: string;
    isBacklog?: boolean;
    isStarred?: boolean;
    tags?: readonly string[];
    linkedNoteIds?: readonly string[];
    skill_id?: string | null;
    topic_id?: string | null;
  }) => {
    state.uuidCounter += 1;
    const id = `agent-uuid-${state.uuidCounter}`;
    const record: TaskRecord = {
      id,
      userId: input.userId || 'local',
      title: input.title,
      ...(input.description ? { description: input.description } : {}),
      status: input.status ?? 'todo',
      priority: input.priority ?? 'medium',
      ...(input.dueDate ? { dueDate: input.dueDate } : {}),
      ...(input.dueTime ? { dueTime: input.dueTime } : {}),
      tags: [...(input.tags ?? [])],
      ...(input.category ? { category: input.category } : {}),
      ...(input.group ? { group: input.group } : {}),
      isBacklog: Boolean(input.isBacklog),
      isStarred: Boolean(input.isStarred),
      linkedNoteIds: [...(input.linkedNoteIds ?? [])],
      ...(input.skill_id ? { skill_id: input.skill_id } : {}),
      ...(input.topic_id ? { topic_id: input.topic_id } : {}),
      createdAt: '2026-12-13T10:00:00.000Z',
      updatedAt: '2026-12-13T10:00:00.000Z',
      revision: 1,
    };
    state.tasks.push(record);
    state.enqueuedChanges.push(`task:${id}:create`);
    return record;
  },
  updateTask: async (
    taskId: string,
    patch: { status?: 'todo' | 'in_progress' | 'done' },
  ) => {
    const idx = state.tasks.findIndex((t) => t.id === taskId);
    if (idx === -1) throw new Error('Task not found.');
    const existing = state.tasks[idx]!;
    const updated: TaskRecord = {
      ...existing,
      ...(patch.status ? { status: patch.status } : {}),
      revision: existing.revision + 1,
    };
    state.tasks[idx] = updated;
    return updated;
  },
  deleteTask: async (taskId: string) => {
    state.tasks = state.tasks.filter((t) => t.id !== taskId);
  },
}));

vi.mock('@/services/storage/notes.repository', () => ({
  listNotes: async () => [...state.notes],
  getNoteById: async (noteId: string) =>
    state.notes.find((n) => n.id === noteId) ?? null,
  createNote: async (input: {
    title?: string;
    content?: string;
    folderId?: string | null;
  }) => {
    const created: NoteRecord = {
      id: 'note-created-1',
      folderId: input.folderId ?? null,
      title: input.title || 'Untitled Note',
      content: input.content || '',
      type: 'markdown',
      isFavorite: false,
      isDaily: false,
      revision: 1,
      createdAt: '2026-12-13T10:00:00.000Z',
      updatedAt: '2026-12-13T10:00:00.000Z',
    };
    state.notes.push(created);
    return created;
  },
  updateNoteContent: async (noteId: string, content: string) => {
    const idx = state.notes.findIndex((n) => n.id === noteId);
    if (idx === -1) throw new Error('Note not found.');
    const existing = state.notes[idx]!;
    const updated: NoteRecord = {
      ...existing,
      content,
      revision: existing.revision + 1,
    };
    state.notes[idx] = updated;
    return updated;
  },
  deleteNote: async (noteId: string) => {
    state.notes = state.notes.filter((n) => n.id !== noteId);
  },
}));

vi.mock('@/services/storage/habits.repository', () => ({
  listHabits: async () => [...state.habits],
  listHabitLogs: async () => [...state.habitLogs],
  toggleHabitLog: async (habitId: string, completedDate: string, userId = 'local') => {
    const existingIdx = state.habitLogs.findIndex(
      (l) => l.habitId === habitId && l.completedDate === completedDate,
    );
    if (existingIdx !== -1) {
      state.habitLogs.splice(existingIdx, 1);
      return { completed: false, log: null };
    }
    const created: HabitLogRecord = {
      id: 'hl-1',
      habitId,
      userId,
      completedDate,
      createdAt: '2026-12-13T10:00:00.000Z',
    };
    state.habitLogs.push(created);
    return { completed: true, log: created };
  },
}));

import { runAgenticGeminiChat } from '../geminiService';
import {
  executeNexusAgentTool,
  NEXUS_AGENT_TOOL_DECLARATIONS,
  undoAgentAction,
} from '../nexusAgentTools';

describe('NEXUS_AGENT_TOOL_DECLARATIONS & executor', () => {
  beforeEach(() => {
    state.calendarEvents = [
      {
        id: 'ev-busy',
        userId: 'u1',
        title: 'Morning Lecture',
        startAt: new Date(2026, 11, 14, 9, 0, 0).toISOString(),
        endAt: new Date(2026, 11, 14, 11, 0, 0).toISOString(),
        allDay: false,
        category: 'study',
        linkedNoteIds: [],
        linkedTaskIds: [],
        createdAt: '2026-12-13T00:00:00.000Z',
        updatedAt: '2026-12-13T00:00:00.000Z',
        revision: 1,
      },
    ];
    state.tasks = [];
    state.folders = [
      {
        id: 'f-phys',
        name: 'Physics 2',
        parentId: null,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ];
    state.notes = [
      {
        id: 'n-existing',
        folderId: 'f-phys',
        title: 'Gauss Law',
        content: '# Gauss Law\nFlux = q/e0',
        type: 'markdown',
        isFavorite: false,
        isDaily: false,
        revision: 1,
        createdAt: '2026-12-10T00:00:00.000Z',
        updatedAt: '2026-12-10T00:00:00.000Z',
      },
    ];
    state.habits = [
      {
        id: 'h-read',
        userId: 'u1',
        title: 'Read 20 pages',
        category: 'Study',
        frequency: 'daily',
        targetDays: [0, 1, 2, 3, 4, 5, 6],
        accentColor: 'sage',
        sortOrder: 0,
        isArchived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ];
    state.habitLogs = [];
    state.skills = [
      {
        id: 'sk-1',
        name: 'Electromagnetism',
        icon: 'atom',
        color: 'sage',
        order_index: 0,
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-01T00:00:00.000Z',
      },
    ];
    state.skillTopics = [
      {
        id: 'tp-1',
        skill_id: 'sk-1',
        section_name: 'Ch 22',
        title: 'Electric Flux',
        is_completed: false,
        order_index: 0,
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-01T00:00:00.000Z',
      },
    ];
    state.enqueuedChanges = [];
    state.uuidCounter = 0;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('declares all 10 required agentic Gemini tools', () => {
    expect(NEXUS_AGENT_TOOL_DECLARATIONS.map((d) => d.name)).toEqual([
      'get_calendar_events',
      'create_calendar_event',
      'get_tasks',
      'create_tasks',
      'update_task_status',
      'search_notes',
      'read_note',
      'create_or_append_note',
      'get_skills_progress',
      'toggle_habit',
    ]);
  });

  it('computes free calendar slots and creates + undoes events, tasks, notes, skills, and habits', async () => {
    const calRes = await executeNexusAgentTool('get_calendar_events', {
      startDate: '2026-12-14',
      endDate: '2026-12-14',
    });
    expect(
      (calRes.response.freeSlotsByDate as Record<string, string[]>)['2026-12-14'],
    ).toEqual(['08:00-09:00', '11:00-22:00']);

    const skillRes = await executeNexusAgentTool('get_skills_progress', {
      skillName: 'Electro',
    });
    expect(skillRes.response.skills).toEqual([
      {
        skillId: 'sk-1',
        name: 'Electromagnetism',
        completed: 0,
        total: 1,
        percentage: 0,
        incompleteTopics: [
          { id: 'tp-1', section: 'Ch 22', title: 'Electric Flux' },
        ],
      },
    ]);

    const taskCreate = await executeNexusAgentTool(
      'create_tasks',
      {
        tasks: [
          {
            title: 'Solve Flux problems',
            dueDate: '2026-12-14',
            priority: 'high',
            skillId: 'sk-1',
            topicId: 'tp-1',
          },
        ],
      },
      { userId: 'u1', activeNoteId: 'n-existing' },
    );
    expect(state.tasks).toHaveLength(1);
    expect(state.tasks[0]?.skill_id).toBe('sk-1');
    expect(taskCreate.action?.kind).toBe('tasks');

    const taskUpd = await executeNexusAgentTool('update_task_status', {
      taskId: state.tasks[0]!.id,
      status: 'done',
    });
    expect(state.tasks[0]?.status).toBe('done');
    await undoAgentAction(taskUpd.action!);
    expect(state.tasks[0]?.status).toBe('todo');
    await undoAgentAction(taskCreate.action!);
    expect(state.tasks).toHaveLength(0);

    const noteAppend = await executeNexusAgentTool('create_or_append_note', {
      mode: 'append',
      noteId: 'n-existing',
      title: 'Gauss Law',
      content: '## Summary\nAdded by AI',
    });
    expect(state.notes[0]?.content).toContain('Added by AI');
    await undoAgentAction(noteAppend.action!);
    expect(state.notes[0]?.content).toBe('# Gauss Law\nFlux = q/e0');

    const habitToggle = await executeNexusAgentTool(
      'toggle_habit',
      { habitName: 'read 20', date: '2026-12-13' },
      { userId: 'u1' },
    );
    expect(state.habitLogs).toHaveLength(1);
    await undoAgentAction(habitToggle.action!);
    expect(state.habitLogs).toHaveLength(0);
  });

  it('executes a multi-turn Gemini functionCall -> functionResponse loop and emits action records', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [
                    {
                      functionCall: {
                        name: 'get_skills_progress',
                        args: { skillName: 'Electro' },
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [
                    {
                      functionCall: {
                        name: 'create_calendar_event',
                        args: {
                          title: 'Study Electric Flux',
                          start: '2026-12-14T19:00:00+07:00',
                          end: '2026-12-14T20:30:00+07:00',
                          category: 'study',
                        },
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [
                    {
                      text: 'Đã lên lịch **Study Electric Flux** từ 19:00 đến 20:30 ngày mai!',
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const activities: Array<string | null> = [];
    let latestActions: unknown[] = [];
    let finalOutput = '';

    await runAgenticGeminiChat({
      apiKey: 'AIzaTest',
      model: 'gemini-4-hydrogen',
      messages: [{ role: 'user', text: 'Schedule study time for Electromagnetism' }],
      userId: 'u1',
      onToolActivity: (label) => activities.push(label),
      onActions: (actions) => {
        latestActions = [...actions];
      },
      onDelta: (delta) => {
        finalOutput += delta;
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(finalOutput).toContain('Study Electric Flux');
    expect(latestActions).toHaveLength(1);
    expect(state.calendarEvents).toHaveLength(2);
    expect(activities[activities.length - 1]).toBeNull();
  });

  it('expands recurring events in get_calendar_events and excludes their hours from freeSlotsByDate', async () => {
    state.calendarEvents.push({
      id: 'ev-weekly-lab',
      userId: 'u1',
      title: 'Physics Lab',
      location: 'Lab 3',
      startAt: new Date(2026, 10, 30, 14, 0, 0).toISOString(),
      endAt: new Date(2026, 10, 30, 16, 0, 0).toISOString(),
      allDay: false,
      category: 'study',
      rrule: 'FREQ=WEEKLY;BYDAY=MO',
      linkedNoteIds: [],
      linkedTaskIds: [],
      createdAt: '2026-11-30T00:00:00.000Z',
      updatedAt: '2026-11-30T00:00:00.000Z',
      revision: 1,
    });

    const res = await executeNexusAgentTool('get_calendar_events', {
      startDate: '2026-12-14',
      endDate: '2026-12-15',
    });

    const events = res.response.events as Array<{
      id: string;
      title: string;
      date: string;
      localTime: string;
      location?: string;
    }>;

    expect(events.map((e) => e.title)).toEqual([
      'Morning Lecture',
      'Physics Lab',
    ]);
    expect(events[1]).toMatchObject({
      id: 'ev-weekly-lab',
      title: 'Physics Lab',
      date: '2026-12-14',
      localTime: '14:00 – 16:00',
      location: 'Lab 3',
    });

    const freeSlots = res.response.freeSlotsByDate as Record<string, string[]>;
    expect(freeSlots['2026-12-14']).toEqual([
      '08:00-09:00',
      '11:00-14:00',
      '16:00-22:00',
    ]);
  });
});
