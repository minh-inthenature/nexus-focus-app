import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createMcpHttpHandler } from '../src/httpApp.js';
import type { McpServerConfig } from '../src/types.js';
import { createEmptyStore, createMockSupabaseForTokens } from './mockSupabase.js';

function parseToolJson(result: unknown): Record<string, unknown> {
  const res = result as { content: Array<{ type: string; text: string }> };
  return JSON.parse(res.content[0]!.text) as Record<string, unknown>;
}

describe('MCP Read-Only Tools (Calendar Recurrence, Notes, Tasks, Habits, Skills, Focus)', () => {
  const store = createEmptyStore();
  let server: Server;
  let client: Client;

  const config: McpServerConfig = {
    supabaseUrl: 'https://demo.supabase.co',
    supabaseAnonKey: 'anon-test',
    publicUrl: 'https://mcp.nexus.test',
    allowedOrigins: ['https://chatgpt.com'],
    port: 0,
    writeRateLimitPerMinute: 30,
    defaultTimezone: 'Asia/Ho_Chi_Minh',
  };

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-14T10:00:00.000Z'));

    store.sync_folders.push({
      id: 'sf-1',
      user_id: 'u1',
      local_folder_id: 'fold-math',
      name: 'Mathematics',
      parent_folder_id: null,
      deleted_at: null,
    });

    store.notes.push({
      id: 'note-1',
      user_id: 'u1',
      folder_id: 'fold-math',
      title: 'Linear Algebra Notes',
      content: '# Eigenvalues\nAx = lambda x',
      note_type: 'markdown',
      is_favorite: true,
      is_daily: false,
      revision: 3,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-14T08:00:00.000Z',
      deleted_at: null,
    });

    store.tasks.push(
      {
        id: '11111111-1111-4111-8111-111111111111',
        user_id: 'u1',
        title: 'Submit Problem Set 4',
        status: 'todo',
        priority: 'high',
        due_date: '2026-12-12',
        tags: ['math'],
        is_starred: true,
        is_backlog: false,
        linked_note_ids: ['note-1'],
        revision: 1,
        created_at: '2026-12-10T00:00:00.000Z',
        updated_at: '2026-12-12T00:00:00.000Z',
        deleted_at: null,
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        user_id: 'u1',
        title: 'Review Lecture Slides',
        status: 'in_progress',
        priority: 'medium',
        due_date: '2026-12-14',
        tags: [],
        is_starred: false,
        is_backlog: false,
        linked_note_ids: [],
        revision: 1,
        created_at: '2026-12-13T00:00:00.000Z',
        updated_at: '2026-12-14T00:00:00.000Z',
        deleted_at: null,
      },
    );

    // Weekly Monday class starting 2026-11-30 08:30-10:15 Asia/Ho_Chi_Minh (+07:00)
    store.calendar_events.push({
      id: '33333333-3333-4333-8333-333333333333',
      user_id: 'u1',
      title: 'Calculus II Class',
      location: 'Room B204',
      start_at: '2026-11-30T01:30:00.000Z', // 08:30 ICT
      end_at: '2026-11-30T03:15:00.000Z',   // 10:15 ICT
      all_day: false,
      timezone: 'Asia/Ho_Chi_Minh',
      category: 'study',
      rrule: 'FREQ=WEEKLY;BYDAY=MO',
      exdates: [],
      linked_note_ids: [],
      linked_task_ids: [],
      revision: 1,
      created_at: '2026-11-30T00:00:00.000Z',
      updated_at: '2026-11-30T00:00:00.000Z',
      deleted_at: null,
    });

    store.habits.push({
      id: '44444444-4444-4444-8444-444444444444',
      user_id: 'u1',
      title: 'Morning Reading',
      category: 'Study',
      frequency: 'daily',
      target_days: [0, 1, 2, 3, 4, 5, 6],
      accent_color: 'sage',
      sort_order: 0,
      is_archived: false,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    });

    store.habit_logs.push(
      {
        id: 'hl-1',
        habit_id: '44444444-4444-4444-8444-444444444444',
        user_id: 'u1',
        completed_date: '2026-12-13',
        created_at: '2026-12-13T07:00:00.000Z',
      },
      {
        id: 'hl-2',
        habit_id: '44444444-4444-4444-8444-444444444444',
        user_id: 'u1',
        completed_date: '2026-12-14',
        created_at: '2026-12-14T07:00:00.000Z',
      },
    );

    store.skills.push({
      id: '55555555-5555-4555-8555-555555555555',
      user_id: 'u1',
      name: 'Electromagnetism',
      order_index: 0,
      deleted_at: null,
    });

    store.skill_topics.push({
      id: '66666666-6666-4666-8666-666666666666',
      user_id: 'u1',
      skill_id: '55555555-5555-4555-8555-555555555555',
      section_name: 'Ch 22',
      title: 'Gauss Law',
      is_completed: true,
      order_index: 0,
      deleted_at: null,
    });

    store.focus_sessions.push({
      id: 'fs-1',
      user_id: 'u1',
      task_id: '22222222-2222-4222-8222-222222222222',
      task_title: 'Review Lecture Slides',
      duration_minutes: 50,
      completed_at: new Date().toISOString(),
    });

    const clientFactory = createMockSupabaseForTokens(store, {
      'valid-u1': { id: 'u1', email: 'u1@example.com' },
    });

    const handler = createMcpHttpHandler({ config, clientFactory });
    server = createServer((req, res) => {
      void handler(req, res);
    });

    const baseUrl = await new Promise<string>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        resolve(`http://127.0.0.1:${addr.port}`);
      });
    });

    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: 'Bearer valid-u1' } },
    });
    client = new Client({ name: 'read-test', version: '1.0.0' });
    await client.connect(transport);
  });

  afterAll(async () => {
    vi.useRealTimers();
    await client.close();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('expands recurring weekly classes in local timezone in get_workspace_overview and get_calendar_events', async () => {
    const overview = parseToolJson(
      await client.callTool({
        name: 'get_workspace_overview',
        arguments: { date: '2026-12-14', timezone: 'Asia/Ho_Chi_Minh' },
      }),
    );

    expect(overview.summary).toMatchObject({
      incompleteTasksCount: 2,
      overdueTasksCount: 1,
      dueTodayTasksCount: 1,
      todayEventsCount: 1,
      scheduledHabitsCount: 1,
      completedHabitsCount: 1,
      focusMinutesLast7Days: 50,
    });

    const todayEvents = overview.todayEvents as Array<{
      title: string;
      localTime: string;
      location: string;
    }>;
    expect(todayEvents[0]).toMatchObject({
      title: 'Calculus II Class',
      localTime: '08:30 – 10:15',
      location: 'Room B204',
    });

    const cal = parseToolJson(
      await client.callTool({
        name: 'get_calendar_events',
        arguments: {
          startDate: '2026-12-14',
          endDate: '2026-12-14',
          timezone: 'Asia/Ho_Chi_Minh',
        },
      }),
    );
    const freeSlots = cal.freeSlotsByDate as Record<string, string[]>;
    expect(freeSlots['2026-12-14']).toEqual(['08:00-08:30', '10:15-22:00']);
  });

  it('searches and reads notes with folderPath resolution', async () => {
    const search = parseToolJson(
      await client.callTool({
        name: 'search_notes',
        arguments: { query: 'Eigenvalues' },
      }),
    );
    const notes = search.notes as Array<{ id: string; folderPath: string }>;
    expect(notes).toHaveLength(1);
    expect(notes[0]?.folderPath).toBe('Mathematics');

    const full = parseToolJson(
      await client.callTool({
        name: 'read_note',
        arguments: { noteId: 'note-1' },
      }),
    );
    expect(full.content).toContain('Ax = lambda x');
    expect(full.revision).toBe(3);
  });

  it('reads tasks, habits streaks, skills progress, and focus sessions', async () => {
    const tasksRes = parseToolJson(
      await client.callTool({
        name: 'list_tasks',
        arguments: { overdueOnly: true },
      }),
    );
    expect((tasksRes.tasks as Array<{ title: string }>).map((t) => t.title)).toEqual([
      'Submit Problem Set 4',
    ]);

    const habitsRes = parseToolJson(
      await client.callTool({
        name: 'list_habits',
        arguments: { date: '2026-12-14' },
      }),
    );
    expect((habitsRes.habits as Array<{ currentStreak: number }>)[0]?.currentStreak).toBe(2);

    const skillsRes = parseToolJson(
      await client.callTool({
        name: 'get_skills_progress',
        arguments: { skillName: 'Electro' },
      }),
    );
    expect((skillsRes.skills as Array<{ percentage: number }>)[0]?.percentage).toBe(100);

    const focusRes = parseToolJson(
      await client.callTool({
        name: 'get_focus_sessions',
        arguments: { days: 7 },
      }),
    );
    expect(focusRes.totalMinutes).toBe(50);
  });
});
