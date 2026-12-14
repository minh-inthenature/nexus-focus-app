import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AuthenticatedMcpContext, McpCalendarEvent } from '../types.js';
import {
  buildFolderPathMap,
  mapCalendarEventRow,
  mapHabitLogRow,
  mapHabitRow,
  mapNoteRow,
  mapTaskRow,
} from '../services/supabaseMappers.js';
import {
  addDays,
  computeFreeSlotsForDay,
  eventOccursOnDate,
  expandRecurringEventsForWindow,
  formatEventTimeRangeLabel,
  getEventDateRange,
  getTodayDateKey,
} from '../utils/calendar.js';
import {
  buildHabitCompletedSetMap,
  calculateHabitStreak,
  isHabitScheduledOnDate,
} from '../utils/habits.js';
import {
  dateKeySchema,
  errorToolResult,
  formatToolError,
  jsonToolResult,
  resolveTimezone,
  safeTimezoneSchema,
  sanitizeTextSnippet,
} from '../utils/validation.js';

const READ_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export function registerReadTools(
  server: McpServer,
  ctx: AuthenticatedMcpContext,
): void {
  const { supabase, userId, defaultTimezone } = ctx;

  // 1. get_workspace_overview
  server.registerTool(
    'get_workspace_overview',
    {
      title: 'Get Nexus Workspace Overview',
      description:
        'Returns a unified snapshot of the user’s Nexus workspace for a target local date: overdue/today tasks, expanded today + next-7-days calendar events (including recurring events), today’s habits & check-ins, active skills progress, recent focus minutes, and recent note count.',
      inputSchema: {
        date: dateKeySchema
          .optional()
          .describe('Local target date (YYYY-MM-DD). Defaults to today in timezone.'),
        timezone: safeTimezoneSchema
          .optional()
          .describe('IANA timezone (e.g. Asia/Ho_Chi_Minh).'),
      },
      annotations: READ_ANNOTATIONS,
    },
    async ({ date, timezone }) => {
      try {
        const tz = resolveTimezone(timezone, defaultTimezone);
        const todayKey = date ?? getTodayDateKey(tz);
        const upcomingEndKey = addDays(todayKey, 7);
        const sevenDaysAgoIso = new Date(
          Date.now() - 7 * 86_400_000,
        ).toISOString();

        const [
          tasksRes,
          eventsRes,
          habitsRes,
          habitLogsRes,
          skillsRes,
          topicsRes,
          notesRes,
          focusRes,
        ] = await Promise.all([
          supabase
            .from('tasks')
            .select('*')
            .eq('user_id', userId)
            .is('deleted_at', null)
            .neq('status', 'done'),
          supabase
            .from('calendar_events')
            .select('*')
            .eq('user_id', userId)
            .is('deleted_at', null),
          supabase
            .from('habits')
            .select('*')
            .eq('user_id', userId)
            .eq('is_archived', false)
            .order('sort_order', { ascending: true }),
          supabase
            .from('habit_logs')
            .select('*')
            .eq('user_id', userId)
            .eq('completed_date', todayKey),
          supabase
            .from('skills')
            .select('id, name, order_index')
            .eq('user_id', userId)
            .is('deleted_at', null)
            .order('order_index', { ascending: true }),
          supabase
            .from('skill_topics')
            .select('id, skill_id, is_completed')
            .eq('user_id', userId)
            .is('deleted_at', null),
          supabase
            .from('notes')
            .select('id, title, note_type, is_favorite, updated_at')
            .eq('user_id', userId)
            .is('deleted_at', null)
            .order('updated_at', { ascending: false })
            .limit(10),
          supabase
            .from('focus_sessions')
            .select('duration_minutes, completed_at')
            .eq('user_id', userId)
            .gte('completed_at', sevenDaysAgoIso),
        ]);

        const firstError =
          tasksRes.error ||
          eventsRes.error ||
          habitsRes.error ||
          habitLogsRes.error ||
          skillsRes.error ||
          topicsRes.error ||
          notesRes.error ||
          focusRes.error;
        if (firstError) {
          return errorToolResult(firstError.message);
        }

        const tasks = (tasksRes.data ?? []).map((r) =>
          mapTaskRow(r as Record<string, unknown>, userId),
        );
        const overdueTasks = tasks
          .filter((t) => t.dueDate && t.dueDate < todayKey)
          .slice(0, 15);
        const dueTodayTasks = tasks
          .filter((t) => t.dueDate === todayKey)
          .slice(0, 15);

        const rawEvents = (eventsRes.data ?? [])
          .map((r) => mapCalendarEventRow(r as Record<string, unknown>, userId))
          .filter((ev) => ev.id && ev.startAt);
        const expanded = expandRecurringEventsForWindow(
          rawEvents,
          todayKey,
          upcomingEndKey,
          tz,
        );

        const todayEvents = expanded
          .filter((ev) => eventOccursOnDate(ev, todayKey, tz))
          .map((ev) => ({
            id: ev.id,
            title: ev.title,
            localTime: formatEventTimeRangeLabel(ev, tz),
            startAt: ev.startAt,
            endAt: ev.endAt,
            allDay: ev.allDay,
            category: ev.category,
            ...(ev.location ? { location: ev.location } : {}),
          }));

        const upcomingEvents = expanded
          .filter((ev) => {
            const { startDateKey } = getEventDateRange(ev, tz);
            return startDateKey > todayKey && startDateKey <= upcomingEndKey;
          })
          .slice(0, 10)
          .map((ev) => ({
            id: ev.id,
            title: ev.title,
            date: getEventDateRange(ev, tz).startDateKey,
            localTime: formatEventTimeRangeLabel(ev, tz),
            category: ev.category,
            ...(ev.location ? { location: ev.location } : {}),
          }));

        const completedHabitIds = new Set(
          (habitLogsRes.data ?? []).map((l) => String(l.habit_id)),
        );
        const habits = (habitsRes.data ?? [])
          .map((r) => mapHabitRow(r as Record<string, unknown>, userId))
          .filter((h) => isHabitScheduledOnDate(h, todayKey))
          .map((h) => ({
            id: h.id,
            title: h.title,
            category: h.category,
            completedToday: completedHabitIds.has(h.id),
          }));

        const topicsBySkill = new Map<string, { total: number; completed: number }>();
        for (const t of topicsRes.data ?? []) {
          const sid = String(t.skill_id);
          const prev = topicsBySkill.get(sid) ?? { total: 0, completed: 0 };
          topicsBySkill.set(sid, {
            total: prev.total + 1,
            completed: prev.completed + (t.is_completed ? 1 : 0),
          });
        }

        const skills = (skillsRes.data ?? []).map((s) => {
          const counts = topicsBySkill.get(String(s.id)) ?? {
            total: 0,
            completed: 0,
          };
          return {
            id: String(s.id),
            name: String(s.name),
            completedTopics: counts.completed,
            totalTopics: counts.total,
            percentage:
              counts.total > 0
                ? Math.round((counts.completed / counts.total) * 100)
                : 0,
          };
        });

        const focusMinutes7d = (focusRes.data ?? []).reduce(
          (acc, row) => acc + Number(row.duration_minutes ?? 0),
          0,
        );

        return jsonToolResult({
          date: todayKey,
          timezone: tz,
          summary: {
            incompleteTasksCount: tasks.length,
            overdueTasksCount: overdueTasks.length,
            dueTodayTasksCount: dueTodayTasks.length,
            todayEventsCount: todayEvents.length,
            scheduledHabitsCount: habits.length,
            completedHabitsCount: habits.filter((h) => h.completedToday).length,
            focusMinutesLast7Days: focusMinutes7d,
          },
          overdueTasks: overdueTasks.map((t) => ({
            id: t.id,
            title: t.title,
            priority: t.priority,
            status: t.status,
            dueDate: t.dueDate,
          })),
          dueTodayTasks: dueTodayTasks.map((t) => ({
            id: t.id,
            title: t.title,
            priority: t.priority,
            status: t.status,
            ...(t.dueTime ? { dueTime: t.dueTime } : {}),
          })),
          todayEvents,
          upcomingEvents,
          todayHabits: habits,
          skills,
          recentNotes: (notesRes.data ?? []).map((n) => ({
            id: String(n.id),
            title: String(n.title),
            type: String(n.note_type ?? 'markdown'),
            isFavorite: Boolean(n.is_favorite),
            updatedAt: String(n.updated_at),
          })),
        });
      } catch (err) {
        return errorToolResult(formatToolError(err));
      }
    },
  );

  // 2. search_notes
  server.registerTool(
    'search_notes',
    {
      title: 'Search Nexus Notes',
      description:
        'Search active notes by keyword across titles and content, optionally filtered by folderId, noteType, or favoritesOnly. Returns matching note IDs, folder paths, metadata, and snippets.',
      inputSchema: {
        query: z.string().max(200).optional().describe('Keyword to match in title or content.'),
        folderId: z.string().max(120).optional().describe('Filter by folder ID.'),
        favoritesOnly: z.boolean().optional(),
        noteType: z.enum(['markdown', 'code', 'canvas', 'text']).optional(),
        limit: z.number().int().min(1).max(40).optional(),
      },
      annotations: READ_ANNOTATIONS,
    },
    async ({ query, folderId, favoritesOnly, noteType, limit }) => {
      try {
        const maxResults = limit ?? 15;
        const [notesRes, foldersRes] = await Promise.all([
          supabase
            .from('notes')
            .select('*')
            .eq('user_id', userId)
            .is('deleted_at', null)
            .order('updated_at', { ascending: false })
            .limit(250),
          supabase
            .from('sync_folders')
            .select('local_folder_id, name, parent_folder_id, deleted_at')
            .eq('user_id', userId),
        ]);

        if (notesRes.error) return errorToolResult(notesRes.error.message);

        const folderPaths = buildFolderPathMap(
          (foldersRes.data ?? []) as Record<string, unknown>[],
        );
        const q = query?.trim().toLowerCase() ?? '';

        const allNotes = (notesRes.data ?? []).map((r) =>
          mapNoteRow(r as Record<string, unknown>, userId),
        );

        const filtered = allNotes
          .filter((n) => {
            if (folderId && n.folderId !== folderId) return false;
            if (favoritesOnly && !n.isFavorite) return false;
            if (noteType && n.type !== noteType) return false;
            if (!q) return true;
            return (
              n.title.toLowerCase().includes(q) ||
              n.content.toLowerCase().includes(q)
            );
          })
          .slice(0, maxResults)
          .map((n) => ({
            id: n.id,
            title: n.title,
            type: n.type,
            ...(n.language ? { language: n.language } : {}),
            folderId: n.folderId,
            folderPath: n.folderId ? folderPaths.get(n.folderId) ?? null : null,
            isFavorite: n.isFavorite,
            isDaily: n.isDaily,
            revision: n.revision,
            updatedAt: n.updatedAt,
            snippet:
              n.type === 'canvas'
                ? '[Excalidraw canvas diagram]'
                : sanitizeTextSnippet(n.content, 240),
          }));

        return jsonToolResult({ count: filtered.length, notes: filtered });
      } catch (err) {
        return errorToolResult(formatToolError(err));
      }
    },
  );

  // 3. read_note
  server.registerTool(
    'read_note',
    {
      title: 'Read Nexus Note',
      description:
        'Reads the full content and metadata (including revision for safe updates) of a single active note by noteId or exact/partial title.',
      inputSchema: {
        noteId: z.string().max(120).optional().describe('Exact note ID.'),
        title: z.string().max(240).optional().describe('Note title (used if noteId is omitted).'),
      },
      annotations: READ_ANNOTATIONS,
    },
    async ({ noteId, title }) => {
      try {
        if (!noteId && !title?.trim()) {
          return errorToolResult('Provide either noteId or title.');
        }

        let query = supabase
          .from('notes')
          .select('*')
          .eq('user_id', userId)
          .is('deleted_at', null);

        if (noteId) {
          query = query.eq('id', noteId);
        }

        const { data, error } = await query.limit(100);
        if (error) return errorToolResult(error.message);

        const notes = (data ?? []).map((r) =>
          mapNoteRow(r as Record<string, unknown>, userId),
        );

        let target = notes[0];
        if (!noteId && title) {
          const lower = title.trim().toLowerCase();
          target =
            notes.find((n) => n.title.toLowerCase() === lower) ??
            notes.find((n) => n.title.toLowerCase().includes(lower));
        }

        if (!target) {
          return errorToolResult('Note not found.');
        }

        return jsonToolResult({
          id: target.id,
          title: target.title,
          type: target.type,
          ...(target.language ? { language: target.language } : {}),
          folderId: target.folderId,
          isFavorite: target.isFavorite,
          isDaily: target.isDaily,
          dailyDate: target.dailyDate,
          revision: target.revision,
          createdAt: target.createdAt,
          updatedAt: target.updatedAt,
          content: target.content,
        });
      } catch (err) {
        return errorToolResult(formatToolError(err));
      }
    },
  );

  // 4. list_tasks
  server.registerTool(
    'list_tasks',
    {
      title: 'List Nexus Tasks',
      description:
        'List tasks with optional filtering by status, priority, due dates, overdueOnly, skillId, backlog, or keyword query.',
      inputSchema: {
        status: z.enum(['todo', 'in_progress', 'done']).optional(),
        priority: z.enum(['low', 'medium', 'high']).optional(),
        dueBefore: dateKeySchema.optional(),
        dueAfter: dateKeySchema.optional(),
        overdueOnly: z.boolean().optional(),
        skillId: z.string().max(120).optional(),
        includeBacklog: z.boolean().optional(),
        query: z.string().max(200).optional(),
        timezone: safeTimezoneSchema.optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: READ_ANNOTATIONS,
    },
    async ({
      status,
      priority,
      dueBefore,
      dueAfter,
      overdueOnly,
      skillId,
      includeBacklog,
      query,
      timezone,
      limit,
    }) => {
      try {
        const tz = resolveTimezone(timezone, defaultTimezone);
        const todayKey = getTodayDateKey(tz);
        const maxResults = limit ?? 40;

        let dbQuery = supabase
          .from('tasks')
          .select('*')
          .eq('user_id', userId)
          .is('deleted_at', null);

        if (status) dbQuery = dbQuery.eq('status', status);
        if (priority) dbQuery = dbQuery.eq('priority', priority);
        if (skillId) dbQuery = dbQuery.eq('skill_id', skillId);

        const { data, error } = await dbQuery
          .order('updated_at', { ascending: false })
          .limit(300);
        if (error) return errorToolResult(error.message);

        const q = query?.trim().toLowerCase() ?? '';
        const priorityRank: Record<string, number> = {
          high: 0,
          medium: 1,
          low: 2,
        };

        const tasks = (data ?? [])
          .map((r) => mapTaskRow(r as Record<string, unknown>, userId))
          .filter((t) => {
            if (includeBacklog === false && t.isBacklog) return false;
            if (overdueOnly && (!t.dueDate || t.dueDate >= todayKey || t.status === 'done')) {
              return false;
            }
            if (dueBefore && (!t.dueDate || t.dueDate > dueBefore)) return false;
            if (dueAfter && (!t.dueDate || t.dueDate < dueAfter)) return false;
            if (q) {
              const hay = `${t.title} ${t.description ?? ''} ${t.tags.join(' ')}`.toLowerCase();
              if (!hay.includes(q)) return false;
            }
            return true;
          })
          .sort((a, b) => {
            if (Boolean(a.isStarred) !== Boolean(b.isStarred)) {
              return a.isStarred ? -1 : 1;
            }
            const aDue = a.dueDate ?? '9999-12-31';
            const bDue = b.dueDate ?? '9999-12-31';
            if (aDue !== bDue) return aDue.localeCompare(bDue);
            return (priorityRank[a.priority] ?? 1) - (priorityRank[b.priority] ?? 1);
          })
          .slice(0, maxResults);

        return jsonToolResult({ todayKey, count: tasks.length, tasks });
      } catch (err) {
        return errorToolResult(formatToolError(err));
      }
    },
  );

  // 5. get_calendar_events
  server.registerTool(
    'get_calendar_events',
    {
      title: 'Get Nexus Calendar Events',
      description:
        'Read scheduled and recurring calendar events between startDate and endDate (YYYY-MM-DD, up to 31 days), expanded for RRULE/EXDATE in the user’s local timezone, plus available free time slots each day.',
      inputSchema: {
        startDate: dateKeySchema.optional().describe('Start date (YYYY-MM-DD). Defaults to today.'),
        endDate: dateKeySchema.optional().describe('End date (YYYY-MM-DD). Defaults to startDate + 6 days.'),
        timezone: safeTimezoneSchema.optional(),
      },
      annotations: READ_ANNOTATIONS,
    },
    async ({ startDate, endDate, timezone }) => {
      try {
        const tz = resolveTimezone(timezone, defaultTimezone);
        const startKey = startDate ?? getTodayDateKey(tz);
        const endKey =
          endDate && endDate >= startKey ? endDate : addDays(startKey, 6);

        const { data, error } = await supabase
          .from('calendar_events')
          .select('*')
          .eq('user_id', userId)
          .is('deleted_at', null);

        if (error) return errorToolResult(error.message);

        const rawEvents = (data ?? [])
          .map((r) => mapCalendarEventRow(r as Record<string, unknown>, userId))
          .filter((ev) => ev.id && ev.startAt);

        const expandedEvents = expandRecurringEventsForWindow(
          rawEvents,
          startKey,
          endKey,
          tz,
        );

        const days: string[] = [];
        let cursor = startKey;
        for (let i = 0; i < 31; i += 1) {
          days.push(cursor);
          if (cursor >= endKey) break;
          cursor = addDays(cursor, 1);
        }

        const matchedOccurrences = new Set<McpCalendarEvent>();
        const freeSlotsByDate: Record<string, string[]> = {};
        for (const day of days) {
          for (const ev of expandedEvents) {
            if (eventOccursOnDate(ev, day, tz)) {
              matchedOccurrences.add(ev);
            }
          }
          freeSlotsByDate[day] = computeFreeSlotsForDay(expandedEvents, day, tz);
        }

        const events = Array.from(matchedOccurrences)
          .sort((a, b) => {
            const aDate = getEventDateRange(a, tz).startDateKey;
            const bDate = getEventDateRange(b, tz).startDateKey;
            if (aDate !== bDate) return aDate.localeCompare(bDate);
            if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
            return Date.parse(a.startAt) - Date.parse(b.startAt);
          })
          .slice(0, 60)
          .map((ev) => ({
            id: ev.id,
            title: ev.title,
            date: getEventDateRange(ev, tz).startDateKey,
            localTime: formatEventTimeRangeLabel(ev, tz),
            startAt: ev.startAt,
            endAt: ev.endAt,
            allDay: ev.allDay,
            category: ev.category,
            revision: ev.revision,
            ...(ev.location ? { location: ev.location } : {}),
            ...(ev.rrule ? { rrule: ev.rrule } : {}),
          }));

        return jsonToolResult({
          startDate: startKey,
          endDate: days[days.length - 1] ?? endKey,
          timezone: tz,
          count: events.length,
          events,
          freeSlotsByDate,
        });
      } catch (err) {
        return errorToolResult(formatToolError(err));
      }
    },
  );

  // 6. list_habits
  server.registerTool(
    'list_habits',
    {
      title: 'List Nexus Habits',
      description:
        'List active (or archived) habits along with scheduled status for target date, completion state, and current streak.',
      inputSchema: {
        date: dateKeySchema.optional(),
        timezone: safeTimezoneSchema.optional(),
        includeArchived: z.boolean().optional(),
      },
      annotations: READ_ANNOTATIONS,
    },
    async ({ date, timezone, includeArchived }) => {
      try {
        const tz = resolveTimezone(timezone, defaultTimezone);
        const todayKey = date ?? getTodayDateKey(tz);
        const lookbackStart = addDays(todayKey, -90);

        let habitsQuery = supabase
          .from('habits')
          .select('*')
          .eq('user_id', userId)
          .order('sort_order', { ascending: true });

        if (!includeArchived) {
          habitsQuery = habitsQuery.eq('is_archived', false);
        }

        const [habitsRes, logsRes] = await Promise.all([
          habitsQuery,
          supabase
            .from('habit_logs')
            .select('*')
            .eq('user_id', userId)
            .gte('completed_date', lookbackStart)
            .lte('completed_date', todayKey),
        ]);

        if (habitsRes.error) return errorToolResult(habitsRes.error.message);
        if (logsRes.error) return errorToolResult(logsRes.error.message);

        const logs = (logsRes.data ?? []).map((r) =>
          mapHabitLogRow(r as Record<string, unknown>, userId),
        );
        const completedMap = buildHabitCompletedSetMap(logs);

        const habits = (habitsRes.data ?? []).map((r) => {
          const habit = mapHabitRow(r as Record<string, unknown>, userId);
          const completedDates = completedMap.get(habit.id) ?? new Set<string>();
          return {
            id: habit.id,
            title: habit.title,
            ...(habit.description ? { description: habit.description } : {}),
            category: habit.category,
            frequency: habit.frequency,
            targetDays: habit.targetDays,
            isArchived: habit.isArchived,
            scheduledForDate: isHabitScheduledOnDate(habit, todayKey),
            completedOnDate: completedDates.has(todayKey),
            currentStreak: calculateHabitStreak(habit, completedDates, todayKey),
          };
        });

        return jsonToolResult({ date: todayKey, count: habits.length, habits });
      } catch (err) {
        return errorToolResult(formatToolError(err));
      }
    },
  );

  // 7. get_skills_progress
  server.registerTool(
    'get_skills_progress',
    {
      title: 'Get Nexus Skills & Learning Roadmaps',
      description:
        'Retrieve learning roadmaps (skills) and their syllabus topics, completion percentages, and progress notes.',
      inputSchema: {
        skillId: z.string().max(120).optional(),
        skillName: z.string().max(120).optional(),
      },
      annotations: READ_ANNOTATIONS,
    },
    async ({ skillId, skillName }) => {
      try {
        let skillsQuery = supabase
          .from('skills')
          .select('*')
          .eq('user_id', userId)
          .is('deleted_at', null)
          .order('order_index', { ascending: true });

        if (skillId) {
          skillsQuery = skillsQuery.eq('id', skillId);
        }

        const [skillsRes, topicsRes] = await Promise.all([
          skillsQuery,
          supabase
            .from('skill_topics')
            .select('*')
            .eq('user_id', userId)
            .is('deleted_at', null)
            .order('order_index', { ascending: true }),
        ]);

        if (skillsRes.error) return errorToolResult(skillsRes.error.message);
        if (topicsRes.error) return errorToolResult(topicsRes.error.message);

        const q = skillName?.trim().toLowerCase() ?? '';
        const matchedSkills = (skillsRes.data ?? []).filter((s) =>
          q ? String(s.name ?? '').toLowerCase().includes(q) : true,
        );

        const topicsBySkill = new Map<string, Record<string, unknown>[]>();
        for (const t of topicsRes.data ?? []) {
          const sid = String(t.skill_id);
          const list = topicsBySkill.get(sid) ?? [];
          list.push(t as Record<string, unknown>);
          topicsBySkill.set(sid, list);
        }

        const skills = matchedSkills.map((s) => {
          const id = String(s.id);
          const topics = topicsBySkill.get(id) ?? [];
          const completed = topics.filter((t) => Boolean(t.is_completed)).length;
          return {
            id,
            name: String(s.name),
            ...(typeof s.description === 'string' && s.description
              ? { description: s.description }
              : {}),
            ...(typeof s.target_hours === 'number'
              ? { targetHours: s.target_hours }
              : {}),
            completed,
            total: topics.length,
            percentage:
              topics.length > 0
                ? Math.round((completed / topics.length) * 100)
                : 0,
            topics: topics.slice(0, 60).map((t) => ({
              id: String(t.id),
              section: String(t.section_name ?? 'General'),
              title: String(t.title ?? ''),
              isCompleted: Boolean(t.is_completed),
              ...(typeof t.progress_note === 'string' && t.progress_note
                ? { progressNote: t.progress_note }
                : {}),
              orderIndex: Number(t.order_index ?? 0),
            })),
          };
        });

        return jsonToolResult({ count: skills.length, skills });
      } catch (err) {
        return errorToolResult(formatToolError(err));
      }
    },
  );

  // 8. get_focus_sessions
  server.registerTool(
    'get_focus_sessions',
    {
      title: 'Get Nexus Focus Sessions',
      description:
        'Retrieve completed focus timer sessions over the trailing N days with total minutes and per-task summaries.',
      inputSchema: {
        days: z.number().int().min(1).max(90).optional().describe('Trailing days (default 14).'),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: READ_ANNOTATIONS,
    },
    async ({ days, limit }) => {
      try {
        const lookbackDays = days ?? 14;
        const maxResults = limit ?? 30;
        const sinceIso = new Date(
          Date.now() - lookbackDays * 86_400_000,
        ).toISOString();

        const { data, error } = await supabase
          .from('focus_sessions')
          .select('*')
          .eq('user_id', userId)
          .gte('completed_at', sinceIso)
          .order('completed_at', { ascending: false })
          .limit(maxResults);

        if (error) return errorToolResult(error.message);

        const sessions = (data ?? []).map((r) => ({
          id: String(r.id),
          taskId: typeof r.task_id === 'string' ? r.task_id : null,
          taskTitle: typeof r.task_title === 'string' ? r.task_title : null,
          durationMinutes: Number(r.duration_minutes ?? 0),
          completedAt: String(r.completed_at),
        }));

        const totalMinutes = sessions.reduce(
          (sum, s) => sum + s.durationMinutes,
          0,
        );

        return jsonToolResult({
          days: lookbackDays,
          sessionCount: sessions.length,
          totalMinutes,
          sessions,
        });
      } catch (err) {
        return errorToolResult(formatToolError(err));
      }
    },
  );
}
