import {
  addDays,
  buildAllDayRange,
  eventOccursOnDate,
  formatEventTimeRangeLabel,
  getEventDateRange,
  getTodayDateKey,
  parseDateKeyToLocal,
} from '@/features/calendar/utils/calendarDateUtils';
import { expandRecurringEventsForWindow } from '@/features/calendar/utils/recurrence';
import { useCalendarStore } from '@/features/calendar/stores/useCalendarStore';
import { useHabitsStore } from '@/features/habits/stores/useHabitsStore';
import { useNotesStore } from '@/features/notes/stores/useNotesStore';
import { computeSkillProgress } from '@/features/skills/useSkillStore';
import { useTasksStore } from '@/features/tasks/stores/useTasksStore';
import { normalizeTaskTags } from '@/features/tasks/utils/taskFilters';
import {
  createCalendarEvent,
  deleteCalendarEvent,
  listCalendarEvents,
} from './storage/calendarEvents.repository';
import type {
  CalendarEventRecord,
  EventCategory,
  TaskPriority,
  TaskRecord,
  TaskStatus,
} from './storage/db';
import { buildFolderPathMap, listFolders } from './storage/folders.repository';
import { listHabits, toggleHabitLog } from './storage/habits.repository';
import {
  createNote,
  deleteNote,
  getNoteById,
  listNotes,
  updateNoteContent,
} from './storage/notes.repository';
import { listSkills, listSkillTopics } from './storage/skills.repository';
import {
  createTask,
  deleteTask,
  listTasks,
  updateTask,
} from './storage/tasks.repository';

export interface GeminiFunctionDeclaration {
  readonly name: string;
  readonly description: string;
  readonly parameters: {
    readonly type: 'OBJECT';
    readonly properties: Record<string, unknown>;
    readonly required?: readonly string[];
  };
}

export type AgentActionUndoPayload =
  | { readonly kind: 'delete_calendar_event'; readonly eventId: string }
  | { readonly kind: 'delete_tasks'; readonly taskIds: readonly string[] }
  | {
      readonly kind: 'restore_task_status';
      readonly taskId: string;
      readonly previousStatus: TaskStatus;
    }
  | { readonly kind: 'delete_note'; readonly noteId: string }
  | {
      readonly kind: 'restore_note_content';
      readonly noteId: string;
      readonly previousContent: string;
    }
  | {
      readonly kind: 'toggle_habit';
      readonly habitId: string;
      readonly date: string;
      readonly userId: string;
    };

export interface AgentActionRecord {
  readonly id: string;
  readonly kind: 'calendar' | 'tasks' | 'note' | 'habit';
  readonly title: string;
  readonly detail: string;
  readonly to: string;
  readonly undo: AgentActionUndoPayload;
}

export const MUTATING_AGENT_TOOLS = new Set<string>([
  'create_calendar_event',
  'create_tasks',
  'update_task_status',
  'create_or_append_note',
  'toggle_habit',
]);

export const MAX_AGENT_CREATE_TASKS_BATCH = 25;

export interface AgentWriteProposal {
  readonly toolName: string;
  readonly args: Record<string, unknown>;
}

export interface AgentToolExecutionContext {
  readonly userId?: string;
  readonly activeNoteId?: string | null;
  readonly pathname?: string;
  readonly confirmWrite?: (
    proposal: AgentWriteProposal,
  ) => Promise<boolean> | boolean;
  readonly requireWriteConfirmation?: boolean;
}

export interface AgentToolExecutionResult {
  readonly response: Record<string, unknown>;
  readonly action?: AgentActionRecord;
}

export const NEXUS_AGENT_TOOL_DECLARATIONS: readonly GeminiFunctionDeclaration[] = [
  {
    name: 'get_calendar_events',
    description:
      'Read scheduled calendar events between startDate and endDate (YYYY-MM-DD) and return available free time slots each day.',
    parameters: {
      type: 'OBJECT',
      properties: {
        startDate: {
          type: 'STRING',
          description: 'Start date in YYYY-MM-DD format.',
        },
        endDate: {
          type: 'STRING',
          description: 'End date in YYYY-MM-DD format.',
        },
      },
      required: ['startDate', 'endDate'],
    },
  },
  {
    name: 'create_calendar_event',
    description:
      'Schedule a study block, deadline, meeting, or event directly into Nexus Calendar (Dexie).',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING', description: 'Event title.' },
        start: {
          type: 'STRING',
          description:
            'Start date/time in ISO-8601 (e.g. 2026-12-14T19:00:00+07:00), YYYY-MM-DD HH:mm, or YYYY-MM-DD for all-day.',
        },
        end: {
          type: 'STRING',
          description:
            'End date/time in ISO-8601, YYYY-MM-DD HH:mm, or YYYY-MM-DD.',
        },
        category: {
          type: 'STRING',
          description: 'One of: study, work, personal, meeting, other.',
        },
        description: {
          type: 'STRING',
          description: 'Optional notes or agenda for the event.',
        },
      },
      required: ['title', 'start', 'end'],
    },
  },
  {
    name: 'get_tasks',
    description:
      'Query Nexus tasks filtered by status, priority, or dueBefore date.',
    parameters: {
      type: 'OBJECT',
      properties: {
        status: {
          type: 'STRING',
          description:
            'Optional filter: todo, in_progress, done, or active (incomplete).',
        },
        priority: {
          type: 'STRING',
          description: 'Optional filter: low, medium, or high.',
        },
        dueBefore: {
          type: 'STRING',
          description: 'Optional inclusive YYYY-MM-DD due date cutoff.',
        },
      },
    },
  },
  {
    name: 'create_tasks',
    description:
      'Bulk-create one or more tasks in Dexie, optionally linking them to a Skill or Topic ID.',
    parameters: {
      type: 'OBJECT',
      properties: {
        tasks: {
          type: 'ARRAY',
          description: 'List of tasks to create.',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING', description: 'Short task title.' },
              description: {
                type: 'STRING',
                description: 'Optional task details.',
              },
              dueDate: {
                type: 'STRING',
                description: 'Optional due date (YYYY-MM-DD).',
              },
              dueTime: {
                type: 'STRING',
                description: 'Optional due time (HH:mm).',
              },
              priority: {
                type: 'STRING',
                description: 'Priority: low, medium, or high.',
              },
              skillId: {
                type: 'STRING',
                description: 'Optional Skill UUID to link this task to.',
              },
              topicId: {
                type: 'STRING',
                description: 'Optional Skill Topic UUID to link this task to.',
              },
              category: { type: 'STRING', description: 'Optional category.' },
              group: { type: 'STRING', description: 'Optional group name.' },
            },
            required: ['title'],
          },
        },
      },
      required: ['tasks'],
    },
  },
  {
    name: 'update_task_status',
    description: 'Mark a task as todo, in_progress, or done.',
    parameters: {
      type: 'OBJECT',
      properties: {
        taskId: { type: 'STRING', description: 'Task UUID.' },
        status: {
          type: 'STRING',
          description: 'New status: todo, in_progress, or done.',
        },
      },
      required: ['taskId', 'status'],
    },
  },
  {
    name: 'search_notes',
    description: 'Search local Nexus notes by keyword or folder name.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Search keyword matching title or content.',
        },
        folderName: {
          type: 'STRING',
          description: 'Optional folder name or path filter.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'read_note',
    description:
      'Read the full Markdown/KaTeX content of a specific note by noteId (or the currently active open note if noteId is omitted).',
    parameters: {
      type: 'OBJECT',
      properties: {
        noteId: {
          type: 'STRING',
          description:
            'Optional Note UUID. Omit to read the currently open note.',
        },
      },
    },
  },
  {
    name: 'create_or_append_note',
    description:
      'Create a new Markdown note (in the requested folder or current active folder) or append structured Markdown/KaTeX content to an existing note.',
    parameters: {
      type: 'OBJECT',
      properties: {
        mode: {
          type: 'STRING',
          description: 'Either "create" or "append".',
        },
        noteId: {
          type: 'STRING',
          description: 'Target Note UUID when mode is "append".',
        },
        folderName: {
          type: 'STRING',
          description:
            'Optional folder name/path when mode is "create" (defaults to active/isolated folder).',
        },
        title: {
          type: 'STRING',
          description: 'Note title (required for create; optional lookup for append).',
        },
        content: {
          type: 'STRING',
          description: 'Markdown/KaTeX body to write or append.',
        },
      },
      required: ['mode', 'title', 'content'],
    },
  },
  {
    name: 'get_skills_progress',
    description:
      'Inspect Skills, completion percentage, and incomplete syllabus topics.',
    parameters: {
      type: 'OBJECT',
      properties: {
        skillName: {
          type: 'STRING',
          description: 'Optional skill name filter.',
        },
      },
    },
  },
  {
    name: 'toggle_habit',
    description: 'Check in or toggle a daily habit by name for a given date.',
    parameters: {
      type: 'OBJECT',
      properties: {
        habitName: { type: 'STRING', description: 'Habit title.' },
        date: {
          type: 'STRING',
          description: 'Optional YYYY-MM-DD local date (defaults to today).',
        },
      },
      required: ['habitName'],
    },
  },
];

const TOOL_ACTIVITY_LABELS: Record<string, string> = {
  get_calendar_events: 'Checking calendar & free slots…',
  create_calendar_event: 'Scheduling calendar event…',
  get_tasks: 'Reading tasks…',
  create_tasks: 'Creating tasks in Dexie…',
  update_task_status: 'Updating task status…',
  search_notes: 'Searching notes…',
  read_note: 'Reading note content…',
  create_or_append_note: 'Writing to note…',
  get_skills_progress: 'Checking skills & topics…',
  toggle_habit: 'Updating habit check-in…',
};

export function formatToolActivityLabel(toolName: string): string {
  return TOOL_ACTIVITY_LABELS[toolName] ?? `Running ${toolName}…`;
}

function makeActionId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

async function safeRefresh(fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch {
    // Ignore store refresh failures in headless test runs
  }
}

function formatMinutesHHMM(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(1440, totalMinutes));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function computeFreeSlotsForDay(
  events: readonly CalendarEventRecord[],
  dateKey: string,
): string[] {
  const dayStart = parseDateKeyToLocal(dateKey);
  const dayStartMs = dayStart.getTime();
  const windowStartMin = 8 * 60; // 08:00
  const windowEndMin = 22 * 60; // 22:00

  const busy: Array<{ start: number; end: number }> = [];
  for (const ev of events) {
    if (ev.allDay || !eventOccursOnDate(ev, dateKey)) continue;
    const s = Math.round((Date.parse(ev.startAt) - dayStartMs) / 60000);
    const e = Math.round((Date.parse(ev.endAt) - dayStartMs) / 60000);
    const clampedStart = Math.max(windowStartMin, s);
    const clampedEnd = Math.min(windowEndMin, e);
    if (clampedEnd > clampedStart) {
      busy.push({ start: clampedStart, end: clampedEnd });
    }
  }

  busy.sort((a, b) => a.start - b.start);

  const free: string[] = [];
  let cursor = windowStartMin;
  for (const block of busy) {
    if (block.start - cursor >= 30) {
      free.push(`${formatMinutesHHMM(cursor)}-${formatMinutesHHMM(block.start)}`);
    }
    cursor = Math.max(cursor, block.end);
  }
  if (windowEndMin - cursor >= 30) {
    free.push(`${formatMinutesHHMM(cursor)}-${formatMinutesHHMM(windowEndMin)}`);
  }
  return free;
}

function parseDateTimeInput(raw: string): {
  iso: string;
  dateKey: string;
  isDateOnly: boolean;
} | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const base = parseDateKeyToLocal(trimmed);
    return {
      iso: base.toISOString(),
      dateKey: trimmed,
      isDateOnly: true,
    };
  }
  const normalized = trimmed.includes(' ') && !trimmed.includes('T')
    ? trimmed.replace(' ', 'T')
    : trimmed;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) return null;
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, '0');
  const d = String(parsed.getDate()).padStart(2, '0');
  return {
    iso: parsed.toISOString(),
    dateKey: `${y}-${m}-${d}`,
    isDateOnly: false,
  };
}

const VALID_CATEGORIES = new Set<EventCategory>([
  'study',
  'work',
  'personal',
  'meeting',
  'other',
]);
const VALID_PRIORITIES = new Set<TaskPriority>(['low', 'medium', 'high']);
const VALID_STATUSES = new Set<TaskStatus>(['todo', 'in_progress', 'done']);

export async function executeNexusAgentTool(
  name: string,
  rawArgs: Record<string, unknown>,
  context: AgentToolExecutionContext = {},
): Promise<AgentToolExecutionResult> {
  const userId = context.userId || 'local';
  const todayKey = getTodayDateKey();

  // AUD-013: Confirmation gate for mutating AI agent tools.
  if (MUTATING_AGENT_TOOLS.has(name)) {
    if (context.confirmWrite) {
      const approved = await context.confirmWrite({
        toolName: name,
        args: rawArgs,
      });
      if (!approved) {
        return {
          response: {
            ok: false,
            cancelled: true,
            error: 'Action rejected by user confirmation.',
          },
        };
      }
    } else if (context.requireWriteConfirmation) {
      return {
        response: {
          ok: false,
          requiresConfirmation: true,
          error: 'User confirmation is required before modifying workspace data.',
        },
      };
    }
  }

  switch (name) {
    case 'get_calendar_events': {
      const startDate =
        typeof rawArgs.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawArgs.startDate)
          ? rawArgs.startDate
          : todayKey;
      const endDate =
        typeof rawArgs.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawArgs.endDate)
          ? rawArgs.endDate
          : addDays(startDate, 6);

      const allEvents = (await listCalendarEvents()).filter(
        (e) => !e.deletedAt,
      );
      const expandedEvents = expandRecurringEventsForWindow(
        allEvents,
        startDate,
        endDate,
      );

      const days: string[] = [];
      let cursor = startDate;
      for (let i = 0; i < 31; i += 1) {
        days.push(cursor);
        if (cursor >= endDate) break;
        cursor = addDays(cursor, 1);
      }

      const matchedOccurrences = new Set<CalendarEventRecord>();
      const freeSlotsByDate: Record<string, string[]> = {};
      for (const day of days) {
        for (const ev of expandedEvents) {
          if (eventOccursOnDate(ev, day)) {
            matchedOccurrences.add(ev);
          }
        }
        freeSlotsByDate[day] = computeFreeSlotsForDay(expandedEvents, day);
      }

      const matchedEvents = Array.from(matchedOccurrences)
        .sort((a, b) => {
          const aDate = getEventDateRange(a).startDateKey;
          const bDate = getEventDateRange(b).startDateKey;
          if (aDate !== bDate) return aDate.localeCompare(bDate);
          if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
          return Date.parse(a.startAt) - Date.parse(b.startAt);
        })
        .slice(0, 40)
        .map((ev) => ({
          id: ev.id,
          title: ev.title,
          date: getEventDateRange(ev).startDateKey,
          localTime: formatEventTimeRangeLabel(ev),
          startAt: ev.startAt,
          endAt: ev.endAt,
          allDay: ev.allDay,
          category: ev.category,
          ...(ev.location ? { location: ev.location } : {}),
        }));

      return {
        response: {
          startDate,
          endDate,
          events: matchedEvents,
          freeSlotsByDate,
        },
      };
    }

    case 'create_calendar_event': {
      const title =
        typeof rawArgs.title === 'string' ? rawArgs.title.trim() : '';
      const startRaw =
        typeof rawArgs.start === 'string' ? rawArgs.start.trim() : '';
      const endRaw = typeof rawArgs.end === 'string' ? rawArgs.end.trim() : '';
      const parsedStart = parseDateTimeInput(startRaw);
      const parsedEnd = parseDateTimeInput(endRaw);

      if (!title || !parsedStart || !parsedEnd) {
        return {
          response: {
            error: 'Valid title, start, and end date/time are required.',
          },
        };
      }

      const rawCat =
        typeof rawArgs.category === 'string'
          ? (rawArgs.category.toLowerCase() as EventCategory)
          : 'study';
      const category: EventCategory = VALID_CATEGORIES.has(rawCat)
        ? rawCat
        : 'study';
      const description =
        typeof rawArgs.description === 'string' && rawArgs.description.trim()
          ? rawArgs.description.trim()
          : undefined;

      const allDay = parsedStart.isDateOnly && parsedEnd.isDateOnly;
      const range = allDay
        ? buildAllDayRange(parsedStart.dateKey, parsedEnd.dateKey)
        : { startAt: parsedStart.iso, endAt: parsedEnd.iso };

      const created = await createCalendarEvent({
        userId,
        title,
        startAt: range.startAt,
        endAt: range.endAt,
        allDay,
        category,
        ...(description ? { description } : {}),
        ...(context.activeNoteId
          ? { linkedNoteIds: [context.activeNoteId] }
          : {}),
      });

      await safeRefresh(() => useCalendarStore.getState().refreshEvents());

      return {
        response: {
          status: 'created',
          event: {
            id: created.id,
            title: created.title,
            startAt: created.startAt,
            endAt: created.endAt,
            category: created.category,
          },
        },
        action: {
          id: makeActionId('cal'),
          kind: 'calendar',
          title: 'Scheduled event',
          detail: `${created.title} (${parsedStart.dateKey})`,
          to: `/calendar?date=${parsedStart.dateKey}&eventId=${created.id}`,
          undo: { kind: 'delete_calendar_event', eventId: created.id },
        },
      };
    }

    case 'get_tasks': {
      const statusArg =
        typeof rawArgs.status === 'string' ? rawArgs.status.toLowerCase() : '';
      const priorityArg =
        typeof rawArgs.priority === 'string'
          ? rawArgs.priority.toLowerCase()
          : '';
      const dueBefore =
        typeof rawArgs.dueBefore === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawArgs.dueBefore)
          ? rawArgs.dueBefore
          : undefined;

      let list = (await listTasks()).filter((t) => !t.deletedAt);
      if (statusArg === 'active') {
        list = list.filter((t) => t.status !== 'done');
      } else if (VALID_STATUSES.has(statusArg as TaskStatus)) {
        list = list.filter((t) => t.status === statusArg);
      }
      if (VALID_PRIORITIES.has(priorityArg as TaskPriority)) {
        list = list.filter((t) => t.priority === priorityArg);
      }
      if (dueBefore) {
        list = list.filter((t) => Boolean(t.dueDate && t.dueDate <= dueBefore));
      }

      list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

      return {
        response: {
          totalMatched: list.length,
          tasks: list.slice(0, 40).map((t) => ({
            id: t.id,
            title: t.title,
            description: t.description,
            status: t.status,
            priority: t.priority,
            dueDate: t.dueDate,
            dueTime: t.dueTime,
            category: t.category,
            group: t.group,
            skillId: t.skill_id,
            topicId: t.topic_id,
          })),
        },
      };
    }

    case 'create_tasks': {
      const rawTasks = Array.isArray(rawArgs.tasks) ? rawArgs.tasks : [];
      if (rawTasks.length > MAX_AGENT_CREATE_TASKS_BATCH) {
        return {
          response: {
            ok: false,
            error: `Batch limit exceeded: maximum ${MAX_AGENT_CREATE_TASKS_BATCH} tasks per request.`,
          },
        };
      }
      const linkedNoteIds = context.activeNoteId ? [context.activeNoteId] : [];
      const records: TaskRecord[] = [];

      for (const item of rawTasks) {
        if (!item || typeof item !== 'object') continue;
        const obj = item as Record<string, unknown>;
        const title = typeof obj.title === 'string' ? obj.title.trim() : '';
        if (!title) continue;

        const description =
          typeof obj.description === 'string' && obj.description.trim()
            ? obj.description.trim().slice(0, 500)
            : undefined;
        const dueDate =
          typeof obj.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.dueDate.trim())
            ? obj.dueDate.trim()
            : undefined;
        const dueTime =
          typeof obj.dueTime === 'string' && /^\d{2}:\d{2}$/.test(obj.dueTime.trim())
            ? obj.dueTime.trim()
            : undefined;
        const rawPriority =
          typeof obj.priority === 'string'
            ? (obj.priority.toLowerCase() as TaskPriority)
            : 'medium';
        const priority: TaskPriority = VALID_PRIORITIES.has(rawPriority)
          ? rawPriority
          : 'medium';
        const skillId =
          typeof obj.skillId === 'string' && obj.skillId.trim()
            ? obj.skillId.trim()
            : undefined;
        const topicId =
          typeof obj.topicId === 'string' && obj.topicId.trim()
            ? obj.topicId.trim()
            : undefined;
        const category =
          typeof obj.category === 'string' && obj.category.trim()
            ? obj.category.trim().slice(0, 60)
            : undefined;
        const group =
          typeof obj.group === 'string' && obj.group.trim()
            ? obj.group.trim().slice(0, 60)
            : undefined;

        const created = await createTask({
          userId,
          title: title.slice(0, 180),
          ...(description ? { description } : {}),
          status: 'todo',
          priority,
          ...(dueDate ? { dueDate } : {}),
          ...(dueTime ? { dueTime } : {}),
          tags: normalizeTaskTags([]),
          ...(category ? { category } : {}),
          ...(group ? { group } : {}),
          isBacklog: false,
          isStarred: false,
          linkedNoteIds,
          ...(skillId ? { skill_id: skillId } : {}),
          ...(topicId ? { topic_id: topicId } : {}),
        });
        records.push(created);
      }

      if (records.length === 0) {
        return { response: { error: 'No valid tasks provided to create.' } };
      }

      await safeRefresh(() => useTasksStore.getState().refreshTasks());

      const summaryTitles = records
        .slice(0, 2)
        .map((r) => r.title)
        .join(', ');
      const extraCount = records.length > 2 ? ` +${records.length - 2} more` : '';

      return {
        response: {
          status: 'created',
          count: records.length,
          tasks: records.map((r) => ({
            id: r.id,
            title: r.title,
            dueDate: r.dueDate,
            priority: r.priority,
          })),
        },
        action: {
          id: makeActionId('tasks'),
          kind: 'tasks',
          title: `Created ${records.length} task${records.length === 1 ? '' : 's'}`,
          detail: `${summaryTitles}${extraCount}`,
          to: records.length === 1 && records[0] ? `/tasks?taskId=${records[0].id}` : '/tasks',
          undo: {
            kind: 'delete_tasks',
            taskIds: records.map((r) => r.id),
          },
        },
      };
    }

    case 'update_task_status': {
      const taskId =
        typeof rawArgs.taskId === 'string' ? rawArgs.taskId.trim() : '';
      const rawStatus =
        typeof rawArgs.status === 'string'
          ? (rawArgs.status.toLowerCase() as TaskStatus)
          : 'done';
      if (!taskId || !VALID_STATUSES.has(rawStatus)) {
        return {
          response: { error: 'Valid taskId and status (todo|in_progress|done) are required.' },
        };
      }

      const existing = (await listTasks()).find(
        (t) => t.id === taskId && !t.deletedAt,
      );
      if (!existing || existing.deletedAt) {
        return { response: { error: `Task "${taskId}" not found.` } };
      }

      const previousStatus = existing.status;
      const updated = await updateTask(taskId, { status: rawStatus });
      await safeRefresh(() => useTasksStore.getState().refreshTasks());

      return {
        response: {
          status: 'updated',
          task: {
            id: updated.id,
            title: updated.title,
            status: updated.status,
          },
        },
        action: {
          id: makeActionId('task-upd'),
          kind: 'tasks',
          title: `Marked task ${rawStatus}`,
          detail: updated.title,
          to: `/tasks?taskId=${updated.id}`,
          undo: {
            kind: 'restore_task_status',
            taskId: updated.id,
            previousStatus,
          },
        },
      };
    }

    case 'search_notes': {
      const query =
        typeof rawArgs.query === 'string' ? rawArgs.query.trim().toLowerCase() : '';
      const folderFilter =
        typeof rawArgs.folderName === 'string'
          ? rawArgs.folderName.trim().toLowerCase()
          : '';

      const [notes, folders] = await Promise.all([
        listNotes(),
        listFolders(),
      ]);
      const pathMap = buildFolderPathMap(folders);

      let matched = notes;
      if (folderFilter) {
        const matchingFolderIds = new Set(
          folders
            .filter(
              (f) =>
                f.name.toLowerCase().includes(folderFilter) ||
                (pathMap.get(f.id) ?? '').toLowerCase().includes(folderFilter),
            )
            .map((f) => f.id),
        );
        matched = matched.filter(
          (n) => Boolean(n.folderId && matchingFolderIds.has(n.folderId)),
        );
      }
      if (query) {
        matched = matched.filter(
          (n) =>
            n.title.toLowerCase().includes(query) ||
            (n.type !== 'canvas' && n.content.toLowerCase().includes(query)),
        );
      }

      matched.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

      return {
        response: {
          totalMatched: matched.length,
          notes: matched.slice(0, 15).map((n) => ({
            id: n.id,
            title: n.title,
            folderPath: n.folderId ? (pathMap.get(n.folderId) ?? null) : null,
            type: n.type ?? 'markdown',
            updatedAt: n.updatedAt,
            snippet:
              n.type === 'canvas'
                ? '[Excalidraw canvas note]'
                : n.content.replace(/\s+/g, ' ').trim().slice(0, 220),
          })),
        },
      };
    }

    case 'read_note': {
      const requestedId =
        typeof rawArgs.noteId === 'string' && rawArgs.noteId.trim()
          ? rawArgs.noteId.trim()
          : context.activeNoteId ?? '';
      if (!requestedId) {
        return { response: { error: 'No noteId provided and no note is currently open.' } };
      }

      const note = await getNoteById(requestedId);
      if (!note || note.deletedAt) {
        return { response: { error: `Note "${requestedId}" not found.` } };
      }

      return {
        response: {
          id: note.id,
          title: note.title,
          folderId: note.folderId,
          type: note.type ?? 'markdown',
          updatedAt: note.updatedAt,
          content:
            note.type === 'canvas'
              ? '[Excalidraw visual canvas note]'
              : note.content.slice(0, 12000),
        },
      };
    }

    case 'create_or_append_note': {
      const mode = rawArgs.mode === 'append' ? 'append' : 'create';
      const title =
        typeof rawArgs.title === 'string' ? rawArgs.title.trim() : '';
      const content =
        typeof rawArgs.content === 'string' ? rawArgs.content : '';
      const folderName =
        typeof rawArgs.folderName === 'string'
          ? rawArgs.folderName.trim().toLowerCase()
          : '';
      const noteIdArg =
        typeof rawArgs.noteId === 'string' ? rawArgs.noteId.trim() : '';

      if (!content.trim()) {
        return { response: { error: 'Note content cannot be empty.' } };
      }

      if (mode === 'append') {
        let targetNote = noteIdArg
          ? await getNoteById(noteIdArg)
          : context.activeNoteId
            ? await getNoteById(context.activeNoteId)
            : null;

        if ((!targetNote || targetNote.deletedAt) && title) {
          const allNotes = await listNotes();
          targetNote =
            allNotes.find(
              (n) =>
                !n.deletedAt &&
                n.title.trim().toLowerCase() === title.toLowerCase(),
            ) ?? null;
        }

        if (!targetNote || targetNote.deletedAt) {
          return { response: { error: 'Target note to append to was not found.' } };
        }
        if (targetNote.type === 'canvas') {
          return {
            response: {
              ok: false,
              error:
                'Cannot append Markdown text to an Excalidraw canvas note.',
            },
          };
        }

        const previousContent = targetNote.content;
        const separator = previousContent.trimEnd() ? '\n\n' : '';
        const nextContent = `${previousContent.trimEnd()}${separator}${content.trim()}\n`;

        const updated = await updateNoteContent(targetNote.id, nextContent);
        await safeRefresh(() => useNotesStore.getState().refreshVault());

        return {
          response: {
            status: 'appended',
            note: { id: updated.id, title: updated.title },
          },
          action: {
            id: makeActionId('note-app'),
            kind: 'note',
            title: 'Appended to note',
            detail: updated.title,
            to: `/notes/${updated.id}`,
            undo: {
              kind: 'restore_note_content',
              noteId: updated.id,
              previousContent,
            },
          },
        };
      }

      // mode === 'create'
      const folders = (await listFolders()).filter((f) => !f.deletedAt);
      const pathMap = buildFolderPathMap(folders);

      let targetFolderId: string | null = null;
      if (folderName) {
        const matched = folders.find(
          (f) =>
            f.name.trim().toLowerCase() === folderName ||
            (pathMap.get(f.id) ?? '').toLowerCase() === folderName,
        ) ??
          folders.find(
            (f) =>
              f.name.toLowerCase().includes(folderName) ||
              (pathMap.get(f.id) ?? '').toLowerCase().includes(folderName),
          );
        targetFolderId = matched?.id ?? null;
      } else {
        try {
          targetFolderId = useNotesStore.getState().getCurrentTargetFolderId();
        } catch {
          targetFolderId = null;
        }
      }

      const created = await createNote({
        title: title || 'AI Note',
        content,
        folderId: targetFolderId,
        type: 'markdown',
      });
      if (created.folderId) {
        try {
          useNotesStore.getState().expandFolder(created.folderId);
        } catch {
          // ignore
        }
      }
      await safeRefresh(() => useNotesStore.getState().refreshVault());

      const folderLabel = created.folderId
        ? (pathMap.get(created.folderId) ?? 'Folder')
        : 'Uncategorized';

      return {
        response: {
          status: 'created',
          note: {
            id: created.id,
            title: created.title,
            folderPath: folderLabel,
          },
        },
        action: {
          id: makeActionId('note-new'),
          kind: 'note',
          title: 'Created note',
          detail: `${created.title} (${folderLabel})`,
          to: `/notes/${created.id}`,
          undo: { kind: 'delete_note', noteId: created.id },
        },
      };
    }

    case 'get_skills_progress': {
      const skillFilter =
        typeof rawArgs.skillName === 'string'
          ? rawArgs.skillName.trim().toLowerCase()
          : '';

      const [skills, topics] = await Promise.all([
        listSkills(),
        listSkillTopics(),
      ]);

      const filteredSkills = skillFilter
        ? skills.filter((s) => s.name.toLowerCase().includes(skillFilter))
        : skills;

      const summaries = filteredSkills
        .sort((a, b) => a.order_index - b.order_index)
        .map((skill) => {
          const progress = computeSkillProgress(topics, skill.id);
          const incompleteTopics = topics
            .filter(
              (t) => t.skill_id === skill.id && !t.deleted_at && !t.is_completed,
            )
            .sort((a, b) => a.order_index - b.order_index)
            .slice(0, 15)
            .map((t) => ({
              id: t.id,
              section: t.section_name,
              title: t.title,
            }));

          return {
            skillId: skill.id,
            name: skill.name,
            completed: progress.completed,
            total: progress.total,
            percentage: progress.percentage,
            incompleteTopics,
          };
        });

      return { response: { skills: summaries } };
    }

    case 'toggle_habit': {
      const habitName =
        typeof rawArgs.habitName === 'string'
          ? rawArgs.habitName.trim().toLowerCase()
          : '';
      const dateKey =
        typeof rawArgs.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawArgs.date.trim())
          ? rawArgs.date.trim()
          : todayKey;

      if (!habitName) {
        return { response: { error: 'habitName is required.' } };
      }

      const habits = (await listHabits()).filter((h) => !h.isArchived);
      const target =
        habits.find((h) => h.title.trim().toLowerCase() === habitName) ??
        habits.find((h) => h.title.toLowerCase().includes(habitName));

      if (!target) {
        return {
          response: {
            error: `Habit matching "${rawArgs.habitName}" was not found.`,
          },
        };
      }

      const result = await toggleHabitLog(target.id, dateKey, userId);
      await safeRefresh(() => useHabitsStore.getState().refreshHabits());

      return {
        response: {
          status: result.completed ? 'checked_in' : 'unchecked',
          habitId: target.id,
          habitTitle: target.title,
          date: dateKey,
        },
        action: {
          id: makeActionId('habit'),
          kind: 'habit',
          title: result.completed ? 'Checked in habit' : 'Unchecked habit',
          detail: `${target.title} (${dateKey})`,
          to: '/habits',
          undo: {
            kind: 'toggle_habit',
            habitId: target.id,
            date: dateKey,
            userId,
          },
        },
      };
    }

    default:
      return { response: { error: `Unknown tool: ${name}` } };
  }
}

/**
 * Reverts a Dexie mutation performed by an agent tool call and refreshes the
 * corresponding Zustand store.
 */
export async function undoAgentAction(action: AgentActionRecord): Promise<void> {
  const { undo } = action;
  switch (undo.kind) {
    case 'delete_calendar_event': {
      await deleteCalendarEvent(undo.eventId);
      await safeRefresh(() => useCalendarStore.getState().refreshEvents());
      break;
    }
    case 'delete_tasks': {
      for (const taskId of undo.taskIds) {
        await deleteTask(taskId).catch(() => undefined);
      }
      await safeRefresh(() => useTasksStore.getState().refreshTasks());
      break;
    }
    case 'restore_task_status': {
      await updateTask(undo.taskId, { status: undo.previousStatus });
      await safeRefresh(() => useTasksStore.getState().refreshTasks());
      break;
    }
    case 'delete_note': {
      await deleteNote(undo.noteId);
      await safeRefresh(() => useNotesStore.getState().refreshVault());
      break;
    }
    case 'restore_note_content': {
      await updateNoteContent(undo.noteId, undo.previousContent);
      await safeRefresh(() => useNotesStore.getState().refreshVault());
      break;
    }
    case 'toggle_habit': {
      await toggleHabitLog(undo.habitId, undo.date, undo.userId);
      await safeRefresh(() => useHabitsStore.getState().refreshHabits());
      break;
    }
  }
}
