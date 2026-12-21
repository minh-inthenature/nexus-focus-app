import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CalendarEventRecord,
  FocusSessionRecord,
  FolderRecord,
  HabitLogRecord,
  HabitRecord,
  NoteRecord,
  SkillRecord,
  SkillTopicRecord,
  TaskRecord,
} from '@/services/storage/db';
import { syncFocusSessionsWithSupabase } from '@/services/storage/focusSessions.repository';
import { syncHabitsWithSupabase } from '@/services/storage/habits.repository';
import { syncSkillsWithSupabase } from '@/services/storage/skills.repository';
import { fetchAllSupabaseRowsForUser } from '../supabasePagination';
import { buildSyncPlan } from '../syncPlanner';
import type { SyncChange } from '../syncTypes';

interface MockDbTables {
  folders: Map<string, FolderRecord>;
  notes: Map<string, NoteRecord>;
  tasks: Map<string, TaskRecord>;
  calendar_events: Map<string, CalendarEventRecord>;
  habits: Map<string, HabitRecord>;
  habit_logs: Map<string, HabitLogRecord>;
  focus_sessions: Map<string, FocusSessionRecord>;
  skills: Map<string, SkillRecord>;
  skill_topics: Map<string, SkillTopicRecord>;
  sync_changes: Map<string, SyncChange>;
  sync_conflicts: Map<string, { id: string } & Record<string, unknown>>;
  drive_note_mappings: Map<string, { id: string } & Record<string, unknown>>;
  attachments: Map<string, { id: string } & Record<string, unknown>>;
}

function makeTable<T extends { id: string }>(store: Map<string, T>) {
  return {
    get: async (id: string) => store.get(id),
    put: async (row: T) => {
      store.set(row.id, row);
    },
    add: async (row: T) => {
      store.set(row.id, row);
    },
    update: async (id: string, patch: Partial<T>) => {
      const existing = store.get(id);
      if (!existing) return 0;
      store.set(id, { ...existing, ...patch });
      return 1;
    },
    delete: async (id: string) => {
      store.delete(id);
    },
    bulkPut: async (rows: T[]) => {
      for (const r of rows) store.set(r.id, r);
    },
    bulkDelete: async (ids: string[]) => {
      for (const id of ids) store.delete(id);
    },
    toArray: async () => Array.from(store.values()),
    filter: (fn: (row: T) => boolean) => ({
      toArray: async () => Array.from(store.values()).filter(fn),
      first: async () => Array.from(store.values()).find(fn),
      count: async () => Array.from(store.values()).filter(fn).length,
      delete: async () => {
        let count = 0;
        for (const [k, v] of store.entries()) {
          if (fn(v)) {
            store.delete(k);
            count += 1;
          }
        }
        return count;
      },
    }),
    where: (field: string) => ({
      equals: (val: unknown) => {
        const matches = (row: T): boolean => {
          if (field === '[entityType+entityId]' && Array.isArray(val)) {
            const rec = row as unknown as { entityType?: unknown; entityId?: unknown };
            return rec.entityType === val[0] && rec.entityId === val[1];
          }
          return (row as unknown as Record<string, unknown>)[field] === val;
        };
        return {
          toArray: async () => Array.from(store.values()).filter(matches),
          first: async () => Array.from(store.values()).find(matches),
          count: async () => Array.from(store.values()).filter(matches).length,
          delete: async () => {
            let count = 0;
            for (const [k, v] of store.entries()) {
              if (matches(v)) {
                store.delete(k);
                count += 1;
              }
            }
            return count;
          },
          modify: async (patch: Partial<T>) => {
            let count = 0;
            for (const [k, v] of store.entries()) {
              if (matches(v)) {
                store.set(k, { ...v, ...patch });
                count += 1;
              }
            }
            return count;
          },
          filter: (fn: (row: T) => boolean) => ({
            toArray: async () =>
              Array.from(store.values()).filter((r) => matches(r) && fn(r)),
            first: async () =>
              Array.from(store.values()).find((r) => matches(r) && fn(r)),
            count: async () =>
              Array.from(store.values()).filter((r) => matches(r) && fn(r)).length,
          }),
        };
      },
      anyOf: (...vals: unknown[]) => {
        const flat = vals.length === 1 && Array.isArray(vals[0]) ? vals[0] : vals;
        const set = new Set(flat);
        const matches = (row: T) =>
          set.has((row as unknown as Record<string, unknown>)[field]);
        return {
          toArray: async () => Array.from(store.values()).filter(matches),
          delete: async () => {
            let count = 0;
            for (const [k, v] of store.entries()) {
              if (matches(v)) {
                store.delete(k);
                count += 1;
              }
            }
            return count;
          },
        };
      },
      notEqual: (val: unknown) => {
        const matches = (row: T) =>
          (row as unknown as Record<string, unknown>)[field] !== val;
        return {
          toArray: async () => Array.from(store.values()).filter(matches),
        };
      },
    }),
  };
}

const mockState = vi.hoisted(() => {
  const tables: MockDbTables = {
    folders: new Map(),
    notes: new Map(),
    tasks: new Map(),
    calendar_events: new Map(),
    habits: new Map(),
    habit_logs: new Map(),
    focus_sessions: new Map(),
    skills: new Map(),
    skill_topics: new Map(),
    sync_changes: new Map(),
    sync_conflicts: new Map(),
    drive_note_mappings: new Map(),
    attachments: new Map(),
  };
  let uuidCounter = 0;
  let supabaseClient: unknown = null;
  return {
    tables,
    nextUuid: () => {
      uuidCounter += 1;
      return `phase1-id-${uuidCounter}`;
    },
    resetUuid: () => {
      uuidCounter = 0;
    },
    getSupabaseClient: () => supabaseClient,
    setSupabaseClient: (c: unknown) => {
      supabaseClient = c;
    },
  };
});

vi.mock('@/services/storage/db', () => ({
  createUuid: () => mockState.nextUuid(),
  db: {
    folders: makeTable(mockState.tables.folders),
    notes: makeTable(mockState.tables.notes),
    tasks: makeTable(mockState.tables.tasks),
    calendar_events: makeTable(mockState.tables.calendar_events),
    habits: makeTable(mockState.tables.habits),
    habit_logs: makeTable(mockState.tables.habit_logs),
    focus_sessions: makeTable(mockState.tables.focus_sessions),
    skills: makeTable(mockState.tables.skills),
    skill_topics: makeTable(mockState.tables.skill_topics),
    sync_changes: makeTable(mockState.tables.sync_changes),
    sync_conflicts: makeTable(mockState.tables.sync_conflicts),
    drive_note_mappings: makeTable(mockState.tables.drive_note_mappings),
    attachments: makeTable(mockState.tables.attachments),
    note_links: makeTable(new Map()),
    tags: makeTable(new Map()),
    note_tags: makeTable(new Map()),
    note_revisions: makeTable(new Map()),
    sync_meta: {
      get: async () => undefined,
      put: async () => undefined,
    },
    transaction: async (
      _mode: string,
      _tables: unknown,
      fn: () => Promise<unknown>,
    ) => fn(),
  },
}));

vi.mock('@/services/auth/supabase.client', () => ({
  getSupabaseClient: () => mockState.getSupabaseClient(),
}));

import { executeSyncCycle } from '../syncExecutor';

function clearTables() {
  for (const map of Object.values(mockState.tables)) {
    map.clear();
  }
  mockState.resetUuid();
}

describe('AUD-002 — failed outbox mutations are never silently marked synced', () => {
  beforeEach(() => {
    clearTables();
  });

  it('keeps task outbox mutation failed across 3 consecutive 503 / JWT / backend errors', async () => {
    const now = '2026-12-20T10:00:00.000Z';
    const task: TaskRecord = {
      id: 'task-aud002',
      userId: 'user-1',
      title: 'Critical offline task',
      status: 'todo',
      priority: 'high',
      tags: [],
      linkedNoteIds: [],
      createdAt: now,
      updatedAt: now,
      revision: 1,
    };
    mockState.tables.tasks.set(task.id, task);
    mockState.tables.sync_changes.set('chg-1', {
      id: 'chg-1',
      entityType: 'task',
      entityId: task.id,
      operation: 'create',
      localRevision: 1,
      createdAt: now,
      status: 'pending',
      retryCount: 0,
    });

    const errors = [
      { code: 'PGRST301', message: 'JWT expired', status: 401 },
      { code: '503', message: 'Service Unavailable', status: 503 },
      { code: '23503', message: 'Backend transient constraint error' },
    ];
    let attempt = 0;

    mockState.setSupabaseClient({
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              range: async () => ({ data: [], error: null }),
            }),
            then: (resolve: (v: { data: unknown[]; error: null }) => void) =>
              resolve({ data: [], error: null }),
          }),
        }),
        upsert: () => {
          if (table === 'tasks') {
            const err = errors[Math.min(attempt, errors.length - 1)]!;
            attempt += 1;
            return {
              select: () => ({
                single: async () => ({ data: null, error: err }),
              }),
            };
          }
          return Promise.resolve({ error: null });
        },
      }),
    });

    for (let i = 0; i < 3; i += 1) {
      const result = await executeSyncCycle('user-1', null);
      expect(result.errorCount).toBeGreaterThan(0);
    }

    const change = mockState.tables.sync_changes.get('chg-1');
    expect(change).toBeDefined();
    expect(change?.status).toBe('failed');
    expect(change?.retryCount).toBe(3);
    expect(mockState.tables.tasks.get(task.id)?.title).toBe(
      'Critical offline task',
    );
  });
});

describe('AUD-003 — Supabase & Drive pagination and incomplete-pull deletion guards', () => {
  beforeEach(() => {
    clearTables();
  });

  it('paginates 2,500 Supabase rows across 3 pages and reports complete', async () => {
    const allRows = Array.from({ length: 2500 }, (_, i) => ({
      id: `row-${String(i).padStart(4, '0')}`,
      user_id: 'user-1',
    }));

    const client = {
      from: () => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              range: async (from: number, to: number) => ({
                data: allRows.slice(from, to + 1),
                error: null,
              }),
            }),
          }),
        }),
      }),
    };

    const result = await fetchAllSupabaseRowsForUser(client, 'habit_logs', 'user-1');
    expect(result.error).toBeNull();
    expect(result.isComplete).toBe(true);
    expect(result.pagesFetched).toBe(3);
    expect(result.data).toHaveLength(2500);
  });

  it('marks fetch incomplete when maxPages cap is hit', async () => {
    const client = {
      from: () => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              range: async (from: number, to: number) => ({
                data: Array.from({ length: to - from + 1 }, (_, i) => ({
                  id: `row-${from + i}`,
                })),
                error: null,
              }),
            }),
          }),
        }),
      }),
    };

    const result = await fetchAllSupabaseRowsForUser(client, 'habit_logs', 'user-1', {
      pageSize: 1000,
      maxPages: 2,
    });
    expect(result.error).toBeNull();
    expect(result.isComplete).toBe(false);
    expect(result.pagesFetched).toBe(2);
    expect(result.data).toHaveLength(2000);
  });

  it('preserves all 2,500 habit logs across 3 paginated Supabase pages without false deletion', async () => {
    const habit: HabitRecord = {
      id: 'habit-1',
      userId: 'user-1',
      title: 'Read daily',
      category: 'Study',
      frequency: 'daily',
      targetDays: [0, 1, 2, 3, 4, 5, 6],
      accentColor: 'sage',
      sortOrder: 0,
      isArchived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    mockState.tables.habits.set(habit.id, habit);

    const remoteLogs = Array.from({ length: 2500 }, (_, i) => {
      const date = new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10);
      return {
        id: `log-${String(i).padStart(4, '0')}`,
        habit_id: habit.id,
        user_id: 'user-1',
        completed_date: date,
        created_at: '2026-01-01T00:00:00.000Z',
      };
    });

    for (const r of remoteLogs) {
      mockState.tables.habit_logs.set(r.id, {
        id: r.id,
        habitId: r.habit_id,
        userId: r.user_id,
        completedDate: r.completed_date,
        createdAt: r.created_at,
      });
    }

    mockState.setSupabaseClient({
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              range: async (from: number, to: number) => {
                if (table === 'habits') {
                  return from === 0
                    ? {
                        data: [
                          {
                            id: habit.id,
                            user_id: 'user-1',
                            title: habit.title,
                            category: habit.category,
                            frequency: habit.frequency,
                            target_days: [...habit.targetDays],
                            accent_color: habit.accentColor,
                            sort_order: 0,
                            is_archived: false,
                            created_at: habit.createdAt,
                            updated_at: habit.updatedAt,
                          },
                        ],
                        error: null,
                      }
                    : { data: [], error: null };
                }
                return { data: remoteLogs.slice(from, to + 1), error: null };
              },
            }),
          }),
        }),
      }),
    });

    await syncHabitsWithSupabase('user-1');
    expect(mockState.tables.habit_logs.size).toBe(2500);
  });

  it('does not delete local habit logs when remote fetch returns an incomplete page', async () => {
    const habit: HabitRecord = {
      id: 'habit-1',
      userId: 'user-1',
      title: 'Exercise',
      category: 'Health',
      frequency: 'daily',
      targetDays: [0, 1, 2, 3, 4, 5, 6],
      accentColor: 'sage',
      sortOrder: 0,
      isArchived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    mockState.tables.habits.set(habit.id, habit);
    mockState.tables.habit_logs.set('local-only-log', {
      id: 'local-only-log',
      habitId: habit.id,
      userId: 'user-1',
      completedDate: '2025-05-10',
      createdAt: '2025-05-10T00:00:00.000Z',
    });

    const paginationMod = await import('../supabasePagination');
    const spy = vi.spyOn(paginationMod, 'fetchAllSupabaseRowsForUser');
    spy.mockImplementation(async (_client, table) => {
      if (table === 'habits') {
        return {
          data: [
            {
              id: habit.id,
              user_id: 'user-1',
              title: habit.title,
              category: habit.category,
              frequency: habit.frequency,
              target_days: [...habit.targetDays],
              accent_color: habit.accentColor,
              sort_order: 0,
              is_archived: false,
              created_at: habit.createdAt,
              updated_at: habit.updatedAt,
            },
          ],
          error: null,
          isComplete: true,
          pagesFetched: 1,
        };
      }
      return {
        data: [],
        error: null,
        isComplete: false,
        pagesFetched: 100,
      };
    });

    mockState.setSupabaseClient({});
    try {
      await syncHabitsWithSupabase('user-1');
      expect(mockState.tables.habit_logs.has('local-only-log')).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it('suppresses false deletions and deleted_remotely conflicts when planner inputs are incomplete', () => {
    const plan = buildSyncPlan({
      localNotes: [
        {
          id: 'note-1',
          folderId: null,
          title: 'Older note',
          content: 'hello',
          isFavorite: false,
          isDaily: false,
          revision: 2,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-02T00:00:00.000Z',
        },
      ],
      localFolders: [],
      localAttachments: [],
      localMappings: [
        {
          id: 'map-1',
          userId: 'user-1',
          localNoteId: 'note-1',
          driveFileId: 'drive-1',
          driveFolderId: 'folder-root',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      pendingChanges: [
        {
          id: 'chg-note-1',
          entityType: 'note',
          entityId: 'note-1',
          operation: 'update',
          localRevision: 2,
          createdAt: '2026-01-02T00:00:00.000Z',
          status: 'pending',
          retryCount: 0,
        },
      ],
      remoteFolders: [],
      remoteMappings: [],
      remoteAttachments: [],
      driveFiles: [],
      localCalendarEvents: [
        {
          id: 'ev-1',
          userId: 'user-1',
          title: 'Historical event',
          startAt: '2025-01-01T10:00:00.000Z',
          endAt: '2025-01-01T11:00:00.000Z',
          allDay: false,
          category: 'study',
          linkedNoteIds: [],
          linkedTaskIds: [],
          createdAt: '2025-01-01T00:00:00.000Z',
          updatedAt: '2025-01-01T00:00:00.000Z',
          revision: 1,
          lastSyncedRevision: 1,
        },
      ],
      remoteCalendarEvents: [],
      includeDriveSync: true,
      remoteDriveFilesComplete: false,
      remoteCalendarEventsComplete: false,
    });

    expect(
      plan.actions.filter((a) => a.type === 'delete_local_calendar_event'),
    ).toHaveLength(0);
    expect(
      plan.actions.filter(
        (a) => a.type === 'record_conflict' && a.reason === 'deleted_remotely',
      ),
    ).toHaveLength(0);
  });

  it('paginates Google Drive GET /notes via nextPageToken and exposes truncated flag', () => {
    const driveApi = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/functions/google-drive-api/index.ts'),
      'utf8',
    );
    expect(driveApi).toContain('nextPageToken');
    expect(driveApi).toContain('pageToken');
    expect(driveApi).toContain('truncated: Boolean(pageToken)');
  });
});

describe('AUD-004 — local_workspace.rs avoids SQL LIKE wildcards and unchecked UTF-8 slicing', () => {
  it('uses exact binary prefix matching via substr() and safe strip_prefix()', () => {
    const rustSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src-tauri/src/local_workspace.rs'),
      'utf8',
    );
    expect(rustSource).not.toMatch(/rel_path\s+LIKE\b/i);
    expect(rustSource).toContain('substr(rel_path, 1, length(');
    expect(rustSource).toContain('strip_prefix(&old_prefix)');
    expect(rustSource).not.toContain('&rel[old_prefix.len()..]');
    expect(rustSource).toContain(
      'fn folder_rename_and_delete_ignore_sql_like_wildcards_and_utf8()',
    );
  });
});

describe('AUD-008 — topological FK sync order and atomic race-condition guards', () => {
  beforeEach(() => {
    clearTables();
  });

  it('pushes skills before folders and tasks so foreign keys remain intact in a single cycle', async () => {
    const now = '2026-12-20T12:00:00.000Z';
    mockState.tables.skills.set('sk-1', {
      id: 'sk-1',
      name: 'Algorithms',
      icon: 'book-open',
      color: 'sage',
      order_index: 0,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    });
    mockState.tables.folders.set('f-1', {
      id: 'f-1',
      name: 'DSA Notes',
      parentId: null,
      skill_id: 'sk-1',
      revision: 1,
      createdAt: now,
      updatedAt: now,
    });
    mockState.tables.tasks.set('t-1', {
      id: 't-1',
      userId: 'user-1',
      title: 'Solve DP',
      status: 'todo',
      priority: 'high',
      tags: [],
      linkedNoteIds: [],
      skill_id: 'sk-1',
      revision: 1,
      createdAt: now,
      updatedAt: now,
    });
    mockState.tables.sync_changes.set('c-skill', {
      id: 'c-skill',
      entityType: 'skills',
      entityId: 'sk-1',
      operation: 'create',
      localRevision: 1,
      createdAt: now,
      status: 'pending',
      retryCount: 0,
    });
    mockState.tables.sync_changes.set('c-folder', {
      id: 'c-folder',
      entityType: 'folder',
      entityId: 'f-1',
      operation: 'create',
      localRevision: 1,
      createdAt: now,
      status: 'pending',
      retryCount: 0,
    });
    mockState.tables.sync_changes.set('c-task', {
      id: 'c-task',
      entityType: 'task',
      entityId: 't-1',
      operation: 'create',
      localRevision: 1,
      createdAt: now,
      status: 'pending',
      retryCount: 0,
    });

    const upsertOrder: string[] = [];
    const upsertPayloads: Array<{ table: string; payload: Record<string, unknown> }> = [];

    mockState.setSupabaseClient({
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              range: async () => ({ data: [], error: null }),
            }),
          }),
        }),
        upsert: (payload: Record<string, unknown>) => {
          upsertOrder.push(table);
          upsertPayloads.push({ table, payload });
          if (table === 'tasks') {
            return {
              select: () => ({
                single: async () => ({
                  data: { revision: 1, updated_at: now },
                  error: null,
                }),
              }),
            };
          }
          return Promise.resolve({ error: null });
        },
      }),
    });

    const result = await executeSyncCycle('user-1', null);
    expect(result).toMatchObject({ errorCount: 0 });

    const skillIdx = upsertOrder.indexOf('skills');
    const folderIdx = upsertOrder.indexOf('sync_folders');
    const taskIdx = upsertOrder.indexOf('tasks');
    expect(skillIdx).toBeGreaterThanOrEqual(0);
    expect(folderIdx).toBeGreaterThan(skillIdx);
    expect(taskIdx).toBeGreaterThan(skillIdx);

    const folderPayload = upsertPayloads.find((p) => p.table === 'sync_folders')?.payload;
    const taskPayload = upsertPayloads.find((p) => p.table === 'tasks')?.payload;
    expect(folderPayload?.skill_id).toBe('sk-1');
    expect(taskPayload?.skill_id).toBe('sk-1');
  });

  it('does not strip skill_id or mark folder synced on FK error 23503', async () => {
    const now = '2026-12-20T12:00:00.000Z';
    mockState.tables.folders.set('f-fk', {
      id: 'f-fk',
      name: 'Linked Folder',
      parentId: null,
      skill_id: 'missing-skill',
      revision: 1,
      createdAt: now,
      updatedAt: now,
    });
    mockState.tables.sync_changes.set('c-fk', {
      id: 'c-fk',
      entityType: 'folder',
      entityId: 'f-fk',
      operation: 'create',
      localRevision: 1,
      createdAt: now,
      status: 'pending',
      retryCount: 0,
    });

    const folderPayloads: Record<string, unknown>[] = [];
    mockState.setSupabaseClient({
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              range: async () => ({ data: [], error: null }),
            }),
          }),
        }),
        upsert: (payload: Record<string, unknown>) => {
          if (table === 'sync_folders') {
            folderPayloads.push(payload);
            return Promise.resolve({
              error: {
                code: '23503',
                message: 'Key (skill_id)=(missing-skill) is not present in table "skills"',
              },
            });
          }
          return Promise.resolve({ error: null });
        },
      }),
    });

    const result = await executeSyncCycle('user-1', null);
    expect(result.errorCount).toBeGreaterThan(0);
    expect(folderPayloads).toHaveLength(1);
    expect(folderPayloads[0]?.skill_id).toBe('missing-skill');
    expect(mockState.tables.sync_changes.get('c-fk')?.status).toBe('failed');
  });

  it('preserves rev 2 task edits typed while rev 1 upsert is in flight', async () => {
    const now = '2026-12-20T12:00:00.000Z';
    mockState.tables.tasks.set('t-race', {
      id: 't-race',
      userId: 'user-1',
      title: 'Rev 1 title',
      status: 'todo',
      priority: 'medium',
      tags: [],
      linkedNoteIds: [],
      revision: 1,
      createdAt: now,
      updatedAt: now,
    });
    mockState.tables.sync_changes.set('c-race', {
      id: 'c-race',
      entityType: 'task',
      entityId: 't-race',
      operation: 'create',
      localRevision: 1,
      createdAt: now,
      status: 'pending',
      retryCount: 0,
    });

    let resolveUpsert!: (v: unknown) => void;
    const upsertGate = new Promise((resolve) => {
      resolveUpsert = resolve;
    });

    mockState.setSupabaseClient({
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              range: async () => ({ data: [], error: null }),
            }),
          }),
        }),
        upsert: () => {
          if (table === 'tasks') {
            return {
              select: () => ({
                single: async () => {
                  await upsertGate;
                  return { data: { revision: 1, updated_at: now }, error: null };
                },
              }),
            };
          }
          return Promise.resolve({ error: null });
        },
      }),
    });

    const syncPromise = executeSyncCycle('user-1', null);
    // Wait until the rev 1 upsert is actively awaiting network response
    await new Promise((r) => setTimeout(r, 20));
    mockState.tables.tasks.set('t-race', {
      ...mockState.tables.tasks.get('t-race')!,
      title: 'Updated while syncing',
      revision: 2,
      updatedAt: '2026-12-20T12:00:05.000Z',
    });
    resolveUpsert(undefined);

    await syncPromise;
    const finalTask = mockState.tables.tasks.get('t-race');
    expect(finalTask?.revision).toBe(2);
    expect(finalTask?.title).toBe('Updated while syncing');
  });

  it('does not overwrite failed local skill edits or syncing/failed focus sessions on remote pull', async () => {
    const oldTs = '2026-12-20T10:00:00.000Z';
    const newTs = '2026-12-20T11:00:00.000Z';

    mockState.tables.skills.set('sk-failed', {
      id: 'sk-failed',
      name: 'Local Failed Skill',
      icon: 'book-open',
      color: 'sage',
      order_index: 0,
      created_at: oldTs,
      updated_at: oldTs,
      deleted_at: null,
    });
    mockState.tables.sync_changes.set('c-sk-failed', {
      id: 'c-sk-failed',
      entityType: 'skills',
      entityId: 'sk-failed',
      operation: 'update',
      localRevision: 2,
      createdAt: oldTs,
      status: 'failed',
      retryCount: 1,
    });

    mockState.tables.focus_sessions.set('fs-syncing', {
      id: 'fs-syncing',
      userId: 'user-1',
      taskId: null,
      taskTitle: 'Local Active Session',
      durationMinutes: 45,
      completedAt: oldTs,
    });
    mockState.tables.sync_changes.set('c-fs-syncing', {
      id: 'c-fs-syncing',
      entityType: 'focus_session',
      entityId: 'fs-syncing',
      operation: 'update',
      localRevision: 2,
      createdAt: oldTs,
      status: 'syncing',
      retryCount: 0,
    });

    mockState.setSupabaseClient({
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              range: async () => {
                if (table === 'skills') {
                  return {
                    data: [
                      {
                        id: 'sk-failed',
                        name: 'Stale Remote Skill',
                        icon: 'book-open',
                        color: 'sage',
                        order_index: 0,
                        created_at: oldTs,
                        updated_at: newTs,
                        deleted_at: null,
                      },
                    ],
                    error: null,
                  };
                }
                if (table === 'focus_sessions') {
                  return {
                    data: [
                      {
                        id: 'fs-syncing',
                        user_id: 'user-1',
                        task_id: null,
                        task_title: 'Stale Remote Session',
                        duration_minutes: 25,
                        completed_at: newTs,
                      },
                    ],
                    error: null,
                  };
                }
                return { data: [], error: null };
              },
            }),
          }),
        }),
      }),
    });

    await syncSkillsWithSupabase('user-1');
    await syncFocusSessionsWithSupabase('user-1');

    expect(mockState.tables.skills.get('sk-failed')?.name).toBe(
      'Local Failed Skill',
    );
    expect(mockState.tables.focus_sessions.get('fs-syncing')?.taskTitle).toBe(
      'Local Active Session',
    );
  });
});
