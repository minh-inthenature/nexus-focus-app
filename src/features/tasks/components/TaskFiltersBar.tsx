import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  CalendarDays,
  Check,
  Columns4,
  Kanban,
  LayoutGrid,
  LayoutPanelTop,
  List,
  Search,
  SlidersHorizontal,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { BoardLayoutPreset } from './TaskBoardView';
import type {
  TaskGroupByMode,
  TaskViewMode,
} from '@/features/tasks/stores/useTasksStore';
import {
  getTodayDateString,
  isTaskDueToday,
  isTaskInBacklog,
  isTaskUpcoming,
  type TaskFilterPreset,
  type TaskSortBy,
  type TaskStatusFilter,
} from '@/features/tasks/utils/taskFilters';
import type { TaskPriority, TaskRecord } from '@/services';
import { cn } from '@/utils/cn';

export interface TaskFiltersBarProps {
  tasks: readonly TaskRecord[];
  viewMode: TaskViewMode;
  boardLayout?: BoardLayoutPreset;
  groupBy: TaskGroupByMode;
  preset: TaskFilterPreset;
  statusFilter: TaskStatusFilter;
  priorityFilter: TaskPriority | 'all';
  tagFilter: string | null;
  categoryFilter: string | null;
  searchQuery: string;
  sortBy: TaskSortBy;
  allTags: readonly string[];
  allCategories: readonly string[];
  onChangeViewMode: (mode: TaskViewMode) => void;
  onChangeBoardLayout?: (layout: BoardLayoutPreset) => void;
  onChangeGroupBy: (mode: TaskGroupByMode) => void;
  onChangePreset: (preset: TaskFilterPreset) => void;
  onChangeStatusFilter: (status: TaskStatusFilter) => void;
  onChangePriorityFilter: (priority: TaskPriority | 'all') => void;
  onChangeTagFilter: (tag: string | null) => void;
  onChangeCategoryFilter: (cat: string | null) => void;
  onChangeSearchQuery: (q: string) => void;
  onChangeSortBy: (sort: TaskSortBy) => void;
  onClearFilters: () => void;
}

const POPOVER_PANEL_CLASSES =
  'absolute top-full right-0 z-50 mt-1.5 max-h-[min(70vh,32rem)] w-72 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-xl border border-border bg-popover p-3.5 text-popover-foreground shadow-xl [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210] [.forest_&]:text-[#E4E8E6]';

const TOGGLE_BUTTON_CLASSES =
  'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210] [.forest_&]:text-[#7E8B85] [.forest_&]:hover:bg-[#18221E] [.forest_&]:hover:text-[#E4E8E6]';

const COMPACT_SELECT_CLASSES =
  'h-8 w-full rounded-lg border border-border bg-card px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring cursor-pointer [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#111614] [.forest_&]:text-[#E4E8E6]';

interface ToolbarPopoverProps {
  label: string;
  icon: LucideIcon;
  badge?: string;
  children: ReactNode;
}

/** Compact toolbar popover with outside-click and Escape dismissal. */
function ToolbarPopover({
  label,
  icon: Icon,
  badge,
  children,
}: ToolbarPopoverProps) {
  const [open, setOpen] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const [maxHeight, setMaxHeight] = useState<number>();
  const [shiftX, setShiftX] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  /** Keep the panel inside the viewport, flipping upward when necessary. */
  const clampToViewport = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const upward = spaceBelow < 260 && spaceAbove > spaceBelow;
    setOpenUpward(upward);
    setMaxHeight(Math.max(120, Math.floor(upward ? spaceAbove : spaceBelow)));

    const panelWidth = panelRef.current?.offsetWidth ?? 288;
    const currentLeft = rect.right - panelWidth;
    const desiredLeft = Math.max(
      8,
      Math.min(currentLeft, window.innerWidth - panelWidth - 8),
    );
    setShiftX(desiredLeft - currentLeft);
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    clampToViewport();
    window.addEventListener('resize', clampToViewport);
    window.addEventListener('scroll', clampToViewport, true);
    return () => {
      window.removeEventListener('resize', clampToViewport);
      window.removeEventListener('scroll', clampToViewport, true);
    };
  }, [open, clampToViewport]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={badge ? `${label} (${badge})` : label}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          TOGGLE_BUTTON_CLASSES,
          open &&
            'border-[#6E9E88]/50 bg-accent text-foreground [.forest_&]:border-[#6E9E88]/50 [.forest_&]:bg-[#18221E] [.forest_&]:text-[#E4E8E6]',
        )}
      >
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
        {badge ? <span className="text-[#6E9E88]">{badge}</span> : null}
      </button>
      {open ? (
        <div
          ref={panelRef}
          role="dialog"
          aria-label={`${label} options`}
          style={{
            maxHeight,
            transform: shiftX ? `translateX(${shiftX}px)` : undefined,
          }}
          className={cn(
            POPOVER_PANEL_CLASSES,
            openUpward ? 'top-auto bottom-full mb-1.5 mt-0' : 'top-full mt-1.5',
          )}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}

function PopoverSection({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase [.forest_&]:text-[#6E9E88]">
        {label}
      </p>
      {children}
    </div>
  );
}

interface OptionRowProps {
  label: string;
  selected: boolean;
  onSelect: () => void;
}

function OptionRow({ label, selected, onSelect }: OptionRowProps) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onSelect}
      className={cn(
        'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer',
        selected
          ? 'bg-accent text-accent-foreground [.forest_&]:bg-[#18221E] [.forest_&]:text-[#E4E8E6]'
          : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground [.forest_&]:text-[#7E8B85] [.forest_&]:hover:bg-[#161D1A] [.forest_&]:hover:text-[#E4E8E6]',
      )}
    >
      <span className="truncate">{label}</span>
      {selected ? (
        <Check
          className="h-3.5 w-3.5 shrink-0 text-[#6E9E88]"
          aria-hidden="true"
        />
      ) : null}
    </button>
  );
}

/**
 * Consolidated desktop Tasks toolbar: essential presets on the left, with a
 * single Filter popover and a single Display popover next to the search input.
 */
export function TaskFiltersBar({
  tasks,
  viewMode,
  boardLayout,
  groupBy,
  preset,
  statusFilter,
  priorityFilter,
  tagFilter,
  categoryFilter,
  searchQuery,
  sortBy,
  allTags,
  allCategories,
  onChangeViewMode,
  onChangeBoardLayout,
  onChangeGroupBy,
  onChangePreset,
  onChangeStatusFilter,
  onChangePriorityFilter,
  onChangeTagFilter,
  onChangeCategoryFilter,
  onChangeSearchQuery,
  onChangeSortBy,
  onClearFilters,
}: TaskFiltersBarProps) {
  const today = getTodayDateString();

  const counts: Record<TaskFilterPreset, number> = {
    active: tasks.filter((t) => t.status !== 'done' && !isTaskInBacklog(t))
      .length,
    today: tasks.filter(
      (t) =>
        t.status !== 'done' && !isTaskInBacklog(t) && isTaskDueToday(t, today),
    ).length,
    upcoming: tasks.filter((t) => isTaskUpcoming(t, today)).length,
    overdue: 0,
    high_priority: 0,
    completed: tasks.filter((t) => t.status === 'done').length,
    all: tasks.length,
    backlog: tasks.filter((t) => isTaskInBacklog(t)).length,
  };

  const presets: Array<{ id: TaskFilterPreset; label: string }> = [
    { id: 'active', label: 'Active' },
    { id: 'today', label: 'Today' },
    { id: 'upcoming', label: 'Upcoming' },
    { id: 'backlog', label: 'Backlog' },
    { id: 'completed', label: 'Completed' },
  ];

  const activeFilterCount =
    (statusFilter !== 'all' ? 1 : 0) +
    (priorityFilter !== 'all' ? 1 : 0) +
    (tagFilter ? 1 : 0) +
    (categoryFilter ? 1 : 0);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      {/* Essential presets */}
      <div
        role="tablist"
        aria-label="Task filter presets"
        className="flex flex-wrap items-center gap-0.5"
      >
        {presets.map((item) => {
          const active = preset === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChangePreset(item.id)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                active
                  ? 'bg-accent text-accent-foreground [.forest_&]:bg-[#18221E] [.forest_&]:text-[#E4E8E6]'
                  : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground [.forest_&]:text-[#7E8B85] [.forest_&]:hover:bg-[#18221E]/70 [.forest_&]:hover:text-[#E4E8E6]',
              )}
            >
              <span>{item.label}</span>
              <span className="font-mono text-[10px] text-muted-foreground [.forest_&]:text-[#7E8B85]">
                {counts[item.id]}
              </span>
            </button>
          );
        })}
      </div>

      {/* Search + consolidated popovers */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <div className="flex w-48 max-w-[calc(100vw-2rem)] items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5 transition-all duration-200 focus-within:w-64 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]">
          <Search
            className="h-3.5 w-3.5 shrink-0 text-muted-foreground [.forest_&]:text-[#7E8B85]"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onChangeSearchQuery(e.target.value)}
            placeholder="Search tasks…"
            title="Search tasks by title, description, or #tag"
            aria-label="Search tasks"
            className="w-full min-w-0 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none [.forest_&]:text-[#E4E8E6]"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => onChangeSearchQuery('')}
              aria-label="Clear task search"
              className="shrink-0 text-muted-foreground transition-colors hover:text-foreground cursor-pointer [.forest_&]:text-[#7E8B85] [.forest_&]:hover:text-[#E4E8E6]"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <ToolbarPopover
          label="Filter"
          icon={SlidersHorizontal}
          badge={activeFilterCount > 0 ? `· ${activeFilterCount}` : undefined}
        >
          <div className="space-y-3.5">
            <PopoverSection label="Status">
              <div role="listbox" aria-label="Status" className="space-y-0.5">
                {(
                  [
                    { value: 'all', label: 'All' },
                    { value: 'backlog', label: 'Backlog' },
                    { value: 'todo', label: 'To do' },
                    { value: 'in_progress', label: 'In progress' },
                    { value: 'done', label: 'Done' },
                  ] as const
                ).map((option) => (
                  <OptionRow
                    key={option.value}
                    label={option.label}
                    selected={statusFilter === option.value}
                    onSelect={() => onChangeStatusFilter(option.value)}
                  />
                ))}
              </div>
            </PopoverSection>

            <PopoverSection label="Priority">
              <div role="listbox" aria-label="Priority" className="space-y-0.5">
                {(
                  [
                    { value: 'all', label: 'All' },
                    { value: 'high', label: 'High' },
                    { value: 'medium', label: 'Medium' },
                    { value: 'low', label: 'Low' },
                  ] as const
                ).map((option) => (
                  <OptionRow
                    key={option.value}
                    label={option.label}
                    selected={priorityFilter === option.value}
                    onSelect={() => onChangePriorityFilter(option.value)}
                  />
                ))}
              </div>
            </PopoverSection>

            {allTags.length > 0 ? (
              <PopoverSection label="Tag">
                <div
                  role="listbox"
                  aria-label="Tag"
                  className="max-h-28 space-y-0.5 overflow-y-auto"
                >
                  <OptionRow
                    label="All tags"
                    selected={tagFilter === null}
                    onSelect={() => onChangeTagFilter(null)}
                  />
                  {allTags.map((tag) => (
                    <OptionRow
                      key={tag}
                      label={`#${tag}`}
                      selected={tagFilter === tag}
                      onSelect={() => onChangeTagFilter(tag)}
                    />
                  ))}
                </div>
              </PopoverSection>
            ) : null}

            {allCategories.length > 0 ? (
              <PopoverSection label="Category">
                <div
                  role="listbox"
                  aria-label="Category"
                  className="max-h-28 space-y-0.5 overflow-y-auto"
                >
                  <OptionRow
                    label="All categories"
                    selected={categoryFilter === null}
                    onSelect={() => onChangeCategoryFilter(null)}
                  />
                  {allCategories.map((category) => (
                    <OptionRow
                      key={category}
                      label={category}
                      selected={categoryFilter === category}
                      onSelect={() => onChangeCategoryFilter(category)}
                    />
                  ))}
                </div>
              </PopoverSection>
            ) : null}

            <div className="border-t border-border pt-2.5 [.forest_&]:border-[#1E2623]">
              <button
                type="button"
                onClick={onClearFilters}
                className="rounded px-1 py-0.5 text-[11px] font-medium text-[#6E9E88] transition-colors hover:text-[#8AB8A3] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer"
              >
                Reset filters
              </button>
            </div>
          </div>
        </ToolbarPopover>

        <ToolbarPopover label="Display" icon={LayoutGrid}>
          <div className="space-y-3.5">
            <PopoverSection label="View mode">
              <div
                role="group"
                aria-label="Task view mode"
                className="grid grid-cols-3 gap-1 rounded-lg border border-border bg-card p-1 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#111614]"
              >
                {(
                  [
                    { id: 'list', label: 'List', icon: List },
                    { id: 'board', label: 'Board', icon: Kanban },
                    { id: 'schedule', label: 'Schedule', icon: CalendarDays },
                  ] as const
                ).map((mode) => {
                  const Icon = mode.icon;
                  const selected = viewMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => onChangeViewMode(mode.id)}
                      aria-pressed={selected}
                      className={cn(
                        'inline-flex items-center justify-center gap-1 rounded-md px-1 py-1.5 text-[11px] font-medium transition-colors cursor-pointer',
                        selected
                          ? 'bg-accent text-accent-foreground [.forest_&]:bg-[#1E2623] [.forest_&]:text-[#E4E8E6]'
                          : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground [.forest_&]:text-[#7E8B85] [.forest_&]:hover:bg-[#18221E] [.forest_&]:hover:text-[#E4E8E6]',
                      )}
                    >
                      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>{mode.label}</span>
                    </button>
                  );
                })}
              </div>
            </PopoverSection>

            {viewMode === 'board' && boardLayout && onChangeBoardLayout ? (
              <PopoverSection label="Board layout">
                <div
                  role="group"
                  aria-label="Board layout preset"
                  className="grid grid-cols-3 gap-1 rounded-lg border border-border bg-card p-1 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#111614]"
                >
                  {(
                    [
                      { id: 'dock', label: '3 + 1 Dock', icon: LayoutPanelTop },
                      { id: 'grid2x2', label: '2 × 2 Grid', icon: LayoutGrid },
                      { id: 'columns4', label: '4 Columns', icon: Columns4 },
                    ] as const
                  ).map((item) => {
                    const Icon = item.icon;
                    const selected = boardLayout === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-testid={`board-layout-${item.id}`}
                        onClick={() => onChangeBoardLayout(item.id)}
                        aria-pressed={selected}
                        title={item.label}
                        className={cn(
                          'inline-flex flex-col items-center justify-center gap-1 rounded-md px-1 py-1.5 text-[10px] font-medium transition-colors cursor-pointer',
                          selected
                            ? 'bg-accent text-accent-foreground [.forest_&]:bg-[#1E2623] [.forest_&]:text-[#E4E8E6]'
                            : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground [.forest_&]:text-[#7E8B85] [.forest_&]:hover:bg-[#18221E] [.forest_&]:hover:text-[#E4E8E6]',
                        )}
                      >
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                        <span className="whitespace-nowrap">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </PopoverSection>
            ) : null}

            <PopoverSection label="Sort by">
              <select
                aria-label="Sort tasks by"
                value={sortBy}
                onChange={(e) => onChangeSortBy(e.target.value as TaskSortBy)}
                className={COMPACT_SELECT_CLASSES}
              >
                <option value="dueDate">Due date</option>
                <option value="priority">Priority</option>
                <option value="createdAt">Created</option>
                <option value="updatedAt">Updated</option>
              </select>
            </PopoverSection>

            {viewMode !== 'schedule' ? (
              <PopoverSection label="Group by">
                <select
                  aria-label="Group tasks by"
                  value={groupBy}
                  onChange={(e) =>
                    onChangeGroupBy(e.target.value as TaskGroupByMode)
                  }
                  className={COMPACT_SELECT_CLASSES}
                >
                  <option value="group">Group</option>
                  <option value="none">None</option>
                  <option value="priority">Priority</option>
                </select>
              </PopoverSection>
            ) : null}
          </div>
        </ToolbarPopover>
      </div>
    </div>
  );
}
