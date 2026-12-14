import { memo, useState } from 'react';
import {
  ArrowUpRight,
  Calendar,
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  FolderKanban,
  Inbox,
  Pencil,
  Play,
  Plus,
  Star,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useFocusStore } from '@/features/focus/stores/useFocusStore';
import {
  AnimatedTaskCheckbox,
  AnimatedTaskTitle,
  useDelayedTaskCompletion,
} from './TaskCompletionPrimitives';
import type { TaskGroupByMode } from '@/features/tasks/stores/useTasksStore';
import {
  formatDurationLabel,
  getTodayDateString,
  groupTasksByGroup,
  groupTasksByPriority,
  isTaskInBacklog,
  isTaskOverdue,
} from '@/features/tasks/utils/taskFilters';
import type {
  NoteRecord,
  TaskPriority,
  TaskRecord,
  TaskStatus,
} from '@/services';
import { cn } from '@/utils/cn';
import { TaskGroupHeader } from './TaskGroupHeader';

export interface TaskListViewProps {
  tasks: readonly TaskRecord[];
  backlogTasks?: readonly TaskRecord[];
  notesById: ReadonlyMap<string, NoteRecord>;
  groupBy: TaskGroupByMode;
  onToggleComplete: (taskId: string) => Promise<void>;
  onToggleStarred?: (taskId: string) => Promise<void>;
  onChangeStatus: (taskId: string, status: TaskStatus) => Promise<void>;
  onMoveToBacklog?: (taskId: string) => Promise<void>;
  onMoveTaskToGroup?: (
    taskId: string,
    group: string | null,
  ) => Promise<void>;
  onEditTask: (taskId: string) => void;
  onMoveToActive: (taskId: string) => Promise<void>;
  onScheduleToday: (taskId: string) => Promise<void>;
  onAddTaskToGroup: (groupName: string, isBacklog?: boolean) => void;
}

const PRIORITY_LABELS: Record<TaskPriority, string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

/**
 * Compact desktop-first task list supporting optional collapsible Task Group
 * containers with progress indicators, plus 1-click Backlog scheduling actions.
 */
export const TaskListView = memo(function TaskListView({
  tasks,
  backlogTasks = [],
  notesById,
  groupBy,
  onToggleComplete,
  onToggleStarred,
  onChangeStatus,
  onMoveToBacklog,
  onMoveTaskToGroup,
  onEditTask,
  onMoveToActive,
  onScheduleToday,
  onAddTaskToGroup,
}: TaskListViewProps) {
  const navigate = useNavigate();
  const launchForTask = useFocusStore((s) => s.launchForTask);
  const [collapsedGroups, setCollapsedGroups] = useState<
    Record<string, boolean>
  >({});
  const [backlogCollapsed, setBacklogCollapsed] = useState(false);
  const [dragOverGroup, setDragOverGroup] = useState<string | null>(null);
  const today = getTodayDateString();
  const hasAnyGroups =
    tasks.some((t) => Boolean(t.group?.trim())) ||
    backlogTasks.some((t) => Boolean(t.group?.trim()));
  const showGrouped = groupBy === 'priority' || (groupBy === 'group' && hasAnyGroups);

  const { isSettling, isVisuallyDone, handleToggle } =
    useDelayedTaskCompletion(onToggleComplete);

  const toggleGroupCollapsed = (key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const renderTaskRow = (task: TaskRecord) => {
    const isDone = task.status === 'done';
    const visualDone = isVisuallyDone(task.id, isDone);
    const inBacklog = isTaskInBacklog(task);
    const overdue = isTaskOverdue(task, today);
    const linkedNotes = task.linkedNoteIds
      .map((id) => notesById.get(id))
      .filter((n): n is NoteRecord => Boolean(n));

    return (
      <div
        key={task.id}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData('text/nexus-task-id', task.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        className={cn(
          'group flex flex-col gap-2 px-3.5 py-2.5 transition-colors duration-150 ease-out hover:bg-accent/55 md:flex-row md:items-center md:justify-between',
          isSettling(task.id) && 'nexus-task-settling',
        )}
      >
        {/* Left: Checkbox + Title + Tags/Category */}
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <AnimatedTaskCheckbox
            checked={visualDone}
            ariaLabel={
              visualDone ? `Reopen "${task.title}"` : `Complete "${task.title}"`
            }
            onToggle={() => handleToggle(task.id, isDone)}
            size="sm"
            className="mt-0.5"
          />

          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => onEditTask(task.id)}
              className={cn(
                'block max-w-full break-words text-left text-sm font-medium leading-snug transition-colors hover:underline cursor-pointer',
                visualDone ? 'text-muted-foreground' : 'text-foreground',
              )}
            >
              <AnimatedTaskTitle title={task.title} struck={visualDone} />
            </button>

            {(!showGrouped && task.group) ||
            task.category ||
            task.tags.length > 0 ? (
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                {!showGrouped && task.group ? (
                  <span className="inline-flex items-center gap-1 rounded border border-border bg-background/70 px-1.5 py-0.5 text-[10px] font-medium text-foreground/85">
                    <FolderKanban
                      className="h-2.5 w-2.5 text-primary/85"
                      aria-hidden="true"
                    />
                    <span>{task.group}</span>
                  </span>
                ) : null}

                {task.category ? (
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                    {task.category}
                  </span>
                ) : null}

                {task.tags.map((tag) => (
                  <span
                    key={tag}
                    className="font-mono text-[11px] text-muted-foreground"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </div>

        {/* Right: Quick Schedule & Backlog Actions, Linked Notes, Priority, Due Date, Status, Edit */}
        <div className="flex shrink-0 flex-wrap items-center gap-2 pl-6 md:pl-0">
          {(!isDone && !task.dueDate) || inBacklog ? (
            <div className="flex items-center gap-1">
              {!isDone && !task.dueDate ? (
                <button
                  type="button"
                  onClick={() => void onScheduleToday(task.id)}
                  title="Schedule for Today"
                  className="inline-flex h-6 items-center gap-1 rounded border border-primary/40 bg-primary/10 px-2 text-[11px] font-medium text-primary transition-colors hover:bg-primary/20 cursor-pointer"
                >
                  <Calendar className="h-2.5 w-2.5" aria-hidden="true" />
                  <span>Today</span>
                </button>
              ) : null}
              {inBacklog ? (
                <button
                  type="button"
                  onClick={() => void onMoveToActive(task.id)}
                  title="Move to Active tasks"
                  className="inline-flex h-6 items-center gap-1 rounded border border-border bg-background px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  <span>Move to Active</span>
                </button>
              ) : null}
            </div>
          ) : null}

          {task.linkedNoteIds.length > 0 ? (
            linkedNotes[0] ? (
              <Link
                to={`/notes/${linkedNotes[0].id}`}
                title={`Open linked note: ${linkedNotes[0].title}`}
                className="inline-flex max-w-[140px] items-center gap-1 rounded border border-border bg-background/70 px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
              >
                <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{linkedNotes[0].title}</span>
                {task.linkedNoteIds.length > 1 ? (
                  <span className="font-mono text-[10px]">
                    +{task.linkedNoteIds.length - 1}
                  </span>
                ) : null}
              </Link>
            ) : (
              <span className="inline-flex items-center gap-1 rounded border border-dashed border-border px-1.5 py-0.5 text-[11px] text-muted-foreground">
                <FileText className="h-3 w-3" aria-hidden="true" />
                <span>{task.linkedNoteIds.length} linked</span>
              </span>
            )
          ) : null}

          <span
            className={cn(
              'rounded border px-1.5 py-0.5 text-[10px] font-medium',
              task.priority === 'high'
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-500'
                : task.priority === 'medium'
                  ? 'border-border bg-muted/60 text-foreground/80'
                  : 'border-border bg-transparent text-muted-foreground',
            )}
          >
            {PRIORITY_LABELS[task.priority]}
          </span>

          {task.dueDate ? (
            <Link
              to={`/calendar?date=${task.dueDate}`}
              title={`View ${task.dueDate} in Calendar`}
              className={cn(
                'inline-flex items-center gap-1 text-[11px] tabular-nums hover:underline',
                overdue
                  ? 'font-medium text-destructive'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Calendar className="h-3 w-3" aria-hidden="true" />
              <span>
                {task.dueDate}
                {task.dueTime ? ` · ${task.dueTime}` : ''}
              </span>
              {overdue ? <span>(Overdue)</span> : null}
            </Link>
          ) : null}

          {formatDurationLabel(task.durationMinutes) ? (
            <span
              title="Allocated duration"
              className="inline-flex items-center gap-1 rounded border border-border bg-muted/40 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground tabular-nums"
            >
              <Clock className="h-2.5 w-2.5" aria-hidden="true" />
              <span>{formatDurationLabel(task.durationMinutes)}</span>
            </span>
          ) : null}

          {onToggleStarred ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void onToggleStarred(task.id);
              }}
              aria-pressed={Boolean(task.isStarred)}
              aria-label={
                task.isStarred
                  ? `Unstar "${task.title}"`
                  : `Star "${task.title}"`
              }
              title={task.isStarred ? 'Unpin from top' : 'Star / Pin to top'}
              className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
            >
              <Star
                className={cn(
                  'h-3.5 w-3.5',
                  task.isStarred && 'fill-amber-400 text-amber-400',
                )}
                aria-hidden="true"
              />
            </button>
          ) : null}

          <select
            aria-label={`Status for ${task.title}`}
            value={inBacklog ? 'backlog' : task.status}
            onChange={(e) => {
              const nextVal = e.target.value;
              if (nextVal === 'backlog') {
                void onMoveToBacklog?.(task.id);
              } else {
                void onChangeStatus(task.id, nextVal as TaskStatus);
              }
            }}
            className="h-6 rounded border border-border bg-background px-1.5 text-[11px] text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring cursor-pointer"
          >
            <option value="backlog">Backlog</option>
            <option value="todo">To do</option>
            <option value="in_progress">In progress</option>
            <option value="done">Done</option>
          </select>

          {!isDone ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                launchForTask(task);
                navigate('/focus');
              }}
              aria-label={`Focus on "${task.title}"`}
              title="Focus on this task"
              className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-accent hover:text-[#6E9E88] cursor-pointer"
            >
              <Play className="h-3 w-3 fill-current" aria-hidden="true" />
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => onEditTask(task.id)}
            aria-label={`Edit "${task.title}"`}
            title="Edit task"
            className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
          >
            <Pencil className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  };

  const renderGroupedBuckets = (
    items: readonly TaskRecord[],
    keyPrefix: string,
    isBacklogSection = false,
  ) => {
    const byPriority = groupBy === 'priority';
    const buckets = byPriority
      ? groupTasksByPriority(items)
      : groupTasksByGroup(items);
    return (
      <div className="space-y-3" data-testid={isBacklogSection ? 'grouped-backlog-list' : 'grouped-task-list'}>
        {buckets.map((bucket) => {
          const key = `${keyPrefix}:${bucket.label ?? bucket.groupName ?? '__ungrouped__'}`;
          const collapsed = Boolean(collapsedGroups[key]);
          const isGroupOver = dragOverGroup === key;
          return (
            <section
              key={key}
              aria-label={bucket.label ?? bucket.groupName ?? 'Ungrouped tasks'}
              onDragOver={(e) => {
                e.preventDefault();
                if (!byPriority) setDragOverGroup(key);
              }}
              onDragLeave={(e) => {
                if (
                  !e.currentTarget.contains(e.relatedTarget as Node) &&
                  dragOverGroup === key
                ) {
                  setDragOverGroup(null);
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDragOverGroup(null);
                const taskId = e.dataTransfer.getData('text/nexus-task-id');
                if (!byPriority && taskId && onMoveTaskToGroup) {
                  void onMoveTaskToGroup(taskId, bucket.groupName ?? null);
                }
              }}
              className={cn(
                'overflow-hidden rounded-xl border border-border bg-card transition-colors duration-150',
                isGroupOver && 'border-[#6E9E88]/60 bg-[#6E9E88]/[0.05]',
              )}
            >
              <TaskGroupHeader
                groupName={byPriority ? null : bucket.groupName}
                label={bucket.label}
                completedCount={bucket.completedCount}
                totalCount={bucket.totalCount}
                collapsed={collapsed}
                onToggleCollapse={() => toggleGroupCollapsed(key)}
                onAddTaskToGroup={
                  byPriority
                    ? undefined
                    : (groupName) =>
                        onAddTaskToGroup(groupName, isBacklogSection)
                }
              />
              {!collapsed ? (
                <div className="divide-y divide-border border-t border-border">
                  {bucket.tasks.map(renderTaskRow)}
                </div>
              ) : null}
            </section>
          );
        })}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {tasks.length > 0 ? (
        showGrouped ? (
          renderGroupedBuckets(tasks, 'active', false)
        ) : (
          <div className="divide-y divide-border rounded-xl border border-border bg-card">
            {tasks.map(renderTaskRow)}
          </div>
        )
      ) : null}

      {backlogTasks.length > 0 ? (
        <section
          data-testid="list-backlog-section"
          aria-label="Backlog tasks"
          className="space-y-3"
        >
          <div className="flex items-center justify-between gap-2 px-1">
            <button
              type="button"
              onClick={() => setBacklogCollapsed((prev) => !prev)}
              aria-expanded={!backlogCollapsed}
              className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase hover:text-foreground cursor-pointer"
            >
              {backlogCollapsed ? (
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <Inbox className="h-3.5 w-3.5 text-[#7E8B85]" aria-hidden="true" />
              <span>Backlog</span>
              <span className="ml-1 rounded bg-muted px-1.5 py-0.5 text-[10px] tabular-nums text-muted-foreground">
                {backlogTasks.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onAddTaskToGroup('', true)}
              aria-label="Add task to Backlog"
              title="Add task to Backlog"
              className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {!backlogCollapsed ? (
            showGrouped ? (
              renderGroupedBuckets(backlogTasks, 'backlog', true)
            ) : (
              <div className="divide-y divide-border rounded-xl border border-border bg-card/70">
                {backlogTasks.map(renderTaskRow)}
              </div>
            )
          ) : null}
        </section>
      ) : null}
    </div>
  );
});
