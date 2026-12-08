import { memo, useRef, useState, type DragEvent, type FormEvent, type KeyboardEvent } from 'react';
import {
  ArrowUpRight,
  Calendar,
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  FolderKanban,
  GripVertical,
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
  groupTasksByPriority,
  isTaskInBacklog,
  isTaskOverdue,
} from '@/features/tasks/utils/taskFilters';
import type { NoteRecord, TaskRecord, TaskStatus } from '@/services';
import { cn } from '@/utils/cn';
import { TaskGroupHeader } from './TaskGroupHeader';

export type BoardColumnId = 'backlog' | TaskStatus;
export type BoardLayoutPreset = 'dock' | 'grid2x2' | 'columns4';

export interface TaskBoardViewProps {
  tasks: readonly TaskRecord[];
  notesById: ReadonlyMap<string, NoteRecord>;
  groupBy: TaskGroupByMode;
  layout?: BoardLayoutPreset;
  showAllDone?: boolean;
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

const DEFAULT_BLOCK_ORDER: readonly BoardColumnId[] = [
  'todo',
  'in_progress',
  'done',
  'backlog',
];

const COLUMN_META: Record<BoardColumnId, { id: BoardColumnId; label: string }> = {
  todo: { id: 'todo', label: 'To do' },
  in_progress: { id: 'in_progress', label: 'In progress' },
  done: { id: 'done', label: 'Done' },
  backlog: { id: 'backlog', label: 'Backlog' },
};

const BLOCK_ORDER_STORAGE_KEY = 'nexus.tasks.boardBlockOrder';
const COLLAPSED_BLOCKS_STORAGE_KEY = 'nexus.tasks.boardCollapsedBlocks';

function loadBlockOrder(): BoardColumnId[] {
  try {
    const raw = window.localStorage.getItem(BLOCK_ORDER_STORAGE_KEY);
    if (!raw) return [...DEFAULT_BLOCK_ORDER];
    const parsed = JSON.parse(raw);
    if (
      Array.isArray(parsed) &&
      parsed.length === DEFAULT_BLOCK_ORDER.length &&
      DEFAULT_BLOCK_ORDER.every((id) => parsed.includes(id))
    ) {
      return parsed as BoardColumnId[];
    }
  } catch {
    // ignore storage errors
  }
  return [...DEFAULT_BLOCK_ORDER];
}

function saveBlockOrder(order: readonly BoardColumnId[]): void {
  try {
    window.localStorage.setItem(BLOCK_ORDER_STORAGE_KEY, JSON.stringify(order));
  } catch {
    // ignore storage errors
  }
}

function loadCollapsedBlocks(): Partial<Record<BoardColumnId, boolean>> {
  try {
    const raw = window.localStorage.getItem(COLLAPSED_BLOCKS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as Partial<Record<BoardColumnId, boolean>>;
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

function saveCollapsedBlocks(
  collapsed: Partial<Record<BoardColumnId, boolean>>,
): void {
  try {
    window.localStorage.setItem(
      COLLAPSED_BLOCKS_STORAGE_KEY,
      JSON.stringify(collapsed),
    );
  } catch {
    // ignore storage errors
  }
}

function filterTasksForColumn(
  tasks: readonly TaskRecord[],
  colId: BoardColumnId,
): TaskRecord[] {
  if (colId === 'backlog') {
    return tasks.filter((t) => isTaskInBacklog(t));
  }
  if (colId === 'done') {
    return tasks
      .filter((t) => t.status === 'done')
      .sort((a, b) =>
        (b.completedAt ?? b.updatedAt ?? '').localeCompare(
          a.completedAt ?? a.updatedAt ?? '',
        ),
      );
  }
  return tasks.filter((t) => !isTaskInBacklog(t) && t.status === colId);
}

/**
 * Modular, rearrangeable four-block Kanban board (`TO DO`, `IN PROGRESS`, `DONE`,
 * `BACKLOG`) supporting `3 + 1 Dock`, `2 × 2 Grid`, and `4 Columns` layout presets,
 * draggable block headers, collapsible blocks, cross-block & subgroup task
 * drag-and-drop, and column header `+` inline quick-add (`@Group`).
 */
export const TaskBoardView = memo(function TaskBoardView({
  tasks,
  notesById,
  groupBy,
  layout = 'dock',
  showAllDone = false,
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
  const [blockOrder, setBlockOrder] = useState<BoardColumnId[]>(loadBlockOrder);
  const [collapsedBlocks, setCollapsedBlocks] = useState<
    Partial<Record<BoardColumnId, boolean>>
  >(loadCollapsedBlocks);
  const [draggingBlockId, setDraggingBlockId] = useState<BoardColumnId | null>(
    null,
  );
  const [dragOverBlockId, setDragOverBlockId] = useState<BoardColumnId | null>(
    null,
  );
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
  const [doneExpanded, setDoneExpanded] = useState(false);
  const draggingTaskIdRef = useRef<string | null>(null);

  const today = getTodayDateString();
  const hasAnyGroups = tasks.some((t) => Boolean(t.group?.trim()));
  const showGrouped = groupBy === 'priority' || (groupBy === 'group' && hasAnyGroups);

  const { isSettling, isVisuallyDone, handleToggle } =
    useDelayedTaskCompletion(onToggleComplete);

  const toggleGroupCollapsed = (key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleBlockCollapsed = (colId: BoardColumnId) => {
    setCollapsedBlocks((prev) => {
      const next = { ...prev, [colId]: !prev[colId] };
      saveCollapsedBlocks(next);
      return next;
    });
  };

  const reorderBlocks = (
    sourceId: BoardColumnId,
    targetId: BoardColumnId,
  ) => {
    if (sourceId === targetId) return;
    setBlockOrder((prev) => {
      const fromIndex = prev.indexOf(sourceId);
      const toIndex = prev.indexOf(targetId);
      if (fromIndex === -1 || toIndex === -1) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      if (!moved) return prev;
      next.splice(toIndex, 0, moved);
      saveBlockOrder(next);
      return next;
    });
  };

  const handleDropOnColumn = async (
    event: DragEvent<HTMLElement>,
    targetColumn: BoardColumnId,
  ) => {
    event.preventDefault();
    setDragOverColumn(null);
    setDragOverSubgroup(null);
    const taskId =
      event.dataTransfer.getData('text/nexus-task-id') ||
      draggingTaskIdRef.current;
    draggingTaskIdRef.current = null;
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
    const taskId =
      event.dataTransfer.getData('text/nexus-task-id') ||
      draggingTaskIdRef.current;
    draggingTaskIdRef.current = null;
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
          e.stopPropagation();
          draggingTaskIdRef.current = task.id;
          e.dataTransfer.setData('text/nexus-task-id', task.id);
          e.dataTransfer.setData('text/plain', task.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragEnd={() => {
          draggingTaskIdRef.current = null;
          setDragOverColumn(null);
          setDragOverSubgroup(null);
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
                draggable={false}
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

  const gridClassName =
    layout === 'columns4'
      ? 'grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4'
      : layout === 'grid2x2'
        ? 'grid grid-cols-1 gap-4 md:grid-cols-2'
        : 'grid grid-cols-1 gap-4 lg:grid-cols-3';

  return (
    <div data-testid="task-board-grid" className={gridClassName}>
      {blockOrder.map((colId, index) => {
        const col = COLUMN_META[colId];
        const colTasks = filterTasksForColumn(tasks, col.id);
        const isTaskDragOver =
          dragOverColumn === col.id && !dragOverSubgroup && !dragOverBlockId;
        const isBlockDragOver = dragOverBlockId === col.id;
        const isCollapsed = Boolean(collapsedBlocks[col.id]);
        const isBottomDock = layout === 'dock' && index === 3;
        const DONE_PREVIEW_LIMIT = 5;
        const hiddenDoneCount =
          col.id === 'done' && !showAllDone
            ? Math.max(0, colTasks.length - DONE_PREVIEW_LIMIT)
            : 0;
        const displayedColTasks =
          col.id === 'done' && !showAllDone && !doneExpanded && hiddenDoneCount > 0
            ? colTasks.slice(0, DONE_PREVIEW_LIMIT)
            : colTasks;
        const byPriority = groupBy === 'priority';
        const colHasGroups = byPriority
          ? displayedColTasks.length > 0
          : showGrouped && displayedColTasks.some((t) => Boolean(t.group?.trim()));
        const isQuickAdding = quickAddColumn === col.id;

        return (
          <section
            key={col.id}
            data-testid={`board-column-${col.id}`}
            aria-label={`${col.label} block`}
            onDragOver={(e) => {
              if (
                draggingTaskIdRef.current === null &&
                (draggingBlockId !== null ||
                  e.dataTransfer.types.includes('text/nexus-board-block-id'))
              ) {
                e.preventDefault();
                if (draggingBlockId !== col.id) {
                  setDragOverBlockId(col.id);
                }
                return;
              }
              e.preventDefault();
              setDragOverColumn(col.id);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                if (dragOverBlockId === col.id) {
                  setDragOverBlockId(null);
                }
                if (dragOverColumn === col.id) {
                  setDragOverColumn(null);
                }
              }
            }}
            onDrop={(e) => {
              const draggedBlock = draggingTaskIdRef.current
                ? ''
                : ((e.dataTransfer.getData(
                    'text/nexus-board-block-id',
                  ) as BoardColumnId | '') ||
                  draggingBlockId ||
                  '');
              if (draggedBlock) {
                e.preventDefault();
                setDraggingBlockId(null);
                setDragOverBlockId(null);
                if (draggedBlock !== col.id) {
                  reorderBlocks(draggedBlock, col.id);
                }
                return;
              }
              void handleDropOnColumn(e, col.id);
            }}
            className={cn(
              'flex flex-col rounded-xl border border-border bg-card/60 p-3 transition-colors duration-150 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]/70',
              isCollapsed
                ? 'min-h-0'
                : isBottomDock
                  ? 'min-h-[160px]'
                  : 'min-h-[280px]',
              isBottomDock && 'lg:col-span-3',
              draggingBlockId === col.id && 'opacity-60',
              isTaskDragOver && 'border-[#6E9E88]/60 bg-[#6E9E88]/[0.05]',
              isBlockDragOver && 'border-[#D4846A]/60 ring-1 ring-[#D4846A]/40',
            )}
          >
            <header
              className={cn(
                'flex items-center justify-between gap-2 px-1',
                !isCollapsed && 'mb-3',
              )}
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <button
                  type="button"
                  draggable
                  data-testid={`board-block-drag-${col.id}`}
                  aria-label={`Drag to reorder ${col.label} block`}
                  title="Drag to reorder block"
                  onDragStart={(e) => {
                    e.stopPropagation();
                    e.dataTransfer.setData(
                      'text/nexus-board-block-id',
                      col.id,
                    );
                    e.dataTransfer.effectAllowed = 'move';
                    setDraggingBlockId(col.id);
                  }}
                  onDragEnd={() => {
                    setDraggingBlockId(null);
                    setDragOverBlockId(null);
                  }}
                  className="flex h-5 w-5 shrink-0 cursor-grab items-center justify-center rounded text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground active:cursor-grabbing"
                >
                  <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <h2 className="truncate text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                  {col.label}
                </h2>
              </div>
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
                <button
                  type="button"
                  onClick={() => toggleBlockCollapsed(col.id)}
                  data-testid={`board-block-collapse-${col.id}`}
                  aria-expanded={!isCollapsed}
                  aria-label={
                    isCollapsed
                      ? `Expand ${col.label} block`
                      : `Collapse ${col.label} block`
                  }
                  title={isCollapsed ? `Expand ${col.label}` : `Collapse ${col.label}`}
                  className="flex h-5 w-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  {isCollapsed ? (
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>
            </header>

            {!isCollapsed && isQuickAdding ? (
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

            {!isCollapsed ? (
              <>
                <div
                  className={cn(
                    'flex-1 max-h-[540px] lg:max-h-[60vh] overflow-y-auto pr-1 [scrollbar-width:thin] [scrollbar-color:#1E2623_transparent]',
                    isBottomDock && displayedColTasks.length > 0
                      ? 'grid grid-cols-1 items-start gap-3 md:grid-cols-2 lg:grid-cols-3'
                      : 'space-y-2',
                  )}
                >
                  {displayedColTasks.length === 0 ? (
                    <p className="py-8 text-center text-xs text-muted-foreground/70">
                      No tasks
                    </p>
                  ) : colHasGroups ? (
                    (byPriority
                      ? groupTasksByPriority(displayedColTasks)
                      : groupTasksByGroup(displayedColTasks)
                    ).map((bucket) => {
                    const key = `${col.id}:${bucket.label ?? bucket.groupName ?? '__ungrouped__'}`;
                    const collapsed = Boolean(collapsedGroups[key]);
                    const isSubgroupOver = dragOverSubgroup === key;
                    return (
                      <div
                        key={key}
                        data-testid={`board-subgroup-${col.id}-${
                          bucket.label
                            ? bucket.label.toLowerCase().replace(/\s+/g, '-')
                            : (bucket.groupName ?? 'ungrouped')
                        }`}
                        onDragOver={(e) => {
                          if (byPriority) return;
                          if (
                            draggingTaskIdRef.current === null &&
                            (draggingBlockId !== null ||
                              e.dataTransfer.types.includes(
                                'text/nexus-board-block-id',
                              ))
                          ) {
                            return;
                          }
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
                        onDrop={(e) => {
                          if (
                            byPriority ||
                            (draggingTaskIdRef.current === null &&
                              (draggingBlockId !== null ||
                                e.dataTransfer.types.includes(
                                  'text/nexus-board-block-id',
                                )))
                          ) {
                            return;
                          }
                          void handleDropOnSubgroup(
                            e,
                            col.id,
                            bucket.groupName ?? null,
                          );
                        }}
                        className={cn(
                          'overflow-hidden rounded-lg border border-border/80 bg-background/40 transition-colors duration-150 [.forest_&]:border-[#1E2623]',
                          isSubgroupOver && 'border-[#6E9E88]/60 bg-[#6E9E88]/[0.05]',
                        )}
                      >
                        <TaskGroupHeader
                          groupName={byPriority ? null : bucket.groupName}
                          label={bucket.label}
                          completedCount={bucket.completedCount}
                          totalCount={bucket.totalCount}
                          collapsed={collapsed}
                          compact
                          onToggleCollapse={() => toggleGroupCollapsed(key)}
                          onAddTaskToGroup={
                            byPriority
                              ? undefined
                              : (groupName) =>
                                  onAddTaskToGroup(
                                    groupName,
                                    col.id === 'backlog',
                                  )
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
                  displayedColTasks.map(renderTaskCard)
                )}
                </div>
                {col.id === 'done' && hiddenDoneCount > 0 ? (
                  <button
                    type="button"
                    data-testid="board-done-toggle"
                    onClick={() => setDoneExpanded((prev) => !prev)}
                    className="mt-2 w-full rounded-lg border border-border/60 bg-background/30 py-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-[#6E9E88]/40 hover:text-foreground [.forest_&]:border-[#1E2623] [.forest_&]:text-[#7E8B85] [.forest_&]:hover:text-[#E4E8E6] cursor-pointer"
                  >
                    {doneExpanded
                      ? 'Show less'
                      : `Show ${hiddenDoneCount} more completed`}
                  </button>
                ) : null}
              </>
            ) : null}
          </section>
        );
      })}
    </div>
  );
});
