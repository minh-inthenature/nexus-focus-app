import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CalendarEventRecord,
  HabitLogRecord,
  HabitRecord,
  NoteRecord,
  TaskRecord,
} from '@/services/storage/db';

const mockState = vi.hoisted(() => ({
  tasks: [] as TaskRecord[],
  notes: [] as NoteRecord[],
  habits: [] as HabitRecord[],
  habitLogs: [] as HabitLogRecord[],
  calendarEvents: [] as CalendarEventRecord[],
  enqueuedChanges: [] as Array<{ entityType: string; entityId: string; op: string }>,
  uuidCounter: 0,
}));

vi.mock('@/services/sync/syncQueue', () => ({
  enqueueSyncChangeInTx: async (
    entityType: string,
    entityId: string,
    op: string,
  ) => {
    mockState.enqueuedChanges.push({ entityType, entityId, op });
  },
  notifySyncQueueMutated: vi.fn(),
}));

vi.mock('@/services/storage/db', () => {
  const makeTable = <T,>(getter: () => T[]) => ({
    filter: (predicate: (item: T) => boolean) => ({
      toArray: async () => getter().filter(predicate),
    }),
    toArray: async () => [...getter()],
  });

  return {
    createUuid: () => {
      mockState.uuidCounter += 1;
      return `uuid-${mockState.uuidCounter}`;
    },
    db: {
      tasks: {
        ...makeTable(() => mockState.tasks),
        add: async (record: TaskRecord) => {
          mockState.tasks.push(record);
        },
        bulkAdd: async (records: TaskRecord[]) => {
          mockState.tasks.push(...records);
        },
      },
      notes: makeTable(() => mockState.notes),
      habits: makeTable(() => mockState.habits),
      habit_logs: {
        toArray: async () => [...mockState.habitLogs],
        where: (field: string) => ({
          equals: (val: string) => ({
            toArray: async () =>
              mockState.habitLogs.filter(
                (log) =>
                  field === 'completedDate' && log.completedDate === val,
              ),
          }),
        }),
      },
      calendar_events: makeTable(() => mockState.calendarEvents),
      sync_changes: {},
      transaction: async (
        _mode: string,
        _tables: unknown,
        fn: () => Promise<void>,
      ) => fn(),
      skills: {
        get: async () => undefined,
        toArray: async () => [],
        filter: () => ({ toArray: async () => [] }),
      },
      skill_topics: {
        toArray: async () => [],
        filter: () => ({ toArray: async () => [] }),
        where: () => ({
          equals: () => ({
            filter: () => ({
              toArray: async () => [],
            }),
            toArray: async () => [],
          }),
        }),
      },
    },
  };
});

import {
  buildNexusContext,
  bulkAddPlannedTasksToDexie,
  DEFAULT_GEMINI_MODEL,
  GEMINI_API_KEY_STORAGE_KEY,
  GEMINI_MODEL_OPTIONS,
  GEMINI_MODEL_STORAGE_KEY,
  GeminiApiError,
  generateGeminiContent,
  getStoredGeminiApiKey,
  getStoredGeminiModel,
  isPresetGeminiModel,
  parseTaskPlanFromMessage,
  saveGeminiApiKey,
  saveGeminiModel,
  streamGeminiChat,
} from '../geminiService';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => {
      map.clear();
    },
  };
}

describe('geminiService storage helpers', () => {
  beforeEach(() => {
    const storage = createMemoryStorage();
    vi.stubGlobal('window', { localStorage: storage });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('persists API key under nexus_gemini_api_key, uses gemini-4-hydrogen default, and supports custom model IDs', () => {
    expect(getStoredGeminiApiKey()).toBe('');
    expect(getStoredGeminiModel()).toBe(DEFAULT_GEMINI_MODEL);
    expect(DEFAULT_GEMINI_MODEL).toBe('gemini-4-hydrogen');
    expect(GEMINI_MODEL_OPTIONS.map((o) => o.id)).toEqual([
      'gemini-4-hydrogen',
      'gemini-3.8-flash',
      'gemini-3.6-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemma-4-31b-it',
    ]);
    expect(isPresetGeminiModel('gemini-4-hydrogen')).toBe(true);
    expect(isPresetGeminiModel('gemma-4-27b-it')).toBe(false);

    saveGeminiApiKey('  AIzaTestKey123  ');
    expect(window.localStorage.getItem(GEMINI_API_KEY_STORAGE_KEY)).toBe(
      'AIzaTestKey123',
    );
    expect(getStoredGeminiApiKey()).toBe('AIzaTestKey123');

    saveGeminiModel('gemma-4-27b-it');
    expect(window.localStorage.getItem(GEMINI_MODEL_STORAGE_KEY)).toBe(
      'gemma-4-27b-it',
    );
    expect(getStoredGeminiModel()).toBe('gemma-4-27b-it');

    saveGeminiApiKey('   ');
    expect(getStoredGeminiApiKey()).toBe('');
  });
});

const LONG_NOTE_CONTENT = 'A'.repeat(1200);

describe('buildNexusContext', () => {
  beforeEach(() => {
    mockState.tasks = [
      {
        id: 't-done',
        userId: 'u1',
        title: 'Completed task should be excluded',
        status: 'done',
        priority: 'high',
        dueDate: '2026-12-13',
        tags: [],
        linkedNoteIds: [],
        createdAt: '2026-12-10T08:00:00.000Z',
        updatedAt: '2026-12-13T08:00:00.000Z',
        revision: 1,
      },
      {
        id: 't-today',
        userId: 'u1',
        title: 'Finish Gemini integration',
        description: 'Wire local-first REST client and Dexie snapshot',
        status: 'in_progress',
        priority: 'high',
        dueDate: '2026-12-13',
        tags: ['ai'],
        linkedNoteIds: [],
        createdAt: '2026-12-12T08:00:00.000Z',
        updatedAt: '2026-12-13T09:00:00.000Z',
        revision: 1,
      },
      {
        id: 't-overdue',
        userId: 'u1',
        title: 'Pay internet bill',
        status: 'todo',
        priority: 'medium',
        dueDate: '2026-12-11',
        tags: [],
        linkedNoteIds: [],
        createdAt: '2026-12-10T08:00:00.000Z',
        updatedAt: '2026-12-11T08:00:00.000Z',
        revision: 1,
      },
    ];

    mockState.notes = [
      {
        id: 'note-active',
        folderId: null,
        title: 'Active Architecture Note',
        content: 'Current open note details and action items.',
        type: 'markdown',
        isFavorite: true,
        isDaily: false,
        revision: 1,
        createdAt: '2026-12-10T08:00:00.000Z',
        updatedAt: '2026-12-12T08:00:00.000Z',
      },
      {
        id: 'note-recent',
        folderId: null,
        title: 'Long Recent Note',
        content: LONG_NOTE_CONTENT,
        type: 'markdown',
        isFavorite: false,
        isDaily: false,
        revision: 1,
        createdAt: '2026-12-11T08:00:00.000Z',
        updatedAt: '2026-12-13T10:00:00.000Z',
      },
      {
        id: 'note-canvas',
        folderId: null,
        title: 'System Diagram',
        content: '{"elements":[]}',
        type: 'canvas',
        isFavorite: false,
        isDaily: false,
        revision: 1,
        createdAt: '2026-12-11T08:00:00.000Z',
        updatedAt: '2026-12-13T09:30:00.000Z',
      },
    ];

    mockState.habits = [
      {
        id: 'h-1',
        userId: 'u1',
        title: 'Morning Reading',
        category: 'Study',
        frequency: 'daily',
        targetDays: [0, 1, 2, 3, 4, 5, 6],
        accentColor: 'sage',
        sortOrder: 0,
        isArchived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'h-2',
        userId: 'u1',
        title: 'Workout',
        category: 'Health',
        frequency: 'daily',
        targetDays: [0, 1, 2, 3, 4, 5, 6],
        accentColor: 'amber',
        sortOrder: 1,
        isArchived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ];

    mockState.habitLogs = [
      {
        id: 'hl-1',
        habitId: 'h-1',
        userId: 'u1',
        completedDate: '2026-12-13',
        createdAt: '2026-12-13T07:00:00.000Z',
      },
    ];

    mockState.calendarEvents = [];
  });

  it('assembles incomplete/today tasks, truncated recent notes, prioritized open note, and habit check-in status', async () => {
    const snapshot = await buildNexusContext({
      pathname: '/notes/note-active',
      activeNoteId: 'note-active',
      todayKey: '2026-12-13',
    });

    expect(snapshot.activeNoteTitle).toBe('Active Architecture Note');
    expect(snapshot.summaryCounts).toEqual({
      incompleteTasks: 2,
      todayTasks: 2,
      scheduledHabits: 2,
      completedHabits: 1,
      recentNotes: 3,
    });

    const sys = snapshot.systemInstruction;
    expect(sys).toContain('Finish Gemini integration');
    expect(sys).toContain('Pay internet bill');
    expect(sys).toContain('OVERDUE');
    expect(sys).not.toContain('Completed task should be excluded');
    expect(sys).toContain('### Currently Open Note');
    expect(sys).toContain('Active Architecture Note');
    expect(sys).toContain('[Excalidraw canvas note]');
    expect(sys).toContain('[Done] Morning Reading');
    expect(sys).toContain('[Pending] Workout');
    expect(sys).toContain('### Today’s Calendar Events (0)');
    expect(sys).toContain('- No events scheduled for today.');
    expect(sys).not.toContain(LONG_NOTE_CONTENT);
  });

  it('expands recurring events for today and includes upcoming local-time events in context', async () => {
    mockState.calendarEvents = [
      {
        id: 'ev-rec-class',
        userId: 'u1',
        title: 'Calculus II Class',
        location: 'Room B204',
        startAt: new Date(2026, 10, 30, 8, 30, 0).toISOString(),
        endAt: new Date(2026, 10, 30, 10, 15, 0).toISOString(),
        allDay: false,
        category: 'study',
        rrule: 'FREQ=WEEKLY;BYDAY=MO',
        linkedNoteIds: [],
        linkedTaskIds: [],
        createdAt: '2026-11-30T00:00:00.000Z',
        updatedAt: '2026-11-30T00:00:00.000Z',
        revision: 1,
      },
      {
        id: 'ev-upcoming',
        userId: 'u1',
        title: 'Project Sync',
        startAt: new Date(2026, 11, 16, 14, 0, 0).toISOString(),
        endAt: new Date(2026, 11, 16, 15, 0, 0).toISOString(),
        allDay: false,
        category: 'meeting',
        linkedNoteIds: [],
        linkedTaskIds: [],
        createdAt: '2026-12-10T00:00:00.000Z',
        updatedAt: '2026-12-10T00:00:00.000Z',
        revision: 1,
      },
    ];

    const snapshot = await buildNexusContext({
      pathname: '/calendar',
      todayKey: '2026-12-14',
    });

    const sys = snapshot.systemInstruction;
    expect(sys).toContain('### Today’s Calendar Events (1)');
    expect(sys).toContain(
      '- 08:30 – 10:15 | Calculus II Class (study @ Room B204)',
    );
    expect(sys).toContain('### Upcoming Calendar Events (Next 7 Days: 2)');
    expect(sys).toContain('- 2026-12-16 14:00 – 15:00 | Project Sync (meeting)');
    expect(sys).toContain(
      '- 2026-12-21 08:30 – 10:15 | Calculus II Class (study @ Room B204)',
    );
  });
});

describe('Gemini REST client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('throws MISSING_KEY when no API key is configured', async () => {
    vi.stubGlobal('window', { localStorage: createMemoryStorage() });

    await expect(
      generateGeminiContent({
        messages: [{ role: 'user', text: 'Hello' }],
      }),
    ).rejects.toMatchObject({
      name: 'GeminiApiError',
      code: 'MISSING_KEY',
    });
  });

  it('streams SSE deltas directly from Gemini REST API with systemInstruction and inlineData image', async () => {
    const encoder = new TextEncoder();
    const sseChunks = [
      'data: {"candidates":[{"content":{"parts":[{"text":"Xin "}]}}]}\n\n',
      'data: {"candidates":[{"content":{"parts":[{"text":"chào!"}]}}]}\n\n',
    ];

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of sseChunks) {
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      },
    });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    let accumulated = '';
    await streamGeminiChat({
      apiKey: 'AIzaValidTestKey',
      model: 'gemini-4-hydrogen',
      systemInstruction: 'Workspace context here',
      messages: [
        {
          role: 'user',
          text: 'Check this screenshot',
          imageDataUrl: 'data:image/png;base64,AAAA',
        },
      ],
      onDelta: (delta) => {
        accumulated += delta;
      },
    });

    expect(accumulated).toBe('Xin chào!');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:streamGenerateContent?alt=sse',
    );
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe(
      'AIzaValidTestKey',
    );

    const parsedBody = JSON.parse(String(init.body)) as {
      systemInstruction: { parts: Array<{ text: string }> };
      contents: Array<{
        role: string;
        parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>;
      }>;
    };
    expect(parsedBody.systemInstruction.parts[0]?.text).toBe(
      'Workspace context here',
    );
    expect(parsedBody.contents[0]?.parts[1]?.inlineData).toEqual({
      mimeType: 'image/png',
      data: 'AAAA',
    });
  });

  it('maps invalid key and quota exceeded errors to actionable GeminiApiError codes', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: 400,
              status: 'INVALID_ARGUMENT',
              message: 'API key not valid. Please pass a valid API key.',
            },
          }),
          { status: 400 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: 429,
              status: 'RESOURCE_EXHAUSTED',
              message: 'Quota exceeded.',
            },
          }),
          { status: 429 },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      generateGeminiContent({
        apiKey: 'bad-key',
        model: 'gemini-4-hydrogen',
        messages: [{ role: 'user', text: 'hi' }],
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof GeminiApiError && err.code === 'INVALID_KEY',
    );

    await expect(
      generateGeminiContent({
        apiKey: 'AIzaQuotaKey',
        model: 'gemma-4-31b-it',
        messages: [{ role: 'user', text: 'hi' }],
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof GeminiApiError && err.code === 'QUOTA_EXCEEDED',
    );

    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemma-4-31b-it:generateContent',
    );
  });
});

describe('AI Task Planner parsing & Dexie bulkAdd', () => {
  beforeEach(() => {
    mockState.tasks = [];
    mockState.enqueuedChanges = [];
    mockState.uuidCounter = 0;
  });

  it('extracts nexus-tasks blocks, hides partial streaming blocks, and strips them from displayText', () => {
    const completeRaw = [
      'Dưới đây là kế hoạch học:',
      '',
      '```nexus-tasks',
      JSON.stringify([
        {
          title: 'Ôn lại định luật Gauss',
          description: 'Đọc lại phần mặt cầu đối xứng',
          dueDate: '2026-12-14',
          dueTime: '19:30',
          priority: 'HIGH',
          category: 'Physics',
          tags: ['Physics', 'physics', 'Exam'],
        },
        {
          title: '   ',
          priority: 'low',
        },
      ]),
      '```',
    ].join('\n');

    const parsed = parseTaskPlanFromMessage(completeRaw);
    expect(parsed.displayText).toBe('Dưới đây là kế hoạch học:');
    expect(parsed.isStreamingPlanBlock).toBe(false);
    expect(parsed.tasks).toEqual([
      {
        title: 'Ôn lại định luật Gauss',
        description: 'Đọc lại phần mặt cầu đối xứng',
        dueDate: '2026-12-14',
        dueTime: '19:30',
        priority: 'high',
        status: 'todo',
        category: 'Physics',
        tags: ['physics', 'exam'],
      },
    ]);

    const streamingRaw =
      'Đang lập kế hoạch:\n```nexus-tasks\n[{"title":"Task 1"';
    const streamingParsed = parseTaskPlanFromMessage(streamingRaw);
    expect(streamingParsed.displayText).toBe('Đang lập kế hoạch:');
    expect(streamingParsed.isStreamingPlanBlock).toBe(true);
    expect(streamingParsed.tasks).toEqual([]);
  });

  it('bulk-adds selected tasks directly into Dexie and enqueues sync changes', async () => {
    const created = await bulkAddPlannedTasksToDexie(
      [
        {
          title: 'Giải 5 bài tập Gauss',
          dueDate: '2026-12-14',
          priority: 'high',
          status: 'todo',
          tags: ['Physics'],
        },
        {
          title: 'Tổng hợp công thức',
          priority: 'low',
          status: 'todo',
        },
      ],
      { userId: 'user-1', linkedNoteId: 'note-1' },
    );

    expect(created).toHaveLength(2);
    expect(mockState.tasks).toHaveLength(2);
    expect(mockState.tasks[0]).toMatchObject({
      id: 'uuid-1',
      userId: 'user-1',
      title: 'Giải 5 bài tập Gauss',
      dueDate: '2026-12-14',
      priority: 'high',
      status: 'todo',
      isBacklog: false,
      linkedNoteIds: ['note-1'],
    });
    expect(mockState.tasks[1]).toMatchObject({
      id: 'uuid-2',
      isBacklog: false,
      priority: 'low',
    });
    expect(mockState.enqueuedChanges).toEqual([
      { entityType: 'task', entityId: 'uuid-1', op: 'create' },
      { entityType: 'task', entityId: 'uuid-2', op: 'create' },
    ]);
  });
});
