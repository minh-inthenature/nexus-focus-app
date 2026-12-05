import { memo, useState, type DragEvent, type FormEvent, type KeyboardEvent } from 'react';
import {
  ArrowUpRight,
  Calendar,
  Clock,
  FileText,
  FolderKanban,
  Play,
  Plus,
  Star,
  X,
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

export type BoardColumnId = 'backlog' | TaskStatus;

export interface TaskBoardViewProps {
  tasks: readonly TaskRecord[];
  notesById: ReadonlyMap<string, NoteRecord>;
  groupBy: TaskGroupByMode;
  onToggleComplete: (taskId: string) => Promise<void>;
  onToggleStarred?: (taskId: string) => Promise<void>;
  onMoveTaskColumn: (
    taskId: string,
    targetColumn: BoardColumnId,
    group?: string | null,
  ) => Promise<void>;
  onQuickCreateInColumn: (
    targetColumn: BoardColumnId,
    rawInput: string,
  ) => Promise<void>;
  onEditTask: (taskId: string) => void;
  onMoveToActive: (taskId: string) => Promise<void>;
  onScheduleToday: (taskId: string) => Promise<void>;
  onAddTaskToGroup: (groupName: string, isBacklog?: boolean) => void;
}

const COLUMNS: readonly { id: BoardColumnId; label: string }[] = [
  { id: 'backlog', label: 'Backlog' },
  { id: 'todo', label: 'To do' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'done', label: 'Done' },
];

function filterTasksForColumn(
  tasks: readonly TaskRecord[],
  colId: BoardColumnId,
): TaskRecord[] {
  if (colId === 'backlog') {
    return tasks.filter((t) => isTaskInBacklog(t));
  }
  if (colId === 'done') {
    return tasks.filter((t) => t.status === 'done');
  }
  return tasks.filter((t) => !isTaskInBacklog(t) && t.status === colId);
}

/**
 * Minimal four-column Kanban board (`BACKLOG`, `TO DO`, `IN PROGRESS`, `DONE`)
 * supporting full cross-column and subgroup drag-and-drop, column header `+`
 * inline quick-add (`@Group`), collapsible Task Groups, and accessible status selectors.
 */
export const TaskBoardView = memo(function TaskBoardView({
  tasks,
  notesById,
  groupBy,
  onToggleComplete,
  onToggleStarred,
  onMoveTaskColumn,
  onQuickCreateInColumn,
  onEditTask,
  onMoveToActive,
  onScheduleToday,
  onAddTaskToGroup,
}: TaskBoardViewProps) {
  const navigate = useNavigate();
  const launchForTask = useFocusStore((s) => s.launchForTask);
  const [dragOverColumn, setDragOverColumn] = useState<BoardColumnId | null>(
    null,
  );
  const [dragOverSubgroup, setDragOverSubgroup] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<
    Record<string, boolean>
  >({});
  const [quickAddColumn, setQuickAddColumn] = useState<BoardColumnId | null>(
    null,
  );
  const [quickAddDraft, setQuickAddDraft] = useState('');
  const [quickAddSubmitting, setQuickAddSubmitting] = useState(false);

  const today = getTodayDateString();
  const hasAnyGroups = tasks.some((t) => Boolean(t.group?.trim()));
  const showGrouped = groupBy === 'group' && hasAnyGroups;

  const { isSettling, isVisuallyDone, handleToggle } =
    useDelayedTaskCompletion(onToggleComplete);

  const toggleGroupCollapsed = (key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleDropOnColumn = async (
    event: DragEvent<HTMLElement>,
    targetColumn: BoardColumnId,
  ) => {
    event.preventDefault();
    setDragOverColumn(null);
    setDragOverSubgroup(null);
    const taskId = event.dataTransfer.getData('text/nexus-task-id');
    if (taskId) {
      await onMoveTaskColumn(taskId, targetColumn);
    }
  };

  const handleDropOnSubgroup = async (
    event: DragEvent<HTMLElement>,
    targetColumn: BoardColumnId,
    targetGroup: string | null,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    setDragOverColumn(null);
    setDragOverSubgroup(null);
    const taskId = event.dataTransfer.getData('text/nexus-task-id');
    if (!taskId) return;
    await onMoveTaskColumn(taskId, targetColumn, targetGroup);
  };

  const openColumnQuickAdd = (colId: BoardColumnId) => {
    if (quickAddColumn === colId) {
      setQuickAddColumn(null);
      setQuickAddDraft('');
      return;
    }
    setQuickAddColumn(colId);
    setQuickAddDraft('');
  };

  const handleColumnQuickAddSubmit = async (
    e: FormEvent,
    colId: BoardColumnId,
  ) => {
    e.preventDefault();
    const trimmed = quickAddDraft.trim();
    if (!trimmed || quickAddSubmitting) return;
    setQuickAddSubmitting(true);
    try {
      await onQuickCreateInColumn(colId, trimmed);
      setQuickAddDraft('');
      setQuickAddColumn(null);
    } finally {
      setQuickAddSubmitting(false);
    }
  };

  const handleColumnQuickAddKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setQuickAddColumn(null);
      setQuickAddDraft('');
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
        data-testid={`board-task-card-${task.id}`}
        onDragStart={(e) => {
          e.dataTransfer.setData('text/nexus-task-id', task.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        className={cn(
          'group space-y-2 rounded-xl border border-border bg-card p-3 transition-colors duration-150 hover:border-ring/60 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]',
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
                  ? 'border-[#D4846A]/40 bg-[#D4846A]/10 text-[#D4846A]'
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
                  title="Move to To do"
                  aria-label={`Move "${task.title}" to To do`}
                  className="inline-flex h-6 items-center justify-center rounded border border-border bg-background px-1.5 text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </button>
              </>
            ) : null}

            {/* Accessible status/column move alternative to drag-and-drop */}
            <select
              aria-label={`Move "${task.title}" column`}
              value={inBacklog ? 'backlog' : task.status}
              onChange={(e) =>
                void onMoveTaskColumn(task.id, e.target.value as BoardColumnId)
              }
              className="h-6 rounded border border-border bg-background px-1 text-[10px] text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring cursor-pointer"
            >
              <option value="backlog">Backlog</option>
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
    <div
      data-testid="task-board-grid"
      className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4"
    >
      {COLUMNS.map((col) => {
        const colTasks = filterTasksForColumn(tasks, col.id);
        const isDragOver = dragOverColumn === col.id && !dragOverSubgroup;
        const colHasGroups =
          showGrouped && colTasks.some((t) => Boolean(t.group?.trim()));
        const isQuickAdding = quickAddColumn === col.id;

        return (
          <section
            key={col.id}
            data-testid={`board-column-${col.id}`}
            aria-label={`${col.label} column`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOverColumn(col.id);
            }}
            onDragLeave={(e) => {
              if (
                !e.currentTarget.contains(e.relatedTarget as Node) &&
                dragOverColumn === col.id
              ) {
                setDragOverColumn(null);
              }
            }}
            onDrop={(e) => void handleDropOnColumn(e, col.id)}
            className={cn(
              'flex min-h-[280px] flex-col rounded-xl border border-border bg-card/60 p-3 transition-colors duration-150 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]/70',
              isDragOver && 'border-[#6E9E88]/60 bg-[#6E9E88]/[0.05]',
            )}
          >
            <header className="mb-3 flex items-center justify-between gap-2 px-1">
              <h2 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                {col.label}
              </h2>
              <div className="flex items-center gap-1">
                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] tabular-nums text-muted-foreground">
                  {colTasks.length}
                </span>
                <button
                  type="button"
                  onClick={() => openColumnQuickAdd(col.id)}
                  data-testid={`board-col-add-${col.id}`}
                  aria-label={`Add task to ${col.label}`}
                  title={`Add task to ${col.label}`}
                  className={cn(
                    'flex h-5 w-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer',
                    isQuickAdding && 'bg-accent text-foreground',
                  )}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </header>

            {isQuickAdding ? (
              <form
                onSubmit={(e) => void handleColumnQuickAddSubmit(e, col.id)}
                className="mb-2.5 rounded-xl border border-[#6E9E88]/50 bg-[#0D1210] p-2.5 shadow-sm"
              >
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    autoFocus
                    value={quickAddDraft}
                    onChange={(e) => setQuickAddDraft(e.target.value)}
                    onKeyDown={handleColumnQuickAddKeyDown}
                    disabled={quickAddSubmitting}
                    data-testid={`board-col-inline-input-${col.id}`}
                    aria-label={`New ${col.label} task title`}
                    placeholder={`Add to ${col.label}… (@Group)`}
                    className="h-7 min-w-0 flex-1 bg-transparent text-xs text-[#E4E8E6] placeholder:text-[#7E8B85] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setQuickAddColumn(null);
                      setQuickAddDraft('');
                    }}
                    aria-label={`Cancel adding to ${col.label}`}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[#7E8B85] hover:bg-white/[0.06] hover:text-[#E4E8E6] cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
                <p className="mt-1 text-[10px] text-[#7E8B85]">
                  Enter to create · Esc to cancel
                </p>
              </form>
            ) : null}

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
                        'overflow-hidden rounded-lg border border-border/80 bg-background/40 transition-colors duration-150 [.forest_&]:border-[#1E2623]',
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
                        onAddTaskToGroup={(groupName) =>
                          onAddTaskToGroup(groupName, col.id === 'backlog')
                        }
                      />
                      {!collapsed ? (
                        <div className="space-y-2 border-t border-border/60 p-2 [.forest_&]:border-[#1E2623]">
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
