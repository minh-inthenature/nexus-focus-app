import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { recordMcpAuditLog } from '../services/audit.js';
import { SlidingWindowRateLimiter } from '../services/rateLimit.js';
import {
  mapCalendarEventRow,
  mapNoteRow,
  mapTaskRow,
} from '../services/supabaseMappers.js';
import type { AuthenticatedMcpContext } from '../types.js';
import {
  getTodayDateKey,
  parseRrule,
  validateEventRange,
} from '../utils/calendar.js';
import {
  dateKeySchema,
  errorToolResult,
  formatToolError,
  jsonToolResult,
  MAX_NOTE_CONTENT_BYTES,
  MAX_TEXT_FIELD_CHARS,
  MAX_TITLE_CHARS,
  resolveTimezone,
  safeTimezoneSchema,
  TIME_HHMM_REGEX,
  uuidSchema,
} from '../utils/validation.js';

const WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

function isMissingColumnSchemaError(error: {
  code?: string;
  message?: string;
}): boolean {
  return (
    error.code === 'PGRST204' ||
    error.code === '42703' ||
    /does not exist|schema cache|could not find the/i.test(error.message ?? '')
  );
}

async function upsertCalendarRowWithFallback(
  ctx: AuthenticatedMcpContext,
  fields: {
    id: string;
    title: string;
    description: string | null;
    location: string | null;
    startAt: string;
    endAt: string;
    allDay: boolean;
    timezone: string;
    category: string;
    color: string;
    linkedNoteIds: readonly string[];
    linkedTaskIds: readonly string[];
    rrule: string | null;
    exdates: readonly string[];
    revision: number;
    createdAt: string;
    updatedAt: string;
  },
): Promise<Record<string, unknown>> {
  const migrationPayload: Record<string, unknown> = {
    id: fields.id,
    user_id: ctx.userId,
    title: fields.title,
    description: fields.description,
    location: fields.location,
    start_at: fields.startAt,
    end_at: fields.endAt,
    all_day: fields.allDay,
    timezone: fields.timezone,
    category: fields.category,
    color: fields.color,
    linked_note_ids: [...fields.linkedNoteIds],
    linked_task_ids: [...fields.linkedTaskIds],
    rrule: fields.rrule,
    exdates: [...fields.exdates],
    revision: fields.revision,
    created_at: fields.createdAt,
    updated_at: fields.updatedAt,
    deleted_at: null,
  };

  const canonicalPayload: Record<string, unknown> = {
    id: fields.id,
    user_id: ctx.userId,
    title: fields.title,
    description: fields.description,
    location: fields.location,
    start_time: fields.startAt,
    end_time: fields.endAt,
    all_day: fields.allDay,
    color: fields.color,
    linked_note_id: fields.linkedNoteIds[0] ?? null,
    linked_task_id: fields.linkedTaskIds[0] ?? null,
    rrule: fields.rrule,
    exdates: [...fields.exdates],
    updated_at: fields.updatedAt,
  };

  const migrationNoRrule = { ...migrationPayload };
  delete migrationNoRrule.rrule;
  delete migrationNoRrule.exdates;

  const canonicalNoRrule = { ...canonicalPayload };
  delete canonicalNoRrule.rrule;
  delete canonicalNoRrule.exdates;

  // Always try payloads containing explicit rrule/exdates first so clearing rrule: null persists (AUD-032).
  const candidates = [
    migrationPayload,
    canonicalPayload,
    migrationNoRrule,
    canonicalNoRrule,
  ];

  let lastError: string | null = null;
  for (let i = 0; i < candidates.length; i += 1) {
    const res = await ctx.supabase
      .from('calendar_events')
      .upsert(candidates[i]!, { onConflict: 'id' })
      .select('*')
      .maybeSingle();

    if (!res.error) {
      return (res.data as Record<string, unknown>) ?? candidates[i]!;
    }
    lastError = res.error.message;
    if (!isMissingColumnSchemaError(res.error)) {
      throw new Error(res.error.message);
    }
  }

  throw new Error(lastError ?? 'Failed to write calendar event.');
}

export function registerWriteTools(
  server: McpServer,
  ctx: AuthenticatedMcpContext,
  rateLimiter: SlidingWindowRateLimiter,
): void {
  const { supabase, userId, defaultTimezone } = ctx;

  const guardRateLimit = async (toolName: string, entityType: string) => {
    const check = rateLimiter.checkAndConsume(userId);
    if (!check.allowed) {
      await recordMcpAuditLog(ctx, {
        toolName,
        entityType,
        action: 'reject',
        status: 'rejected',
        summary: `Rate limit exceeded; retry after ${check.retryAfterSeconds}s`,
      });
      return `Write rate limit exceeded. Please wait ${check.retryAfterSeconds}s before retrying.`;
    }
    return null;
  };

  // 1. create_note
  server.registerTool(
    'create_note',
    {
      title: 'Create Nexus Note',
      description:
        'Create a new note in Nexus Cloud Notes (`public.notes`) with revision=1 so offline-first clients pull it automatically.',
      inputSchema: {
        title: z.string().trim().min(1).max(MAX_TITLE_CHARS),
        content: z.string().max(MAX_NOTE_CONTENT_BYTES),
        folderId: z.string().max(120).optional(),
        noteType: z.enum(['markdown', 'code', 'text']).optional(),
        codeLanguage: z
          .enum(['cpp', 'python', 'c', 'typescript', 'javascript'])
          .optional(),
        isFavorite: z.boolean().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ title, content, folderId, noteType, codeLanguage, isFavorite }) => {
      const rateErr = await guardRateLimit('create_note', 'note');
      if (rateErr) return errorToolResult(rateErr);

      try {
        if (folderId) {
          const { data: folderRow, error: folderErr } = await supabase
            .from('sync_folders')
            .select('local_folder_id')
            .eq('user_id', userId)
            .eq('local_folder_id', folderId)
            .is('deleted_at', null)
            .maybeSingle();
          if (folderErr) return errorToolResult(folderErr.message);
          if (!folderRow) {
            await recordMcpAuditLog(ctx, {
              toolName: 'create_note',
              entityType: 'note',
              action: 'reject',
              status: 'rejected',
              summary: `Invalid folderId: ${folderId}`,
            });
            return errorToolResult(`Folder '${folderId}' does not exist.`);
          }
        }

        const nowIso = new Date().toISOString();
        const id = randomUUID();
        const resolvedType = noteType ?? 'markdown';

        const { data, error } = await supabase
          .from('notes')
          .insert({
            id,
            user_id: userId,
            folder_id: folderId ?? null,
            title,
            content,
            note_type: resolvedType,
            code_language: resolvedType === 'code' ? (codeLanguage ?? 'typescript') : null,
            is_favorite: Boolean(isFavorite),
            is_daily: false,
            revision: 1,
            created_at: nowIso,
            updated_at: nowIso,
            deleted_at: null,
          })
          .select('*')
          .single();

        if (error) {
          await recordMcpAuditLog(ctx, {
            toolName: 'create_note',
            entityType: 'note',
            entityId: id,
            action: 'create',
            status: 'error',
            summary: error.message,
          });
          return errorToolResult(error.message);
        }

        const note = mapNoteRow(data as Record<string, unknown>, userId);
        await recordMcpAuditLog(ctx, {
          toolName: 'create_note',
          entityType: 'note',
          entityId: note.id,
          action: 'create',
          status: 'success',
          summary: `Created note "${note.title}"`,
          metadata: { revision: note.revision, type: note.type },
        });

        return jsonToolResult({
          created: true,
          note: {
            id: note.id,
            title: note.title,
            type: note.type,
            folderId: note.folderId,
            revision: note.revision,
            updatedAt: note.updatedAt,
          },
        });
      } catch (err) {
        return errorToolResult(formatToolError(err));
      }
    },
  );

  // 2. update_note
  server.registerTool(
    'update_note',
    {
      title: 'Update Nexus Note',
      description:
        'Safely update or append to an existing active note. Increments `revision` monotonically and enforces optional `expectedRevision` optimistic concurrency.',
      inputSchema: {
        noteId: z.string().min(1).max(120),
        mode: z.enum(['append', 'replace']).default('append'),
        content: z.string().max(MAX_NOTE_CONTENT_BYTES).optional(),
        title: z.string().trim().min(1).max(MAX_TITLE_CHARS).optional(),
        isFavorite: z.boolean().optional(),
        expectedRevision: z.number().int().min(1).optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ noteId, mode, content, title, isFavorite, expectedRevision }) => {
      const rateErr = await guardRateLimit('update_note', 'note');
      if (rateErr) return errorToolResult(rateErr);

      try {
        if (content === undefined && title === undefined && isFavorite === undefined) {
          return errorToolResult('Provide at least one field to update (content, title, or isFavorite).');
        }

        const { data: existingRow, error: fetchErr } = await supabase
          .from('notes')
          .select('*')
          .eq('user_id', userId)
          .eq('id', noteId)
          .is('deleted_at', null)
          .maybeSingle();

        if (fetchErr) return errorToolResult(fetchErr.message);
        if (!existingRow) {
          await recordMcpAuditLog(ctx, {
            toolName: 'update_note',
            entityType: 'note',
            entityId: noteId,
            action: 'reject',
            status: 'rejected',
            summary: 'Note not found or deleted',
          });
          return errorToolResult('Note not found or has been deleted.');
        }

        const existing = mapNoteRow(existingRow as Record<string, unknown>, userId);
        if (expectedRevision !== undefined && existing.revision !== expectedRevision) {
          await recordMcpAuditLog(ctx, {
            toolName: 'update_note',
            entityType: 'note',
            entityId: noteId,
            action: 'reject',
            status: 'rejected',
            summary: `Revision conflict: expected ${expectedRevision}, actual ${existing.revision}`,
          });
          return errorToolResult(
            `Revision conflict: expected revision ${expectedRevision}, but current revision is ${existing.revision}. Re-read the note before retrying.`,
          );
        }

        let nextContent = existing.content;
        if (content !== undefined) {
          if (mode === 'append') {
            nextContent = existing.content.trimEnd()
              ? `${existing.content.trimEnd()}\n\n${content}`
              : content;
          } else {
            nextContent = content;
          }
        }

        if (Buffer.byteLength(nextContent, 'utf8') > MAX_NOTE_CONTENT_BYTES) {
          return errorToolResult(
            `Resulting note content exceeds ${MAX_NOTE_CONTENT_BYTES} bytes limit.`,
          );
        }

        const nextRevision = existing.revision + 1;
        const nowIso = new Date().toISOString();

        const { data: updatedRow, error: updateErr } = await supabase
          .from('notes')
          .update({
            title: title ?? existing.title,
            content: nextContent,
            is_favorite: isFavorite ?? existing.isFavorite,
            revision: nextRevision,
            updated_at: nowIso,
          })
          .eq('user_id', userId)
          .eq('id', noteId)
          .eq('revision', existing.revision)
          .select('*')
          .maybeSingle();

        if (updateErr) return errorToolResult(updateErr.message);
        if (!updatedRow) {
          return errorToolResult('Concurrent modification detected. Please re-read the note and retry.');
        }

        const updated = mapNoteRow(updatedRow as Record<string, unknown>, userId);
        await recordMcpAuditLog(ctx, {
          toolName: 'update_note',
          entityType: 'note',
          entityId: updated.id,
          action: 'update',
          status: 'success',
          summary: `Updated note "${updated.title}" (${mode})`,
          metadata: { fromRevision: existing.revision, toRevision: updated.revision },
        });

        return jsonToolResult({
          updated: true,
          note: {
            id: updated.id,
            title: updated.title,
            revision: updated.revision,
            updatedAt: updated.updatedAt,
          },
        });
      } catch (err) {
        return errorToolResult(formatToolError(err));
      }
    },
  );

  // 3. create_task
  server.registerTool(
    'create_task',
    {
      title: 'Create Nexus Task',
      description:
        'Create a new task in `public.tasks` with revision=1 and optional due date, time, priority, tags, and skill/topic links.',
      inputSchema: {
        title: z.string().trim().min(1).max(MAX_TITLE_CHARS),
        description: z.string().max(MAX_TEXT_FIELD_CHARS).optional(),
        status: z.enum(['todo', 'in_progress', 'done']).optional(),
        priority: z.enum(['low', 'medium', 'high']).optional(),
        startDate: dateKeySchema.optional(),
        dueDate: dateKeySchema.optional(),
        dueTime: z.string().regex(TIME_HHMM_REGEX, 'Expected HH:mm').optional(),
        durationMinutes: z.number().int().min(1).max(1440).optional(),
        tags: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
        category: z.string().trim().max(60).optional(),
        group: z.string().trim().max(80).optional(),
        isBacklog: z.boolean().optional(),
        isStarred: z.boolean().optional(),
        skillId: uuidSchema.optional(),
        topicId: uuidSchema.optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      const rateErr = await guardRateLimit('create_task', 'task');
      if (rateErr) return errorToolResult(rateErr);

      try {
        if (args.startDate && args.dueDate && args.startDate > args.dueDate) {
          return errorToolResult('startDate cannot be later than dueDate.');
        }

        const nowIso = new Date().toISOString();
        const id = randomUUID();
        const status = args.status ?? 'todo';

        const { data, error } = await supabase
          .from('tasks')
          .insert({
            id,
            user_id: userId,
            title: args.title,
            description: args.description ?? null,
            status,
            priority: args.priority ?? 'medium',
            start_date: args.startDate ?? null,
            due_date: args.dueDate ?? null,
            due_time: args.dueTime ?? null,
            duration_minutes: args.durationMinutes ?? null,
            tags: args.tags ?? [],
            category: args.category ?? null,
            group_name: args.group ?? null,
            is_backlog: Boolean(args.isBacklog),
            is_starred: Boolean(args.isStarred),
            linked_note_ids: [],
            skill_id: args.skillId ?? null,
            topic_id: args.topicId ?? null,
            revision: 1,
            created_at: nowIso,
            updated_at: nowIso,
            completed_at: status === 'done' ? nowIso : null,
            deleted_at: null,
          })
          .select('*')
          .single();

        if (error) {
          await recordMcpAuditLog(ctx, {
            toolName: 'create_task',
            entityType: 'task',
            entityId: id,
            action: 'create',
            status: 'error',
            summary: error.message,
          });
          return errorToolResult(error.message);
        }

        const task = mapTaskRow(data as Record<string, unknown>, userId);
        await recordMcpAuditLog(ctx, {
          toolName: 'create_task',
          entityType: 'task',
          entityId: task.id,
          action: 'create',
          status: 'success',
          summary: `Created task "${task.title}"`,
          metadata: { priority: task.priority, dueDate: task.dueDate ?? null },
        });

        return jsonToolResult({ created: true, task });
      } catch (err) {
        return errorToolResult(formatToolError(err));
      }
    },
  );

  // 4. update_task
  server.registerTool(
    'update_task',
    {
      title: 'Update Nexus Task',
      description:
        'Update an existing active task (status, title, description, priority, dates, tags, starred). Increments revision monotonically.',
      inputSchema: {
        taskId: uuidSchema,
        title: z.string().trim().min(1).max(MAX_TITLE_CHARS).optional(),
        description: z.string().max(MAX_TEXT_FIELD_CHARS).nullable().optional(),
        status: z.enum(['todo', 'in_progress', 'done']).optional(),
        priority: z.enum(['low', 'medium', 'high']).optional(),
        startDate: dateKeySchema.nullable().optional(),
        dueDate: dateKeySchema.nullable().optional(),
        dueTime: z
          .string()
          .regex(TIME_HHMM_REGEX, 'Expected HH:mm')
          .nullable()
          .optional(),
        durationMinutes: z.number().int().min(1).max(1440).nullable().optional(),
        isStarred: z.boolean().optional(),
        isBacklog: z.boolean().optional(),
        expectedRevision: z.number().int().min(1).optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      const rateErr = await guardRateLimit('update_task', 'task');
      if (rateErr) return errorToolResult(rateErr);

      try {
        const { data: existingRow, error: fetchErr } = await supabase
          .from('tasks')
          .select('*')
          .eq('user_id', userId)
          .eq('id', args.taskId)
          .is('deleted_at', null)
          .maybeSingle();

        if (fetchErr) return errorToolResult(fetchErr.message);
        if (!existingRow) {
          await recordMcpAuditLog(ctx, {
            toolName: 'update_task',
            entityType: 'task',
            entityId: args.taskId,
            action: 'reject',
            status: 'rejected',
            summary: 'Task not found or deleted',
          });
          return errorToolResult('Task not found or has been deleted.');
        }

        const existing = mapTaskRow(existingRow as Record<string, unknown>, userId);
        if (
          args.expectedRevision !== undefined &&
          existing.revision !== args.expectedRevision
        ) {
          await recordMcpAuditLog(ctx, {
            toolName: 'update_task',
            entityType: 'task',
            entityId: args.taskId,
            action: 'reject',
            status: 'rejected',
            summary: `Revision conflict: expected ${args.expectedRevision}, actual ${existing.revision}`,
          });
          return errorToolResult(
            `Revision conflict: expected ${args.expectedRevision}, actual ${existing.revision}.`,
          );
        }

        const nextStartDate =
          args.startDate === undefined ? existing.startDate ?? null : args.startDate;
        const nextDueDate =
          args.dueDate === undefined ? existing.dueDate ?? null : args.dueDate;
        if (nextStartDate && nextDueDate && nextStartDate > nextDueDate) {
          return errorToolResult('startDate cannot be later than dueDate.');
        }

        const nextStatus = args.status ?? existing.status;
        const nowIso = new Date().toISOString();
        const completedAt =
          nextStatus === 'done'
            ? existing.completedAt ?? nowIso
            : null;
        const nextRevision = existing.revision + 1;

        const { data: updatedRow, error: updateErr } = await supabase
          .from('tasks')
          .update({
            title: args.title ?? existing.title,
            description:
              args.description === undefined
                ? existing.description ?? null
                : args.description,
            status: nextStatus,
            priority: args.priority ?? existing.priority,
            start_date: nextStartDate,
            due_date: nextDueDate,
            due_time:
              args.dueTime === undefined ? existing.dueTime ?? null : args.dueTime,
            duration_minutes:
              args.durationMinutes === undefined
                ? existing.durationMinutes ?? null
                : args.durationMinutes,
            is_starred: args.isStarred ?? existing.isStarred,
            is_backlog: args.isBacklog ?? existing.isBacklog,
            completed_at: completedAt,
            revision: nextRevision,
            updated_at: nowIso,
          })
          .eq('user_id', userId)
          .eq('id', args.taskId)
          .eq('revision', existing.revision)
          .select('*')
          .maybeSingle();

        if (updateErr) return errorToolResult(updateErr.message);
        if (!updatedRow) {
          return errorToolResult('Concurrent modification detected. Re-read the task and retry.');
        }

        const task = mapTaskRow(updatedRow as Record<string, unknown>, userId);
        await recordMcpAuditLog(ctx, {
          toolName: 'update_task',
          entityType: 'task',
          entityId: task.id,
          action: 'update',
          status: 'success',
          summary: `Updated task "${task.title}" (${task.status})`,
          metadata: { fromRevision: existing.revision, toRevision: task.revision },
        });

        return jsonToolResult({ updated: true, task });
      } catch (err) {
        return errorToolResult(formatToolError(err));
      }
    },
  );

  // 5. create_calendar_event
  server.registerTool(
    'create_calendar_event',
    {
      title: 'Create Nexus Calendar Event',
      description:
        'Schedule a calendar event in `public.calendar_events` (ISO-8601 startAt/endAt, optional allDay, category, location, timezone, and RRULE).',
      inputSchema: {
        title: z.string().trim().min(1).max(MAX_TITLE_CHARS),
        startAt: z.string().min(10).max(64).describe('ISO-8601 timestamp with offset or Z.'),
        endAt: z.string().min(10).max(64).describe('ISO-8601 timestamp with offset or Z.'),
        allDay: z.boolean().optional(),
        category: z
          .enum(['study', 'work', 'personal', 'meeting', 'other'])
          .optional(),
        description: z.string().max(MAX_TEXT_FIELD_CHARS).optional(),
        location: z.string().max(240).optional(),
        timezone: safeTimezoneSchema.optional(),
        rrule: z.string().max(300).optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      const rateErr = await guardRateLimit('create_calendar_event', 'calendar_event');
      if (rateErr) return errorToolResult(rateErr);

      try {
        const rangeErr = validateEventRange(args.startAt, args.endAt);
        if (rangeErr) return errorToolResult(rangeErr);

        const tz = resolveTimezone(args.timezone, defaultTimezone);
        if (args.rrule && !parseRrule(args.rrule, tz)) {
          return errorToolResult('Invalid RFC 5545 RRULE string.');
        }

        const nowIso = new Date().toISOString();
        const id = randomUUID();
        const row = await upsertCalendarRowWithFallback(ctx, {
          id,
          title: args.title,
          description: args.description ?? null,
          location: args.location ?? null,
          startAt: new Date(args.startAt).toISOString(),
          endAt: new Date(args.endAt).toISOString(),
          allDay: Boolean(args.allDay),
          timezone: tz,
          category: args.category ?? 'personal',
          color: 'sage',
          linkedNoteIds: [],
          linkedTaskIds: [],
          rrule: args.rrule?.trim() || null,
          exdates: [],
          revision: 1,
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        const event = mapCalendarEventRow(row, userId);
        await recordMcpAuditLog(ctx, {
          toolName: 'create_calendar_event',
          entityType: 'calendar_event',
          entityId: event.id,
          action: 'create',
          status: 'success',
          summary: `Scheduled "${event.title}"`,
          metadata: { startAt: event.startAt, category: event.category },
        });

        return jsonToolResult({ created: true, event });
      } catch (err) {
        return errorToolResult(formatToolError(err));
      }
    },
  );

  // 6. update_calendar_event
  server.registerTool(
    'update_calendar_event',
    {
      title: 'Update Nexus Calendar Event',
      description:
        'Update an existing active calendar event (title, time range, location, description, category, or RRULE) with revision increment.',
      inputSchema: {
        eventId: uuidSchema,
        title: z.string().trim().min(1).max(MAX_TITLE_CHARS).optional(),
        startAt: z.string().min(10).max(64).optional(),
        endAt: z.string().min(10).max(64).optional(),
        allDay: z.boolean().optional(),
        category: z
          .enum(['study', 'work', 'personal', 'meeting', 'other'])
          .optional(),
        description: z.string().max(MAX_TEXT_FIELD_CHARS).nullable().optional(),
        location: z.string().max(240).nullable().optional(),
        timezone: safeTimezoneSchema.optional(),
        rrule: z.string().max(300).nullable().optional(),
        expectedRevision: z.number().int().min(1).optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      const rateErr = await guardRateLimit('update_calendar_event', 'calendar_event');
      if (rateErr) return errorToolResult(rateErr);

      try {
        const { data: existingRow, error: fetchErr } = await supabase
          .from('calendar_events')
          .select('*')
          .eq('user_id', userId)
          .eq('id', args.eventId)
          .is('deleted_at', null)
          .maybeSingle();

        if (fetchErr) return errorToolResult(fetchErr.message);
        if (!existingRow) {
          await recordMcpAuditLog(ctx, {
            toolName: 'update_calendar_event',
            entityType: 'calendar_event',
            entityId: args.eventId,
            action: 'reject',
            status: 'rejected',
            summary: 'Event not found or deleted',
          });
          return errorToolResult('Calendar event not found or has been deleted.');
        }

        const existing = mapCalendarEventRow(
          existingRow as Record<string, unknown>,
          userId,
        );
        if (
          args.expectedRevision !== undefined &&
          existing.revision !== args.expectedRevision
        ) {
          await recordMcpAuditLog(ctx, {
            toolName: 'update_calendar_event',
            entityType: 'calendar_event',
            entityId: args.eventId,
            action: 'reject',
            status: 'rejected',
            summary: `Revision conflict: expected ${args.expectedRevision}, actual ${existing.revision}`,
          });
          return errorToolResult(
            `Revision conflict: expected ${args.expectedRevision}, actual ${existing.revision}.`,
          );
        }

        let nextStart = existing.startAt;
        if (args.startAt) {
          const parsedStart = Date.parse(args.startAt);
          if (!Number.isFinite(parsedStart)) {
            return errorToolResult('Invalid startAt ISO timestamp.');
          }
          nextStart = new Date(parsedStart).toISOString();
        }
        let nextEnd = existing.endAt;
        if (args.endAt) {
          const parsedEnd = Date.parse(args.endAt);
          if (!Number.isFinite(parsedEnd)) {
            return errorToolResult('Invalid endAt ISO timestamp.');
          }
          nextEnd = new Date(parsedEnd).toISOString();
        }
        const rangeErr = validateEventRange(nextStart, nextEnd);
        if (rangeErr) return errorToolResult(rangeErr);

        const tz = resolveTimezone(
          args.timezone ?? existing.timezone,
          defaultTimezone,
        );
        const nextRrule =
          args.rrule === undefined
            ? existing.rrule ?? null
            : args.rrule?.trim() || null;
        if (nextRrule && !parseRrule(nextRrule, tz)) {
          return errorToolResult('Invalid RFC 5545 RRULE string.');
        }

        const nowIso = new Date().toISOString();
        const row = await upsertCalendarRowWithFallback(ctx, {
          id: existing.id,
          title: args.title ?? existing.title,
          description:
            args.description === undefined
              ? existing.description ?? null
              : args.description,
          location:
            args.location === undefined
              ? existing.location ?? null
              : args.location,
          startAt: nextStart,
          endAt: nextEnd,
          allDay: args.allDay ?? existing.allDay,
          timezone: tz,
          category: args.category ?? existing.category,
          color: existing.color ?? 'sage',
          linkedNoteIds: existing.linkedNoteIds,
          linkedTaskIds: existing.linkedTaskIds,
          rrule: nextRrule,
          exdates: existing.exdates ?? [],
          revision: existing.revision + 1,
          createdAt: existing.createdAt,
          updatedAt: nowIso,
        });

        const updated = mapCalendarEventRow(row, userId);
        await recordMcpAuditLog(ctx, {
          toolName: 'update_calendar_event',
          entityType: 'calendar_event',
          entityId: updated.id,
          action: 'update',
          status: 'success',
          summary: `Updated event "${updated.title}"`,
          metadata: {
            fromRevision: existing.revision,
            toRevision: updated.revision,
          },
        });

        return jsonToolResult({ updated: true, event: updated });
      } catch (err) {
        return errorToolResult(formatToolError(err));
      }
    },
  );

  // 7. log_habit_checkin
  server.registerTool(
    'log_habit_checkin',
    {
      title: 'Log Nexus Habit Check-in',
      description:
        'Mark a habit as completed or uncompleted for a specific local date (YYYY-MM-DD).',
      inputSchema: {
        habitId: uuidSchema,
        date: dateKeySchema.optional(),
        completed: z.boolean().default(true),
        timezone: safeTimezoneSchema.optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ habitId, date, completed, timezone }) => {
      const rateErr = await guardRateLimit('log_habit_checkin', 'habit_log');
      if (rateErr) return errorToolResult(rateErr);

      try {
        const tz = resolveTimezone(timezone, defaultTimezone);
        const dateKey = date ?? getTodayDateKey(tz);

        const { data: habitRow, error: habitErr } = await supabase
          .from('habits')
          .select('id, title')
          .eq('user_id', userId)
          .eq('id', habitId)
          .maybeSingle();

        if (habitErr) return errorToolResult(habitErr.message);
        if (!habitRow) {
          return errorToolResult('Habit not found.');
        }

        if (completed) {
          const { data: existingLog, error: logLookupErr } = await supabase
            .from('habit_logs')
            .select('id')
            .eq('user_id', userId)
            .eq('habit_id', habitId)
            .eq('completed_date', dateKey)
            .maybeSingle();

          if (logLookupErr) return errorToolResult(logLookupErr.message);

          if (!existingLog) {
            const { error: insertErr } = await supabase
              .from('habit_logs')
              .insert({
                id: randomUUID(),
                habit_id: habitId,
                user_id: userId,
                completed_date: dateKey,
                created_at: new Date().toISOString(),
              });
            if (insertErr) return errorToolResult(insertErr.message);
          }
        } else {
          const { error: delErr } = await supabase
            .from('habit_logs')
            .delete()
            .eq('user_id', userId)
            .eq('habit_id', habitId)
            .eq('completed_date', dateKey);
          if (delErr) return errorToolResult(delErr.message);
        }

        await recordMcpAuditLog(ctx, {
          toolName: 'log_habit_checkin',
          entityType: 'habit_log',
          entityId: `${habitId}|${dateKey}`,
          action: 'checkin',
          status: 'success',
          summary: `${completed ? 'Checked in' : 'Unchecked'} habit "${String(
            habitRow.title,
          )}" on ${dateKey}`,
        });

        return jsonToolResult({
          habitId,
          habitTitle: String(habitRow.title),
          date: dateKey,
          completed,
        });
      } catch (err) {
        return errorToolResult(formatToolError(err));
      }
    },
  );

  // 8. upsert_skill_topic
  server.registerTool(
    'upsert_skill_topic',
    {
      title: 'Create or Update Skill Roadmap Topic',
      description:
        'Add a new topic or update an existing syllabus topic (title, sectionName, progressNote, isCompleted) under a user’s Skill.',
      inputSchema: {
        skillId: uuidSchema,
        topicId: uuidSchema.optional().describe('Provide to update an existing topic; omit to create a new topic.'),
        title: z.string().trim().min(1).max(MAX_TITLE_CHARS).optional(),
        sectionName: z.string().trim().min(1).max(120).optional(),
        progressNote: z.string().max(MAX_TEXT_FIELD_CHARS).nullable().optional(),
        isCompleted: z.boolean().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ skillId, topicId, title, sectionName, progressNote, isCompleted }) => {
      const rateErr = await guardRateLimit('upsert_skill_topic', 'skill_topic');
      if (rateErr) return errorToolResult(rateErr);

      try {
        const { data: skillRow, error: skillErr } = await supabase
          .from('skills')
          .select('id, name')
          .eq('user_id', userId)
          .eq('id', skillId)
          .is('deleted_at', null)
          .maybeSingle();

        if (skillErr) return errorToolResult(skillErr.message);
        if (!skillRow) {
          return errorToolResult('Skill not found or has been deleted.');
        }

        const nowIso = new Date().toISOString();

        if (topicId) {
          const { data: existingTopic, error: topicErr } = await supabase
            .from('skill_topics')
            .select('*')
            .eq('user_id', userId)
            .eq('skill_id', skillId)
            .eq('id', topicId)
            .is('deleted_at', null)
            .maybeSingle();

          if (topicErr) return errorToolResult(topicErr.message);
          if (!existingTopic) {
            return errorToolResult('Skill topic not found.');
          }

          const nextCompleted =
            isCompleted !== undefined
              ? isCompleted
              : Boolean(existingTopic.is_completed);

          const { data: updated, error: updErr } = await supabase
            .from('skill_topics')
            .update({
              title: title ?? String(existingTopic.title),
              section_name:
                sectionName ?? String(existingTopic.section_name ?? 'General'),
              progress_note:
                progressNote === undefined
                  ? existingTopic.progress_note ?? null
                  : progressNote,
              is_completed: nextCompleted,
              completed_at: nextCompleted
                ? existingTopic.completed_at ?? nowIso
                : null,
              updated_at: nowIso,
            })
            .eq('user_id', userId)
            .eq('id', topicId)
            .select('*')
            .single();

          if (updErr) return errorToolResult(updErr.message);

          await recordMcpAuditLog(ctx, {
            toolName: 'upsert_skill_topic',
            entityType: 'skill_topic',
            entityId: topicId,
            action: 'update',
            status: 'success',
            summary: `Updated topic "${String(updated.title)}" in "${String(skillRow.name)}"`,
          });

          return jsonToolResult({ action: 'updated', topic: updated });
        }

        if (!title) {
          return errorToolResult('title is required when creating a new skill topic.');
        }

        const { data: existingTopics } = await supabase
          .from('skill_topics')
          .select('order_index')
          .eq('user_id', userId)
          .eq('skill_id', skillId)
          .is('deleted_at', null)
          .order('order_index', { ascending: false })
          .limit(1);

        const nextOrder =
          existingTopics && existingTopics[0]
            ? Number(existingTopics[0].order_index ?? 0) + 1
            : 0;

        const newId = randomUUID();
        const completedFlag = Boolean(isCompleted);
        const { data: created, error: insErr } = await supabase
          .from('skill_topics')
          .insert({
            id: newId,
            user_id: userId,
            skill_id: skillId,
            section_name: sectionName ?? 'General',
            title,
            progress_note: progressNote ?? null,
            is_completed: completedFlag,
            completed_at: completedFlag ? nowIso : null,
            order_index: nextOrder,
            created_at: nowIso,
            updated_at: nowIso,
            deleted_at: null,
          })
          .select('*')
          .single();

        if (insErr) return errorToolResult(insErr.message);

        await recordMcpAuditLog(ctx, {
          toolName: 'upsert_skill_topic',
          entityType: 'skill_topic',
          entityId: newId,
          action: 'create',
          status: 'success',
          summary: `Added topic "${title}" to "${String(skillRow.name)}"`,
        });

        return jsonToolResult({ action: 'created', topic: created });
      } catch (err) {
        return errorToolResult(formatToolError(err));
      }
    },
  );
}
