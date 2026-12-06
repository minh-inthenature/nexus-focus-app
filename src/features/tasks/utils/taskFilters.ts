import type {
  TaskPriority,
  TaskRecord,
  TaskStatus,
} from '@/services/storage/db';

export type TaskFilterPreset =
  | 'active'
  | 'today'
  | 'upcoming'
  | 'overdue'
  | 'completed'
  | 'high_priority'
  | 'all'
  | 'backlog';

export type TaskSortBy = 'dueDate' | 'priority' | 'createdAt' | 'updatedAt';

/** Status filter values, including the unscheduled Backlog bucket. */
export type TaskStatusFilter = TaskStatus | 'backlog' | 'all';

export interface FilterAndSortTasksOptions {
  readonly preset: TaskFilterPreset;
  readonly statusFilter: TaskStatusFilter;
  readonly priorityFilter: TaskPriority | 'all';
  readonly tagFilter: string | null;
  readonly categoryFilter: string | null;
  readonly searchQuery: string;
  readonly sortBy: TaskSortBy;
  readonly today?: string;
}

const PRIORITY_WEIGHT: Record<TaskPriority, number> = {
  high: 3,
  medium: 2,
  low: 1,
};

/**
 * Formats a Date into local `YYYY-MM-DD`.
 */
export function getTodayDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Formats a local date offset by `offsetDays` from `baseDate` into `YYYY-MM-DD`.
 */
export function getOffsetDateString(
  offsetDays: number,
  baseDate: Date = new Date(),
): string {
  const target = new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate() + offsetDays,
  );
  return getTodayDateString(target);
}

/**
 * Validates optional start/due ISO date strings (`YYYY-MM-DD`).
 */
export function validateTaskDates(
  startDate?: string,
  dueDate?: string,
): string | null {
  const start = startDate?.trim();
  const due = dueDate?.trim();
  if (start && !/^\d{4}-\d{2}-\d{2}$/.test(start)) {
    return 'Start date must be in YYYY-MM-DD format.';
  }
  if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) {
    return 'Due date must be in YYYY-MM-DD format.';
  }
  if (start && due && start > due) {
    return 'Start date cannot be later than due date.';
  }
  return null;
}

/**
 * Normalizes and deduplicates task tags cleanly.
 */
export function normalizeTaskTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of tags) {
    const clean = raw.trim().replace(/^#+/, '').toLowerCase();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      normalized.push(clean);
    }
  }
  return normalized;
}

/**
 * Returns true when an uncompleted task is unscheduled or explicitly marked as Backlog.
 */
export function isTaskInBacklog(task: TaskRecord): boolean {
  if (task.status === 'done') return false;
  if (task.isBacklog === true) return true;
  return !task.dueDate && task.isBacklog !== false;
}

export function isTaskOverdue(
  task: TaskRecord,
  todayStr: string = getTodayDateString(),
): boolean {
  return (
    !isTaskInBacklog(task) &&
    task.status !== 'done' &&
    Boolean(task.dueDate) &&
    (task.dueDate ?? '') < todayStr
  );
}

export function isTaskDueToday(
  task: TaskRecord,
  todayStr: string = getTodayDateString(),
): boolean {
  return task.dueDate === todayStr || task.startDate === todayStr;
}

export function isTaskUpcoming(
  task: TaskRecord,
  todayStr: string = getTodayDateString(),
): boolean {
  if (task.status === 'done' || isTaskInBacklog(task)) return false;
  const dueUpcoming = Boolean(task.dueDate) && (task.dueDate ?? '') >= todayStr;
  const startUpcoming =
    Boolean(task.startDate) && (task.startDate ?? '') >= todayStr;
  return dueUpcoming || startUpcoming;
}

export function extractAllTaskTags(tasks: readonly TaskRecord[]): string[] {
  const set = new Set<string>();
  for (const task of tasks) {
    for (const tag of task.tags) {
      set.add(tag);
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export function extractAllTaskCategories(
  tasks: readonly TaskRecord[],
): string[] {
  const set = new Set<string>();
  for (const task of tasks) {
    if (task.category?.trim()) {
      set.add(task.category.trim());
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export function extractAllTaskGroups(tasks: readonly TaskRecord[]): string[] {
  const set = new Set<string>();
  for (const task of tasks) {
    if (task.group?.trim()) {
      set.add(task.group.trim());
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export interface TaskGroupBucket {
  /** Group name, or null for ungrouped / non-group buckets. */
  readonly groupName: string | null;
  /** Optional display label used when grouping by a non-group attribute. */
  readonly label?: string;
  readonly tasks: TaskRecord[];
  readonly completedCount: number;
  readonly totalCount: number;
}

/**
 * Formats integer duration minutes into a compact label (e.g. `30m`, `1h`, `1h 30m`, `2h`).
 */
export function formatDurationLabel(durationMinutes?: number): string | null {
  if (
    durationMinutes === undefined ||
    !Number.isFinite(durationMinutes) ||
    durationMinutes <= 0
  ) {
    return null;
  }
  const rounded = Math.round(durationMinutes);
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hours > 0 && mins > 0) return `${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h`;
  return `${mins}m`;
}

/**
 * Adds `addMinutes` to `(dueDate, dueTime)` in local time (defaulting missing date
 * to today and missing time to `now`), returning `{ dueDate, dueTime }` in local `YYYY-MM-DD` / `HH:MM`.
 */
export function extendTaskDeadline(
  dueDate: string | undefined,
  dueTime: string | undefined,
  addMinutes: number,
  now: Date = new Date(),
): { dueDate: string; dueTime: string } {
  const safeAdd = Number.isFinite(addMinutes) ? Math.max(0, Math.round(addMinutes)) : 0;
  const baseDateStr =
    dueDate && /^\d{4}-\d{2}-\d{2}$/.test(dueDate.trim())
      ? dueDate.trim()
      : getTodayDateString(now);

  const [yStr, mStr, dStr] = baseDateStr.split('-');
  let hours = now.getHours();
  let minutes = now.getMinutes();

  if (dueTime && /^\d{2}:\d{2}$/.test(dueTime.trim())) {
    const [hStr, minStr] = dueTime.trim().split(':');
    const parsedH = Number(hStr);
    const parsedM = Number(minStr);
    if (parsedH >= 0 && parsedH <= 23 && parsedM >= 0 && parsedM <= 59) {
      hours = parsedH;
      minutes = parsedM;
    }
  }

  const target = new Date(
    Number(yStr),
    Number(mStr) - 1,
    Number(dStr),
    hours,
    minutes,
    0,
    0,
  );
  target.setMinutes(target.getMinutes() + safeAdd);

  const nextY = target.getFullYear();
  const nextM = String(target.getMonth() + 1).padStart(2, '0');
  const nextD = String(target.getDate()).padStart(2, '0');
  const nextHH = String(target.getHours()).padStart(2, '0');
  const nextMM = String(target.getMinutes()).padStart(2, '0');

  return {
    dueDate: `${nextY}-${nextM}-${nextD}`,
    dueTime: `${nextHH}:${nextMM}`,
  };
}

function pinStarredTasksFirst(items: readonly TaskRecord[]): TaskRecord[] {
  const starred: TaskRecord[] = [];
  const unstarred: TaskRecord[] = [];
  for (const item of items) {
    if (item.isStarred) starred.push(item);
    else unstarred.push(item);
  }
  return [...starred, ...unstarred];
}

/**
 * Bundles tasks by their `group` name (sorted alphabetically), keeping ungrouped
 * tasks in a final `groupName: null` bucket and pinning starred tasks on top.
 */
export function groupTasksByGroup(
  tasks: readonly TaskRecord[],
): TaskGroupBucket[] {
  const namedMap = new Map<string, TaskRecord[]>();
  const ungrouped: TaskRecord[] = [];

  for (const task of tasks) {
    const cleanGroup = task.group?.trim();
    if (cleanGroup) {
      const list = namedMap.get(cleanGroup) ?? [];
      list.push(task);
      namedMap.set(cleanGroup, list);
    } else {
      ungrouped.push(task);
    }
  }

  const buckets: TaskGroupBucket[] = Array.from(namedMap.keys())
    .sort((a, b) => a.localeCompare(b))
    .map((groupName) => {
      const items = pinStarredTasksFirst(namedMap.get(groupName) ?? []);
      const completedCount = items.filter((t) => t.status === 'done').length;
      return {
        groupName,
        tasks: items,
        completedCount,
        totalCount: items.length,
      };
    });

  if (ungrouped.length > 0) {
    const sortedUngrouped = pinStarredTasksFirst(ungrouped);
    buckets.push({
      groupName: null,
      tasks: sortedUngrouped,
      completedCount: sortedUngrouped.filter((t) => t.status === 'done').length,
      totalCount: sortedUngrouped.length,
    });
  }

  return buckets;
}

/**
 * Bundles tasks by priority (high → medium → low), pinning starred tasks on
 * top of each bucket. `groupName` stays null so these buckets never act as
 * editable Task Groups.
 */
export function groupTasksByPriority(
  tasks: readonly TaskRecord[],
): TaskGroupBucket[] {
  const labels: Record<TaskPriority, string> = {
    high: 'High priority',
    medium: 'Medium priority',
    low: 'Low priority',
  };

  return (['high', 'medium', 'low'] as const)
    .map((priority) => {
      const items = pinStarredTasksFirst(
        tasks.filter((task) => task.priority === priority),
      );
      return {
        groupName: null,
        label: labels[priority],
        tasks: items,
        completedCount: items.filter((task) => task.status === 'done').length,
        totalCount: items.length,
      };
    })
    .filter((bucket) => bucket.totalCount > 0);
}

/**
 * Parses `@"Group Name"` or trailing `@Group Name` syntax from quick-add input.
 */
export function parseQuickAddTaskInput(
  rawInput: string,
  explicitGroup?: string,
): { title: string; group?: string } {
  const trimmedExplicit = explicitGroup?.trim();
  let working = rawInput.trim();
  let parsedGroup: string | undefined;

  const quotedMatch = working.match(/(?:^|\s)@"([^"]+)"(?:\s|$)/);
  if (quotedMatch) {
    parsedGroup = quotedMatch[1]?.trim() || undefined;
    working = working.replace(quotedMatch[0], ' ').replace(/\s+/g, ' ').trim();
  } else {
    const trailingMatch = working.match(/\s@([^\s@][^@]*)$/);
    if (trailingMatch) {
      parsedGroup = trailingMatch[1]?.trim() || undefined;
      working = working.slice(0, trailingMatch.index).trim();
    } else {
      const tokenMatch = working.match(/(?:^|\s)@([^\s@]+)(?:\s|$)/);
      if (tokenMatch) {
        parsedGroup = tokenMatch[1]?.trim() || undefined;
        working = working.replace(tokenMatch[0], ' ').replace(/\s+/g, ' ').trim();
      }
    }
  }

  const resolvedGroup = trimmedExplicit || parsedGroup;
  return {
    title: working || rawInput.trim(),
    ...(resolvedGroup ? { group: resolvedGroup } : {}),
  };
}

export function filterAndSortTasks(
  tasks: readonly TaskRecord[],
  options: FilterAndSortTasksOptions,
): TaskRecord[] {
  const today = options.today ?? getTodayDateString();
  const q = options.searchQuery.trim().toLowerCase();
  const normalizedTag = options.tagFilter?.trim().toLowerCase() || null;
  const normalizedCategory =
    options.categoryFilter?.trim().toLowerCase() || null;

  const filtered = tasks.filter((task) => {
    switch (options.preset) {
      case 'active':
        if (task.status === 'done' || isTaskInBacklog(task)) return false;
        break;
      case 'today':
        if (
          task.status === 'done' ||
          isTaskInBacklog(task) ||
          !isTaskDueToday(task, today)
        ) {
          return false;
        }
        break;
      case 'upcoming':
        if (!isTaskUpcoming(task, today)) return false;
        break;
      case 'overdue':
        if (!isTaskOverdue(task, today)) return false;
        break;
      case 'completed':
        if (task.status !== 'done') return false;
        break;
      case 'high_priority':
        if (task.status === 'done' || task.priority !== 'high') return false;
        break;
      case 'backlog':
        if (!isTaskInBacklog(task)) return false;
        break;
      case 'all':
        break;
    }

    if (options.statusFilter === 'backlog') {
      if (!isTaskInBacklog(task)) return false;
    } else if (
      options.statusFilter !== 'all' &&
      task.status !== options.statusFilter
    ) {
      return false;
    }

    if (
      options.priorityFilter !== 'all' &&
      task.priority !== options.priorityFilter
    ) {
      return false;
    }

    if (normalizedTag && !task.tags.includes(normalizedTag)) {
      return false;
    }

    if (
      normalizedCategory &&
      (task.category?.trim().toLowerCase() ?? '') !== normalizedCategory
    ) {
      return false;
    }

    if (q) {
      const titleMatch = task.title.toLowerCase().includes(q);
      const descMatch = (task.description ?? '').toLowerCase().includes(q);
      const catMatch = (task.category ?? '').toLowerCase().includes(q);
      const groupMatch = (task.group ?? '').toLowerCase().includes(q);
      const tagMatch = task.tags.some((t) => t.includes(q.replace(/^#+/, '')));
      if (!titleMatch && !descMatch && !catMatch && !groupMatch && !tagMatch) {
        return false;
      }
    }

    return true;
  });

  return filtered.sort((a, b) => {
    const starDiff = (b.isStarred ? 1 : 0) - (a.isStarred ? 1 : 0);
    if (starDiff !== 0) return starDiff;

    switch (options.sortBy) {
      case 'dueDate': {
        const aDate = a.dueDate ?? a.startDate ?? '';
        const bDate = b.dueDate ?? b.startDate ?? '';
        if (aDate && bDate && aDate !== bDate) {
          return aDate.localeCompare(bDate);
        }
        if (aDate && !bDate) return -1;
        if (!aDate && bDate) return 1;
        const prioDiff =
          PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
        if (prioDiff !== 0) return prioDiff;
        return b.updatedAt.localeCompare(a.updatedAt);
      }
      case 'priority': {
        const prioDiff =
          PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
        if (prioDiff !== 0) return prioDiff;
        const aDate = a.dueDate ?? '';
        const bDate = b.dueDate ?? '';
        if (aDate && bDate && aDate !== bDate) {
          return aDate.localeCompare(bDate);
        }
        if (aDate && !bDate) return -1;
        if (!aDate && bDate) return 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      }
      case 'createdAt':
        return b.createdAt.localeCompare(a.createdAt);
      case 'updatedAt':
      default:
        return b.updatedAt.localeCompare(a.updatedAt);
    }
  });
}
