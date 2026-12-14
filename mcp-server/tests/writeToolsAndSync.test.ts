import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMcpHttpHandler } from '../src/httpApp.js';
import { SlidingWindowRateLimiter } from '../src/services/rateLimit.js';
import type { McpServerConfig } from '../src/types.js';
import { createEmptyStore, createMockSupabaseForTokens } from './mockSupabase.js';

function parseToolResult(result: unknown) {
  const res = result as {
    isError?: boolean;
    content: Array<{ type: string; text: string }>;
  };
  return {
    isError: Boolean(res.isError),
    data: JSON.parse(res.content[0]!.text) as Record<string, unknown>,
  };
}

describe('MCP Write Tools, Revision Sync Integrity, Safeguards & Audit Logs', () => {
  const store = createEmptyStore();
  let server: Server;
  let client: Client;

  const config: McpServerConfig = {
    supabaseUrl: 'https://demo.supabase.co',
    supabaseAnonKey: 'anon-test',
    publicUrl: 'https://mcp.nexus.test',
    allowedOrigins: ['https://chatgpt.com'],
    port: 0,
    writeRateLimitPerMinute: 20,
    defaultTimezone: 'Asia/Ho_Chi_Minh',
  };

  beforeAll(async () => {
    store.habits.push({
      id: '44444444-4444-4444-8444-444444444444',
      user_id: 'u1',
      title: 'Deep Work',
      category: 'Focus',
      frequency: 'daily',
      target_days: [0, 1, 2, 3, 4, 5, 6],
      accent_color: 'sage',
      sort_order: 0,
      is_archived: false,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    });

    store.skills.push({
      id: '55555555-5555-4555-8555-555555555555',
      user_id: 'u1',
      name: 'Distributed Systems',
      order_index: 0,
      deleted_at: null,
    });

    const clientFactory = createMockSupabaseForTokens(store, {
      'valid-u1': { id: 'u1', email: 'u1@example.com' },
    });

    const handler = createMcpHttpHandler({
      config,
      clientFactory,
      rateLimiter: new SlidingWindowRateLimiter(20, 60_000),
    });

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
    client = new Client({ name: 'write-test', version: '1.0.0' });
    await client.connect(transport);
  });

  afterAll(async () => {
    await client.close();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('creates and updates notes with monotonic revision increments & optimistic concurrency check', async () => {
    const created = parseToolResult(
      await client.callTool({
        name: 'create_note',
        arguments: {
          title: 'MCP Study Plan',
          content: 'Initial outline',
        },
      }),
    );
    expect(created.isError).toBe(false);
    const note = created.data.note as { id: string; revision: number };
    expect(note.revision).toBe(1);

    const updated = parseToolResult(
      await client.callTool({
        name: 'update_note',
        arguments: {
          noteId: note.id,
          mode: 'append',
          content: '## Week 1\nRead Raft paper',
          expectedRevision: 1,
        },
      }),
    );
    expect(updated.isError).toBe(false);
    expect((updated.data.note as { revision: number }).revision).toBe(2);
    expect(store.notes[0]?.content).toContain('Initial outline\n\n## Week 1');

    // Stale expectedRevision is rejected and audited
    const conflict = parseToolResult(
      await client.callTool({
        name: 'update_note',
        arguments: {
          noteId: note.id,
          mode: 'append',
          content: 'Should fail',
          expectedRevision: 1,
        },
      }),
    );
    expect(conflict.isError).toBe(true);
    expect(String(conflict.data.error)).toContain('Revision conflict');
  });

  it('creates and updates tasks, setting completed_at and validating date ranges', async () => {
    const badRange = parseToolResult(
      await client.callTool({
        name: 'create_task',
        arguments: {
          title: 'Invalid Task',
          startDate: '2026-12-20',
          dueDate: '2026-12-15',
        },
      }),
    );
    expect(badRange.isError).toBe(true);

    const created = parseToolResult(
      await client.callTool({
        name: 'create_task',
        arguments: {
          title: 'Implement Raft election',
          priority: 'high',
          dueDate: '2026-12-16',
        },
      }),
    );
    const task = created.data.task as { id: string; revision: number; status: string };
    expect(task.revision).toBe(1);
    expect(task.status).toBe('todo');

    const updated = parseToolResult(
      await client.callTool({
        name: 'update_task',
        arguments: {
          taskId: task.id,
          status: 'done',
          expectedRevision: 1,
        },
      }),
    );
    const updatedTask = updated.data.task as {
      revision: number;
      status: string;
      completedAt: string | null;
    };
    expect(updatedTask.revision).toBe(2);
    expect(updatedTask.status).toBe('done');
    expect(updatedTask.completedAt).toBeTruthy();
  });

  it('creates and updates calendar events with range and RRULE validation', async () => {
    const invalidEv = parseToolResult(
      await client.callTool({
        name: 'create_calendar_event',
        arguments: {
          title: 'Bad Range',
          startAt: '2026-12-15T12:00:00+07:00',
          endAt: '2026-12-15T10:00:00+07:00',
        },
      }),
    );
    expect(invalidEv.isError).toBe(true);

    const created = parseToolResult(
      await client.callTool({
        name: 'create_calendar_event',
        arguments: {
          title: 'Systems Study Block',
          startAt: '2026-12-15T19:00:00+07:00',
          endAt: '2026-12-15T20:30:00+07:00',
          category: 'study',
          rrule: 'FREQ=WEEKLY;BYDAY=TU',
        },
      }),
    );
    expect(created.isError).toBe(false);
    const ev = created.data.event as { id: string; revision: number };
    expect(ev.revision).toBe(1);

    const updated = parseToolResult(
      await client.callTool({
        name: 'update_calendar_event',
        arguments: {
          eventId: ev.id,
          location: 'Library Quiet Zone',
          expectedRevision: 1,
        },
      }),
    );
    expect(updated.isError).toBe(false);
    expect((updated.data.event as { revision: number }).revision).toBe(2);
  });

  it('logs habit check-ins, upserts skill roadmap topics, and records audit logs', async () => {
    const habitRes = parseToolResult(
      await client.callTool({
        name: 'log_habit_checkin',
        arguments: {
          habitId: '44444444-4444-4444-8444-444444444444',
          date: '2026-12-14',
          completed: true,
        },
      }),
    );
    expect(habitRes.isError).toBe(false);
    expect(store.habit_logs).toHaveLength(1);

    const topicCreated = parseToolResult(
      await client.callTool({
        name: 'upsert_skill_topic',
        arguments: {
          skillId: '55555555-5555-4555-8555-555555555555',
          sectionName: 'Consensus',
          title: 'Raft Log Replication',
          isCompleted: false,
        },
      }),
    );
    expect(topicCreated.isError).toBe(false);
    const topicId = String((topicCreated.data.topic as { id: string }).id);

    const topicUpdated = parseToolResult(
      await client.callTool({
        name: 'upsert_skill_topic',
        arguments: {
          skillId: '55555555-5555-4555-8555-555555555555',
          topicId,
          isCompleted: true,
          progressNote: 'Implemented appendEntries RPC',
        },
      }),
    );
    expect(topicUpdated.isError).toBe(false);
    expect(store.mcp_audit_logs.length).toBeGreaterThanOrEqual(8);
  });

  it('enforces per-user sliding-window write rate limiting', async () => {
    const limiter = new SlidingWindowRateLimiter(2, 60_000);
    expect(limiter.checkAndConsume('u1', 1000).allowed).toBe(true);
    expect(limiter.checkAndConsume('u1', 2000).allowed).toBe(true);
    const blocked = limiter.checkAndConsume('u1', 3000);
    expect(blocked.allowed).toBe(false);
    expect(limiter.checkAndConsume('u2', 3000).allowed).toBe(true);
  });
});
