import { memo, useState, type DragEvent } from 'react';
import {
  ArrowUpRight,
  Calendar,
  Clock,
  FileText,
  FolderKanban,
  Play,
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
  isTaskInBacklog,
  isTaskOverdue,
} from '@/features/tasks/utils/taskFilters';
import type { NoteRecord, TaskRecord, TaskStatus } from '@/services';
import { cn } from '@/utils/cn';
import { TaskGroupHeader } from './TaskGroupHeader';

export interface TaskBoardViewProps {
  tasks: readonly TaskRecord[];
  notesById: ReadonlyMap<string, NoteRecord>;
  groupBy: TaskGroupByMode;
  onToggleComplete: (taskId: string) => Promise<void>;
  onToggleStarred?: (taskId: string) => Promise<void>;
  onChangeStatus: (taskId: string, status: TaskStatus) => Promise<void>;
  onMoveTaskToSubgroup?: (
    taskId: string,
    status: TaskStatus,
    group: string | null,
  ) => Promise<void>;
  onEditTask: (taskId: string) => void;
  onMoveToActive: (taskId: string) => Promise<void>;
  onScheduleToday: (taskId: string) => Promise<void>;
  onAddTaskToGroup: (groupName: string) => void;
}

const COLUMNS: readonly { id: TaskStatus; label: string }[] = [
  { id: 'todo', label: 'To do' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'done', label: 'Done' },
];

/**
 * Minimal three-column Kanban board supporting drag-and-drop, collapsible Task
 * Group sections inside columns, Backlog quick actions, and status selectors.
 */
export const TaskBoardView = memo(function TaskBoardView({
  tasks,
  notesById,
  groupBy,
  onToggleComplete,
  onToggleStarred,
  onChangeStatus,
  onMoveTaskToSubgroup,
  onEditTask,
  onMoveToActive,
  onScheduleToday,
  onAddTaskToGroup,
}: TaskBoardViewProps) {
  const navigate = useNavigate();
  const launchForTask = useFocusStore((s) => s.launchForTask);
  const [dragOverColumn, setDragOverColumn] = useState<TaskStatus | null>(null);
  const [dragOverSubgroup, setDragOverSubgroup] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<
    Record<string, boolean>
  >({});
  const today = getTodayDateString();
  const hasAnyGroups = tasks.some((t) => Boolean(t.group?.trim()));
  const showGrouped = groupBy === 'group' && hasAnyGroups;

  const { isSettling, isVisuallyDone, handleToggle } =
    useDelayedTaskCompletion(onToggleComplete);

  const toggleGroupCollapsed = (key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleDrop = async (
    event: DragEvent<HTMLElement>,
    targetStatus: TaskStatus,
  ) => {
    event.preventDefault();
    setDragOverColumn(null);
    setDragOverSubgroup(null);
    const taskId = event.dataTransfer.getData('text/nexus-task-id');
    if (taskId) {
      await onChangeStatus(taskId, targetStatus);
    }
  };

  const handleDropOnSubgroup = async (
    event: DragEvent<HTMLElement>,
    targetStatus: TaskStatus,
    targetGroup: string | null,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    setDragOverColumn(null);
    setDragOverSubgroup(null);
    const taskId = event.dataTransfer.getData('text/nexus-task-id');
    if (!taskId) return;
    if (onMoveTaskToSubgroup) {
      await onMoveTaskToSubgroup(taskId, targetStatus, targetGroup);
    } else {
      await onChangeStatus(taskId, targetStatus);
    }
  };

  const renderTaskCard = (task: TaskRecord) => {
    const overdue = isTaskOverdue(task, today);
    const inBacklog = isTaskInBacklog(task);
    const isDone = task.status === 'done';
    const visualDone = isVisuallyDone(task.id, isDone);
    const linkedCount = task.linkedNoteIds.filter((id) =>
      notesById.has(id),
    ).length;

    return (
      <div
        key={task.id}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData('text/nexus-task-id', task.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        className={cn(
          'group space-y-2 rounded-xl border border-border bg-card p-3 transition-colors duration-150 hover:border-ring/60',
          isSettling(task.id) && 'nexus-task-settling',
        )}
      >
        <div className="flex items-start gap-2">
          <AnimatedTaskCheckbox
            checked={visualDone}
            ariaLabel={
              visualDone ? `Reopen "${task.title}"` : `Complete "${task.title}"`
            }
            onToggle={() => handleToggle(task.id, isDone)}
            size="sm"
            className="mt-0.5"
          />

          <button
            type="button"
            onClick={() => onEditTask(task.id)}
            className={cn(
              'min-w-0 flex-1 text-left text-xs font-medium leading-snug hover:underline cursor-pointer',
              visualDone ? 'text-muted-foreground' : 'text-foreground',
            )}
          >
            <AnimatedTaskTitle title={task.title} struck={visualDone} />
          </button>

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
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-accent hover:text-[#6E9E88] cursor-pointer"
            >
              <Play className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
            </button>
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
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
            >
              <Star
                className={cn(
                  'h-3 w-3',
                  task.isStarred && 'fill-amber-400 text-amber-400',
                )}
                aria-hidden="true"
              />
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {!showGrouped && task.group ? (
              <span className="inline-flex items-center gap-1 rounded border border-border bg-background/70 px-1.5 py-0.5 text-[10px] font-medium text-foreground/85">
                <FolderKanban
                  className="h-2.5 w-2.5 text-primary/85"
                  aria-hidden="true"
                />
                <span>{task.group}</span>
              </span>
            ) : null}

            <span
              className={cn(
                'rounded border px-1.5 py-0.5 text-[10px] font-medium capitalize',
                task.priority === 'high'
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-500'
                  : 'border-border bg-muted/50 text-muted-foreground',
              )}
            >
              {task.priority}
            </span>

            {task.dueDate ? (
              <Link
                to={`/calendar?date=${task.dueDate}`}
                title={`View ${task.dueDate} in Calendar`}
                className={cn(
                  'inline-flex items-center gap-1 font-mono text-[10px] hover:underline',
                  overdue
                    ? 'font-medium text-destructive'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Calendar className="h-2.5 w-2.5" aria-hidden="true" />
                <span>
                  {task.dueDate}
                  {task.dueTime ? ` · ${task.dueTime}` : ''}
                </span>
              </Link>
            ) : null}

            {formatDurationLabel(task.durationMinutes) ? (
              <span className="inline-flex items-center gap-0.5 rounded border border-border bg-muted/40 px-1 py-0.5 text-[10px] text-muted-foreground tabular-nums">
                <Clock className="h-2.5 w-2.5" aria-hidden="true" />
                <span>{formatDurationLabel(task.durationMinutes)}</span>
              </span>
            ) : null}

            {linkedCount > 0 ? (
              <span className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground">
                <FileText className="h-2.5 w-2.5" aria-hidden="true" />
                <span>{linkedCount}</span>
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-1">
            {inBacklog ? (
              <>
                <button
                  type="button"
                  onClick={() => void onScheduleToday(task.id)}
                  title="Schedule for Today"
                  className="inline-flex h-6 items-center gap-0.5 rounded border border-primary/40 bg-primary/10 px-1.5 text-[10px] font-medium text-primary hover:bg-primary/20 cursor-pointer"
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => void onMoveToActive(task.id)}
                  title="Move to Active"
                  aria-label={`Move "${task.title}" to Active`}
                  className="inline-flex h-6 items-center justify-center rounded border border-border bg-background px-1.5 text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </button>
              </>
            ) : null}

            {/* Accessible status move alternative to drag-and-drop */}
            <select
              aria-label={`Move "${task.title}" column`}
              value={task.status}
              onChange={(e) =>
                void onChangeStatus(task.id, e.target.value as TaskStatus)
              }
              className="h-6 rounded border border-border bg-background px-1 text-[10px] text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring cursor-pointer"
            >
              <option value="todo">To do</option>
              <option value="in_progress">In progress</option>
              <option value="done">Done</option>
            </select>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      {COLUMNS.map((col) => {
        const colTasks = tasks.filter((t) => t.status === col.id);
        const isDragOver = dragOverColumn === col.id;
        const colHasGroups =
          showGrouped && colTasks.some((t) => Boolean(t.group?.trim()));

        return (
          <section
            key={col.id}
            aria-label={`${col.label} column`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOverColumn(col.id);
            }}
            onDragLeave={() => {
              if (dragOverColumn === col.id) setDragOverColumn(null);
            }}
            onDrop={(e) => void handleDrop(e, col.id)}
            className={cn(
              'flex min-h-[260px] flex-col rounded-xl border border-border bg-card/60 p-3 transition-colors duration-150',
              isDragOver && 'border-ring bg-accent/30',
            )}
          >
            <header className="mb-3 flex items-center justify-between px-1">
              <h2 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                {col.label}
              </h2>
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] tabular-nums text-muted-foreground">
                {colTasks.length}
              </span>
            </header>

            <div className="flex-1 space-y-2">
              {colTasks.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted-foreground/70">
                  No tasks
                </p>
              ) : colHasGroups ? (
                groupTasksByGroup(colTasks).map((bucket) => {
                  const key = `${col.id}:${bucket.groupName ?? '__ungrouped__'}`;
                  const collapsed = Boolean(collapsedGroups[key]);
                  const isSubgroupOver = dragOverSubgroup === key;
                  return (
                    <div
                      key={key}
                      data-testid={`board-subgroup-${col.id}-${bucket.groupName ?? 'ungrouped'}`}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setDragOverColumn(col.id);
                        setDragOverSubgroup(key);
                      }}
                      onDragLeave={(e) => {
                        e.stopPropagation();
                        if (
                          !e.currentTarget.contains(e.relatedTarget as Node) &&
                          dragOverSubgroup === key
                        ) {
                          setDragOverSubgroup(null);
                        }
                      }}
                      onDrop={(e) =>
                        void handleDropOnSubgroup(
                          e,
                          col.id,
                          bucket.groupName ?? null,
                        )
                      }
                      className={cn(
                        'overflow-hidden rounded-lg border border-border/80 bg-background/40 transition-colors duration-150',
                        isSubgroupOver && 'border-[#6E9E88]/60 bg-[#6E9E88]/[0.05]',
                      )}
                    >
                      <TaskGroupHeader
                        groupName={bucket.groupName}
                        completedCount={bucket.completedCount}
                        totalCount={bucket.totalCount}
                        collapsed={collapsed}
                        compact
                        onToggleCollapse={() => toggleGroupCollapsed(key)}
                        onAddTaskToGroup={onAddTaskToGroup}
                      />
                      {!collapsed ? (
                        <div className="space-y-2 border-t border-border/60 p-2">
                          {bucket.tasks.map(renderTaskCard)}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              ) : (
                colTasks.map(renderTaskCard)
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
});
