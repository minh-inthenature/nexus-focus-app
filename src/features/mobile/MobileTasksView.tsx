import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Calendar,
  ChevronDown,
  ChevronRight,
  FolderKanban,
  Layers,
  List,
  Play,
  Plus,
  Search,
  Star,
  X,
} from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useFocusStore } from '@/features/focus/stores/useFocusStore';
import {
  AnimatedTaskCheckbox,
  AnimatedTaskTitle,
  useDelayedTaskCompletion,
} from '@/features/tasks/components/TaskCompletionPrimitives';
import { useTasksStore } from '@/features/tasks/stores/useTasksStore';
import {
  filterAndSortTasks,
  formatDurationLabel,
  getTodayDateString,
  groupTasksByGroup,
  isTaskInBacklog,
  isTaskOverdue,
  parseQuickAddTaskInput,
  type TaskFilterPreset,
} from '@/features/tasks/utils/taskFilters';
import type { TaskPriority, TaskRecord } from '@/services';
import { cn } from '@/utils/cn';
import { MobileTaskEditSheet } from './MobileTaskEditSheet';

type MobileTaskTab = 'active' | 'today' | 'upcoming' | 'backlog' | 'completed';

const MOBILE_TABS: readonly {
  id: MobileTaskTab;
  label: string;
  preset: TaskFilterPreset;
}[] = [
  { id: 'active', label: 'Active', preset: 'active' },
  { id: 'today', label: 'Today', preset: 'today' },
  { id: 'upcoming', label: 'Upcoming', preset: 'upcoming' },
  { id: 'backlog', label: 'Backlog', preset: 'backlog' },
  { id: 'completed', label: 'Completed', preset: 'completed' },
];

const PRIORITY_TONE: Record<TaskPriority, string> = {
  high: 'border-[#d97757]/40 bg-[#d97757]/15 text-[#f0a287]',
  medium: 'border-[#1E2623] bg-[#161D1A] text-[#9BA8A2]',
  low: 'border-[#1E2623] bg-[#111614] text-[#7E8B85]',
};

/**
 * Minimalist mobile Tasks view with search, filter strip, grouped/flat toggle,
 * collapsible subgroups with `+` quick-add, always-visible Focus (`▶`) buttons,
 * inline quick-add (`@Group`), and a full Create/Edit bottom sheet.
 */
export function MobileTasksView() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const launchForTask = useFocusStore((s) => s.launchForTask);
  const tasks = useTasksStore((s) => s.tasks);
  const initialized = useTasksStore((s) => s.initialized);
  const initialize = useTasksStore((s) => s.initialize);
  const toggleCompleted = useTasksStore((s) => s.toggleCompleted);
  const toggleStarred = useTasksStore((s) => s.toggleStarred);
  const { isSettling, isVisuallyDone, handleToggle } =
    useDelayedTaskCompletion(toggleCompleted);
  const createTask = useTasksStore((s) => s.createTask);
  const updateTask = useTasksStore((s) => s.updateTask);

  const [tab, setTab] = useState<MobileTaskTab>('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [groupMode, setGroupMode] = useState<'grouped' | 'flat'>('grouped');
  const [draftTitle, setDraftTitle] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<
    Record<string, boolean>
  >({});
  const [backlogCollapsed, setBacklogCollapsed] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [createGroup, setCreateGroup] = useState<string>('');

  useEffect(() => {
    if (!initialized) void initialize();
  }, [initialized, initialize]);

  useEffect(() => {
    const taskIdParam = searchParams.get('taskId');
    if (!taskIdParam || tasks.length === 0) return;
    if (tasks.some((t) => t.id === taskIdParam && !t.deletedAt)) {
      setEditingTaskId(taskIdParam);
      setSheetOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('taskId');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, tasks]);

  const today = getTodayDateString();

  const visibleTasks = useMemo(() => {
    const preset = MOBILE_TABS.find((t) => t.id === tab)?.preset ?? 'active';
    return filterAndSortTasks(tasks, {
      preset,
      statusFilter: 'all',
      priorityFilter: 'all',
      tagFilter: null,
      categoryFilter: null,
      searchQuery,
      sortBy: 'dueDate',
      today,
    });
  }, [tasks, tab, searchQuery, today]);

  const buckets = useMemo(() => groupTasksByGroup(visibleTasks), [visibleTasks]);

  const activeTabBacklogTasks = useMemo(() => {
    if (tab !== 'active') return [];
    return filterAndSortTasks(tasks, {
      preset: 'backlog',
      statusFilter: 'all',
      priorityFilter: 'all',
      tagFilter: null,
      categoryFilter: null,
      searchQuery,
      sortBy: 'dueDate',
      today,
    });
  }, [tasks, tab, searchQuery, today]);

  const tabCounts = useMemo(() => {
    const countFor = (preset: TaskFilterPreset) =>
      filterAndSortTasks(tasks, {
        preset,
        statusFilter: 'all',
        priorityFilter: 'all',
        tagFilter: null,
        categoryFilter: null,
        searchQuery: '',
        sortBy: 'dueDate',
        today,
      }).length;
    return {
      active: countFor('active'),
      today: countFor('today'),
      upcoming: countFor('upcoming'),
      backlog: countFor('backlog'),
      completed: countFor('completed'),
    };
  }, [tasks, today]);

  const editingTask = useMemo(
    () =>
      editingTaskId ? tasks.find((t) => t.id === editingTaskId) ?? null : null,
    [tasks, editingTaskId],
  );

  const handleInlineCreate = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseQuickAddTaskInput(draftTitle);
    if (!parsed.title) return;
    setSubmitting(true);
    try {
      const isBacklog = tab === 'backlog';
      const dueDate = tab === 'today' ? today : undefined;
      await createTask({
        title: parsed.title,
        group: parsed.group,
        dueDate,
        isBacklog,
        priority: 'medium',
      });
      setDraftTitle('');
    } finally {
      setSubmitting(false);
    }
  };

  const openEditSheet = (taskId: string) => {
    setCreateGroup('');
    setEditingTaskId(taskId);
    setSheetOpen(true);
  };

  const openCreateSheet = (groupName: string) => {
    setEditingTaskId(null);
    setCreateGroup(groupName);
    setSheetOpen(true);
  };

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const renderTaskRow = (task: TaskRecord) => {
    const isDone = task.status === 'done';
    const visualDone = isVisuallyDone(task.id, isDone);
    const overdue = isTaskOverdue(task, today);
    const inBacklog = isTaskInBacklog(task);
    const durationLabel = formatDurationLabel(task.durationMinutes);
    return (
      <div
        key={task.id}
        data-testid={`mobile-task-card-${task.id}`}
        className={cn(
          'flex items-center gap-1 rounded-xl border border-[#1E2623] bg-[#111614] pr-2 py-1',
          isSettling(task.id) && 'nexus-task-settling',
        )}
      >
        <AnimatedTaskCheckbox
          checked={visualDone}
          ariaLabel={
            visualDone ? `Reopen ${task.title}` : `Toggle ${task.title}`
          }
          onToggle={() => handleToggle(task.id, isDone)}
          size="touch"
        />

        <button
          type="button"
          onClick={() => openEditSheet(task.id)}
          className="min-w-0 flex-1 py-1.5 text-left"
        >
          <p
            className={cn(
              'text-sm leading-snug break-words',
              visualDone
                ? 'text-[#7E8B85]'
                : 'font-medium text-[#E4E8E6]',
            )}
          >
            <AnimatedTaskTitle title={task.title} struck={visualDone} />
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {groupMode === 'flat' && task.group ? (
              <span className="inline-flex items-center gap-1 rounded border border-[#1E2623] bg-[#161D1A] px-1.5 py-0.5 text-[10px] font-medium text-[#8AB8A3]">
                <FolderKanban className="h-2.5 w-2.5" />
                {task.group}
              </span>
            ) : null}
            {task.dueDate && (
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] border',
                  overdue
                    ? 'border-[#d97757]/40 bg-[#d97757]/15 text-[#f0a287]'
                    : 'border-[#1E2623] bg-[#161D1A] text-[#9BA8A2]',
                )}
              >
                <Calendar className="h-2.5 w-2.5" />
                {task.dueDate === today ? 'Today' : task.dueDate}
                {task.dueTime ? ` · ${task.dueTime}` : ''}
              </span>
            )}
            {!task.dueDate && task.dueTime && (
              <span className="rounded px-1.5 py-0.5 text-[10px] border border-[#1E2623] bg-[#161D1A] text-[#9BA8A2] tabular-nums">
                {task.dueTime}
              </span>
            )}
            {task.priority !== 'medium' && (
              <span
                className={cn(
                  'rounded px-1.5 py-0.5 text-[10px] font-medium border capitalize',
                  PRIORITY_TONE[task.priority],
                )}
              >
                {task.priority}
              </span>
            )}
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          {inBacklog && task.status !== 'done' && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void updateTask(task.id, { dueDate: today, isBacklog: false });
              }}
              className="shrink-0 rounded-lg border border-[#d97757]/35 bg-[#d97757]/15 px-2 py-1 text-[11px] font-medium text-[#f0a287] active:bg-[#d97757]/25"
            >
              Today
            </button>
          )}
          {durationLabel && (
            <span className="rounded-md border border-[#1E2623] bg-[#161D1A] px-1.5 py-0.5 text-[10px] font-medium text-[#9BA8A2] tabular-nums">
              {durationLabel}
            </span>
          )}
          {!isDone && (
            <button
              type="button"
              data-testid={`mobile-task-focus-${task.id}`}
              onClick={(e) => {
                e.stopPropagation();
                launchForTask(task);
                navigate('/focus');
              }}
              aria-label={`Focus on ${task.title}`}
              title="Start Focus session"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#1E2623] bg-[#161D1A] text-[#8AB8A3] active:bg-[#1E2C27]"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void toggleStarred(task.id);
            }}
            aria-pressed={Boolean(task.isStarred)}
            aria-label={
              task.isStarred ? `Unstar ${task.title}` : `Star ${task.title}`
            }
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#6E7D76] active:bg-[#18221E]"
          >
            <Star
              className={cn(
                'h-4 w-4 transition-colors',
                task.isStarred && 'fill-[#e5a93c] text-[#e5a93c]',
              )}
            />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="px-4 py-4 space-y-3.5">
      {/* Search Bar + Grouped/Flat Toggle */}
      <div className="flex items-center gap-2">
        <div className="relative flex min-w-0 flex-1 items-center">
          <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[#6E7D76]" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search tasks…"
            aria-label="Search tasks"
            className="h-9 w-full rounded-xl border border-[#1E2623] bg-[#111614] pl-8 pr-8 text-xs text-[#E4E8E6] placeholder:text-[#6E7D76] outline-none focus:border-[#6E9E88]/60"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear task search"
              className="absolute right-2 rounded p-1 text-[#7E8B85]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>

        <button
          type="button"
          data-testid="mobile-tasks-group-toggle"
          onClick={() =>
            setGroupMode((prev) => (prev === 'grouped' ? 'flat' : 'grouped'))
          }
          aria-pressed={groupMode === 'grouped'}
          aria-label={
            groupMode === 'grouped'
              ? 'Switch to flat task list'
              : 'Switch to grouped task list'
          }
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-[#1E2623] bg-[#111614] px-2.5 text-xs font-medium text-[#8AB8A3] active:bg-[#18221E]"
        >
          {groupMode === 'grouped' ? (
            <>
              <Layers className="h-3.5 w-3.5" />
              <span>Grouped</span>
            </>
          ) : (
            <>
              <List className="h-3.5 w-3.5" />
              <span>Flat</span>
            </>
          )}
        </button>
      </div>

      {/* Compact Filter Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
        {MOBILE_TABS.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              aria-pressed={active}
              className={cn(
                'shrink-0 rounded-full px-3 py-1.5 text-xs font-medium border transition-colors',
                active
                  ? 'border-[#d97757]/45 bg-[#d97757]/15 text-[#f0a287]'
                  : 'border-[#1E2623] bg-[#111614] text-[#7E8B85]',
              )}
            >
              {item.label}{' '}
              <span className="opacity-75">{tabCounts[item.id]}</span>
            </button>
          );
        })}
      </div>

      {/* Inline Task Creation */}
      {tab !== 'completed' && (
        <form onSubmit={(e) => void handleInlineCreate(e)} className="flex gap-2">
          <input
            type="text"
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            placeholder={
              tab === 'backlog'
                ? 'Add idea or someday task (@Group)…'
                : 'Add task (@Group)…'
            }
            aria-label="New task title"
            className="h-10 min-w-0 flex-1 rounded-xl border border-[#1E2623] bg-[#111614] px-3 text-sm text-[#E4E8E6] placeholder:text-[#6E7D76] outline-none focus:border-[#d97757]/60"
          />
          <button
            type="submit"
            disabled={submitting || !draftTitle.trim()}
            aria-label="Add task"
            className="flex h-10 shrink-0 items-center gap-1 rounded-xl bg-[#d97757] px-3.5 text-xs font-semibold text-[#0A0E0C] disabled:opacity-40 active:scale-95 transition-transform"
          >
            <Plus className="h-4 w-4" />
            <span>Add</span>
          </button>
        </form>
      )}

      {/* Task List (Grouped or Flat) */}
      {visibleTasks.length === 0 && activeTabBacklogTasks.length === 0 ? (
        <div className="rounded-xl border border-[#1E2623] bg-[#111614] px-3.5 py-6 text-center text-xs text-[#7E8B85]">
          {searchQuery.trim()
            ? 'No tasks match your search.'
            : `No tasks in ${MOBILE_TABS.find((t) => t.id === tab)?.label}.`}
        </div>
      ) : (
        <div className="space-y-4">
          {visibleTasks.length > 0 ? (
            groupMode === 'flat' ? (
              <div className="space-y-2">{visibleTasks.map(renderTaskRow)}</div>
            ) : (
              <div className="space-y-4">
                {buckets.map((bucket) => {
                  const key = bucket.groupName ?? '__ungrouped__';
                  const label = bucket.groupName ?? 'Ungrouped';
                  const isCollapsed = !!collapsedGroups[key];
                  return (
                    <div key={key} className="space-y-2">
                      <div className="flex items-center justify-between gap-2 px-1 py-0.5">
                        <button
                          type="button"
                          onClick={() => toggleGroup(key)}
                          aria-expanded={!isCollapsed}
                          className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left"
                        >
                          {isCollapsed ? (
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#6E7D76]" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#6E7D76]" />
                          )}
                          <FolderKanban className="h-3.5 w-3.5 shrink-0 text-[#6E7D76]" />
                          <span className="truncate text-xs font-semibold uppercase tracking-wider text-[#8AB8A3]">
                            {label}
                          </span>
                          <span className="shrink-0 text-[11px] tabular-nums text-[#7E8B85]">
                            {bucket.completedCount}/{bucket.totalCount}
                          </span>
                        </button>

                        {tab !== 'completed' ? (
                          <button
                            type="button"
                            onClick={() => openCreateSheet(bucket.groupName ?? '')}
                            aria-label={`Add task to ${label}`}
                            title={`Add task to ${label}`}
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#1E2623] bg-[#111614] text-[#8AB8A3] active:bg-[#18221E]"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                      </div>

                      {!isCollapsed && (
                        <div className="space-y-2">
                          {bucket.tasks.map(renderTaskRow)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )
          ) : null}

          {activeTabBacklogTasks.length > 0 ? (
            <div
              data-testid="mobile-active-backlog-section"
              className="space-y-2 pt-1"
            >
              <button
                type="button"
                onClick={() => setBacklogCollapsed((prev) => !prev)}
                aria-expanded={!backlogCollapsed}
                className="flex w-full items-center justify-between gap-2 px-1 py-1 text-left"
              >
                <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#7E8B85]">
                  {backlogCollapsed ? (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>Backlog</span>
                  <span className="rounded-full border border-[#1E2623] bg-[#111614] px-2 py-0.5 text-[10px] tabular-nums text-[#9BA8A2]">
                    {activeTabBacklogTasks.length}
                  </span>
                </span>
              </button>

              {!backlogCollapsed ? (
                <div className="space-y-2">
                  {activeTabBacklogTasks.map(renderTaskRow)}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      <MobileTaskEditSheet
        open={sheetOpen}
        task={editingTask}
        initialGroup={createGroup}
        defaultBacklog={tab === 'backlog'}
        defaultDueDate={tab === 'today' ? today : undefined}
        onClose={() => {
          setSheetOpen(false);
          setEditingTaskId(null);
        }}
      />
    </div>
  );
}
