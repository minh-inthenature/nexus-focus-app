import type {
  CodeLanguage,
  EventCategory,
  McpCalendarEvent,
  McpHabit,
  McpHabitLog,
  McpNote,
  McpTask,
  NoteType,
  TaskPriority,
  TaskStatus,
} from '../types.js';

const VALID_EVENT_CATEGORIES = new Set<EventCategory>([
  'study',
  'work',
  'personal',
  'meeting',
  'other',
]);

const VALID_TASK_STATUSES = new Set<TaskStatus>(['todo', 'in_progress', 'done']);
const VALID_TASK_PRIORITIES = new Set<TaskPriority>(['low', 'medium', 'high']);

export function mapCalendarEventRow(
  row: Record<string, unknown>,
  fallbackUserId = '',
): McpCalendarEvent {
  const startAt =
    typeof row.start_time === 'string' && row.start_time.trim().length > 0
      ? row.start_time
      : typeof row.start_at === 'string'
        ? row.start_at
        : '';

  const endAt =
    typeof row.end_time === 'string' && row.end_time.trim().length > 0
      ? row.end_time
      : typeof row.end_at === 'string' && row.end_at.trim().length > 0
        ? row.end_at
        : startAt;

  const rawCategory =
    typeof row.category === 'string' ? row.category.toLowerCase() : '';
  const category: EventCategory = VALID_EVENT_CATEGORIES.has(
    rawCategory as EventCategory,
  )
    ? (rawCategory as EventCategory)
    : 'personal';

  const linkedNoteIds = Array.isArray(row.linked_note_ids)
    ? row.linked_note_ids.map(String).filter((id) => id.trim().length > 0)
    : typeof row.linked_note_id === 'string' &&
        row.linked_note_id.trim().length > 0
      ? [row.linked_note_id.trim()]
      : [];

  const linkedTaskIds = Array.isArray(row.linked_task_ids)
    ? row.linked_task_ids.map(String).filter((id) => id.trim().length > 0)
    : typeof row.linked_task_id === 'string' &&
        row.linked_task_id.trim().length > 0
      ? [row.linked_task_id.trim()]
      : [];

  const updatedAt =
    typeof row.updated_at === 'string' && row.updated_at.trim().length > 0
      ? row.updated_at
      : new Date().toISOString();
  const createdAt =
    typeof row.created_at === 'string' && row.created_at.trim().length > 0
      ? row.created_at
      : updatedAt;

  const rrule =
    typeof row.rrule === 'string' && row.rrule.trim().length > 0
      ? row.rrule.trim()
      : undefined;
  const exdates = Array.isArray(row.exdates)
    ? row.exdates.map(String).filter((d) => d.trim().length > 0)
    : undefined;

  return {
    id: String(row.id ?? ''),
    userId: String(row.user_id ?? fallbackUserId),
    title:
      typeof row.title === 'string' && row.title.trim().length > 0
        ? row.title
        : 'Untitled Event',
    ...(typeof row.description === 'string' && row.description.length > 0
      ? { description: row.description }
      : {}),
    ...(typeof row.location === 'string' && row.location.length > 0
      ? { location: row.location }
      : {}),
    startAt,
    endAt,
    allDay: Boolean(row.all_day),
    ...(typeof row.timezone === 'string' && row.timezone.trim().length > 0
      ? { timezone: row.timezone.trim() }
      : {}),
    category,
    ...(typeof row.color === 'string' && row.color.trim().length > 0
      ? { color: row.color.trim() }
      : {}),
    linkedNoteIds,
    linkedTaskIds,
    ...(rrule ? { rrule } : {}),
    ...(exdates && exdates.length > 0 ? { exdates } : {}),
    revision:
      typeof row.revision === 'number' && Number.isFinite(row.revision)
        ? row.revision
        : 1,
    createdAt,
    updatedAt,
    deletedAt: typeof row.deleted_at === 'string' ? row.deleted_at : null,
  };
}

export function mapTaskRow(
  row: Record<string, unknown>,
  fallbackUserId = '',
): McpTask {
  const rawStatus = typeof row.status === 'string' ? row.status : 'todo';
  const status: TaskStatus = VALID_TASK_STATUSES.has(rawStatus as TaskStatus)
    ? (rawStatus as TaskStatus)
    : 'todo';

  const rawPriority = typeof row.priority === 'string' ? row.priority : 'medium';
  const priority: TaskPriority = VALID_TASK_PRIORITIES.has(
    rawPriority as TaskPriority,
  )
    ? (rawPriority as TaskPriority)
    : 'medium';

  return {
    id: String(row.id ?? ''),
    userId: String(row.user_id ?? fallbackUserId),
    title: String(row.title ?? ''),
    ...(typeof row.description === 'string' && row.description.length > 0
      ? { description: row.description }
      : {}),
    status,
    priority,
    ...(typeof row.start_date === 'string' && row.start_date.length > 0
      ? { startDate: row.start_date }
      : {}),
    ...(typeof row.due_date === 'string' && row.due_date.length > 0
      ? { dueDate: row.due_date }
      : {}),
    ...(typeof row.due_time === 'string' && row.due_time.length > 0
      ? { dueTime: row.due_time }
      : {}),
    ...(typeof row.duration_minutes === 'number' &&
    Number.isFinite(row.duration_minutes)
      ? { durationMinutes: row.duration_minutes }
      : {}),
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    ...(typeof row.category === 'string' && row.category.length > 0
      ? { category: row.category }
      : {}),
    ...(typeof row.group_name === 'string' && row.group_name.length > 0
      ? { group: row.group_name }
      : {}),
    isBacklog: Boolean(row.is_backlog),
    isStarred: Boolean(row.is_starred),
    linkedNoteIds: Array.isArray(row.linked_note_ids)
      ? row.linked_note_ids.map(String)
      : [],
    skillId: typeof row.skill_id === 'string' ? row.skill_id : null,
    topicId: typeof row.topic_id === 'string' ? row.topic_id : null,
    revision:
      typeof row.revision === 'number' && Number.isFinite(row.revision)
        ? row.revision
        : 1,
    createdAt: String(row.created_at ?? new Date().toISOString()),
    updatedAt: String(row.updated_at ?? new Date().toISOString()),
    completedAt:
      typeof row.completed_at === 'string' ? row.completed_at : null,
    deletedAt: typeof row.deleted_at === 'string' ? row.deleted_at : null,
  };
}

export function mapNoteRow(
  row: Record<string, unknown>,
  fallbackUserId = '',
): McpNote {
  const rawType = typeof row.note_type === 'string' ? row.note_type : 'markdown';
  const type: NoteType =
    rawType === 'code' || rawType === 'canvas' || rawType === 'text'
      ? rawType
      : 'markdown';

  const language =
    typeof row.code_language === 'string'
      ? (row.code_language as CodeLanguage)
      : null;

  return {
    id: String(row.id ?? ''),
    userId: String(row.user_id ?? fallbackUserId),
    folderId: typeof row.folder_id === 'string' ? row.folder_id : null,
    title: String(row.title ?? 'Untitled Note'),
    content: typeof row.content === 'string' ? row.content : '',
    type,
    language,
    isFavorite: Boolean(row.is_favorite),
    isDaily: Boolean(row.is_daily),
    dailyDate: typeof row.daily_date === 'string' ? row.daily_date : null,
    revision:
      typeof row.revision === 'number' && Number.isFinite(row.revision)
        ? row.revision
        : 1,
    createdAt: String(row.created_at ?? new Date().toISOString()),
    updatedAt: String(row.updated_at ?? new Date().toISOString()),
    deletedAt: typeof row.deleted_at === 'string' ? row.deleted_at : null,
  };
}

export function mapHabitRow(
  row: Record<string, unknown>,
  fallbackUserId = '',
): McpHabit {
  const rawFreq = typeof row.frequency === 'string' ? row.frequency : 'daily';
  const frequency =
    rawFreq === 'weekdays' || rawFreq === 'custom_days' ? rawFreq : 'daily';

  return {
    id: String(row.id ?? ''),
    userId: String(row.user_id ?? fallbackUserId),
    title: String(row.title ?? ''),
    ...(typeof row.description === 'string' && row.description.length > 0
      ? { description: row.description }
      : {}),
    category:
      typeof row.category === 'string' && row.category.trim().length > 0
        ? row.category
        : 'Personal',
    frequency,
    targetDays: Array.isArray(row.target_days)
      ? row.target_days.map((d) => Number(d)).filter((n) => Number.isFinite(n))
      : [0, 1, 2, 3, 4, 5, 6],
    accentColor:
      typeof row.accent_color === 'string' ? row.accent_color : 'sage',
    sortOrder:
      typeof row.sort_order === 'number' && Number.isFinite(row.sort_order)
        ? row.sort_order
        : 0,
    isArchived: Boolean(row.is_archived),
    createdAt: String(row.created_at ?? new Date().toISOString()),
    updatedAt: String(row.updated_at ?? new Date().toISOString()),
  };
}

export function mapHabitLogRow(
  row: Record<string, unknown>,
  fallbackUserId = '',
): McpHabitLog {
  return {
    id: String(row.id ?? ''),
    habitId: String(row.habit_id ?? ''),
    userId: String(row.user_id ?? fallbackUserId),
    completedDate: String(row.completed_date ?? ''),
    createdAt: String(row.created_at ?? new Date().toISOString()),
  };
}

export function buildFolderPathMap(
  folderRows: readonly Record<string, unknown>[],
): Map<string, string> {
  const byId = new Map<
    string,
    { id: string; name: string; parentId: string | null }
  >();
  for (const r of folderRows) {
    if (r.deleted_at) continue;
    const id = String(r.local_folder_id ?? r.id ?? '');
    if (!id) continue;
    byId.set(id, {
      id,
      name: String(r.name ?? 'Folder'),
      parentId:
        typeof r.parent_folder_id === 'string' ? r.parent_folder_id : null,
    });
  }

  const paths = new Map<string, string>();
  for (const id of byId.keys()) {
    const parts: string[] = [];
    const seen = new Set<string>();
    let cursor: string | null = id;
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const folder = byId.get(cursor);
      if (!folder) break;
      parts.unshift(folder.name);
      cursor = folder.parentId;
    }
    paths.set(id, parts.join(' / '));
  }
  return paths;
}
