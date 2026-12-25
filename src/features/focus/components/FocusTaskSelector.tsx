import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { ChevronDown, Plus, Search, Star, X } from 'lucide-react';
import {
  extractAllTaskGroups,
  formatDurationLabel,
  isTaskDueToday,
  isTaskOverdue,
} from '@/features/tasks/utils/taskFilters';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import type { TaskRecord } from '@/services';
import { cn } from '@/utils/cn';

export interface FocusTaskSelectorProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  allTasks: readonly TaskRecord[];
  sortedTasks: readonly TaskRecord[];
  linkedTaskId: string | null;
  activeTitle: string | null;
  isRunning: boolean;
  isBreak: boolean;
  todayTaskDate: string;
  /** Visual trigger variant: compact `pill` for active timer bar or full-width `row` for Freedom config card. */
  variant?: 'pill' | 'row';
  onSelectTask: (task: TaskRecord | null) => void;
  onCreateTask: (input: {
    title: string;
    group?: string;
  }) => Promise<TaskRecord>;
}

/**
 * Responsive task picker for the Focus view with inline search, quick-add task
 * creation (persisted to IndexedDB + Supabase sync), and optional group chips.
 * Renders as an anchored dropdown on Desktop and a touch-friendly bottom sheet on Mobile.
 */
export function FocusTaskSelector({
  open,
  onOpenChange,
  allTasks,
  sortedTasks,
  linkedTaskId,
  activeTitle,
  isRunning,
  isBreak,
  todayTaskDate,
  variant = 'pill',
  onSelectTask,
  onCreateTask,
}: FocusTaskSelectorProps) {
  const isMobile = useMediaQuery('(max-width: 639px)');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [query, setQuery] = useState('');
  const [quickAddMode, setQuickAddMode] = useState(false);
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const trimmedQuery = query.trim();

  const existingGroups = useMemo(
    () => extractAllTaskGroups(allTasks),
    [allTasks],
  );

  const filteredTasks = useMemo(() => {
    if (!trimmedQuery) return sortedTasks;
    const needle = trimmedQuery.toLowerCase();
    return sortedTasks.filter((task) => {
      const titleMatch = task.title.toLowerCase().includes(needle);
      const groupMatch = task.group?.toLowerCase().includes(needle) ?? false;
      return titleMatch || groupMatch;
    });
  }, [sortedTasks, trimmedQuery]);

  const hasExactMatch = useMemo(() => {
    if (!trimmedQuery) return false;
    const needle = trimmedQuery.toLowerCase();
    return sortedTasks.some(
      (task) => task.title.trim().toLowerCase() === needle,
    );
  }, [sortedTasks, trimmedQuery]);

  const canQuickCreate = trimmedQuery.length > 0 && !hasExactMatch;
  const showGroupPicker =
    (trimmedQuery.length > 0 || quickAddMode) && existingGroups.length > 0;

  const resetLocalState = () => {
    setQuery('');
    setQuickAddMode(false);
    setSelectedGroup(null);
    setCreateError(null);
    setCreating(false);
  };

  const closeSelector = () => {
    onOpenChange(false);
    resetLocalState();
  };

  useEffect(() => {
    if (!open) {
      resetLocalState();
      return;
    }
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (isMobile) return;
      const target = e.target as Node;
      if (containerRef.current && !containerRef.current.contains(target)) {
        onOpenChange(false);
        resetLocalState();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onOpenChange(false);
        resetLocalState();
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, isMobile, onOpenChange]);

  const handleQuickCreate = async () => {
    if (!trimmedQuery || creating) return;
    setCreating(true);
    setCreateError(null);
    try {
      const created = await onCreateTask({
        title: trimmedQuery,
        ...(selectedGroup ? { group: selectedGroup } : {}),
      });
      onSelectTask(created);
      closeSelector();
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : 'Could not create task.',
      );
      setCreating(false);
    }
  };

  const handleInputKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (
      e.key === 'Enter' &&
      trimmedQuery.length > 0 &&
      (filteredTasks.length === 0 || quickAddMode)
    ) {
      e.preventDefault();
      void handleQuickCreate();
    }
  };

  const handleActivateQuickAdd = () => {
    setQuickAddMode(true);
    setCreateError(null);
    window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
  };

  const panelBody = (
    <>
      {/* Pinned Search / Quick-Add Input */}
      <div className="shrink-0 space-y-2 border-b border-[#1E2623] p-2">
        <div className="flex items-center gap-2 rounded-lg border border-[#1E2623] bg-[#111614] px-2.5 py-2 focus-within:border-[#8FB580]/60">
          {quickAddMode ? (
            <Plus
              className="h-3.5 w-3.5 shrink-0 text-[#8FB580]"
              aria-hidden="true"
            />
          ) : (
            <Search
              className="h-3.5 w-3.5 shrink-0 text-[#7E8B85]"
              aria-hidden="true"
            />
          )}
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (createError) setCreateError(null);
            }}
            onKeyDown={handleInputKeyDown}
            disabled={creating}
            placeholder={
              quickAddMode
                ? 'New task title...'
                : 'Search or + New task...'
            }
            aria-label="Search or create a task"
            data-testid="focus-task-search-input"
            className="min-w-0 flex-1 bg-transparent text-xs text-[#E4E8E6] placeholder:text-[#7E8B85] focus:outline-none disabled:opacity-60"
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setCreateError(null);
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[#7E8B85] transition-colors hover:text-[#E4E8E6] cursor-pointer"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        {/* Optional Quick Group Picker */}
        {showGroupPicker ? (
          <div
            className="flex items-center gap-1.5 overflow-x-auto pb-0.5"
            role="group"
            aria-label="Task group"
          >
            <button
              type="button"
              onClick={() => setSelectedGroup(null)}
              className={cn(
                'shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-medium transition-colors cursor-pointer',
                selectedGroup === null
                  ? 'border-[#8FB580]/60 bg-[#8FB580]/15 text-[#E4E8E6]'
                  : 'border-[#1E2623] bg-[#111614] text-[#7E8B85] hover:text-[#E4E8E6]',
              )}
            >
              Unassigned
            </button>
            {existingGroups.map((group) => {
              const active = selectedGroup === group;
              return (
                <button
                  key={group}
                  type="button"
                  onClick={() => setSelectedGroup(group)}
                  className={cn(
                    'shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-medium transition-colors cursor-pointer',
                    active
                      ? 'border-[#8FB580]/60 bg-[#8FB580]/15 text-[#E4E8E6]'
                      : 'border-[#1E2623] bg-[#111614] text-[#7E8B85] hover:text-[#E4E8E6]',
                  )}
                >
                  {group}
                </button>
              );
            })}
          </div>
        ) : null}

        {/* Inline Quick-Create Action */}
        {canQuickCreate ? (
          <button
            type="button"
            disabled={creating}
            onClick={() => void handleQuickCreate()}
            data-testid="focus-quick-add-submit"
            className={cn(
              'flex w-full items-center justify-between gap-2 rounded-lg border border-[#8FB580]/45 bg-[#8FB580]/12 px-2.5 text-left text-xs font-medium text-[#E4E8E6] transition-colors hover:bg-[#8FB580]/20 disabled:opacity-60 cursor-pointer',
              isMobile ? 'min-h-[44px] py-2.5' : 'py-2',
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              <Plus
                className="h-3.5 w-3.5 shrink-0 text-[#8FB580]"
                aria-hidden="true"
              />
              <span className="truncate">
                {creating
                  ? 'Creating task…'
                  : `Create "${trimmedQuery}"`}
                {selectedGroup ? (
                  <span className="ml-1.5 text-[10px] font-normal text-[#7E8B85]">
                    in {selectedGroup}
                  </span>
                ) : null}
              </span>
            </span>
            {!isMobile ? (
              <kbd className="shrink-0 rounded border border-[#8FB580]/30 bg-[#0D1210] px-1.5 py-0.5 text-[10px] font-normal text-[#8FB580]">
                Enter
              </kbd>
            ) : null}
          </button>
        ) : null}

        {createError ? (
          <p className="px-1 text-[11px] text-[#D4846A]" role="alert">
            {createError}
          </p>
        ) : null}
      </div>

      {/* Scrollable Task List */}
      <div
        className={cn(
          'overflow-y-auto p-1.5',
          isMobile ? 'max-h-[50vh] flex-1' : 'max-h-60',
        )}
      >
        {activeTitle && !trimmedQuery ? (
          <button
            type="button"
            role="option"
            aria-selected={false}
            onClick={() => {
              onSelectTask(null);
              closeSelector();
            }}
            className={cn(
              'flex w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs text-[#7E8B85] transition-colors hover:bg-[#161D1A] hover:text-[#E4E8E6] cursor-pointer',
              isMobile ? 'min-h-[44px] py-2.5' : 'py-2',
            )}
          >
            <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Clear linked task (free focus)</span>
          </button>
        ) : null}

        {filteredTasks.length === 0 ? (
          <div className="px-3 py-4 text-center text-xs text-[#7E8B85]">
            {trimmedQuery
              ? 'No matching tasks. Press Enter to create it.'
              : 'No active tasks found.'}
          </div>
        ) : (
          filteredTasks.map((task) => {
            const isSelected = task.id === linkedTaskId;
            const isToday =
              isTaskOverdue(task, todayTaskDate) ||
              isTaskDueToday(task, todayTaskDate);
            const durLabel = formatDurationLabel(task.durationMinutes);
            return (
              <button
                key={task.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  onSelectTask(task);
                  closeSelector();
                }}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-xs transition-colors cursor-pointer',
                  isMobile ? 'min-h-[44px] py-2.5' : 'py-2',
                  isSelected
                    ? 'bg-[#18221E] text-[#E4E8E6]'
                    : 'text-[#E4E8E6] hover:bg-[#161D1A]',
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  {task.isStarred ? (
                    <Star
                      className="h-3 w-3 shrink-0 fill-[#D4846A] text-[#D4846A]"
                      aria-hidden="true"
                    />
                  ) : (
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#8FB580]/70"
                      aria-hidden="true"
                    />
                  )}
                  <span className="truncate font-medium">{task.title}</span>
                </span>

                <span className="flex shrink-0 items-center gap-1.5 text-[10px] text-[#7E8B85] tabular-nums">
                  {task.group ? (
                    <span className="hidden max-w-[76px] truncate rounded border border-[#1E2623] px-1.5 py-0.5 sm:inline">
                      {task.group}
                    </span>
                  ) : null}
                  {isToday ? (
                    <span className="text-[#D4846A]">Today</span>
                  ) : null}
                  {durLabel ? (
                    <span className="rounded border border-[#1E2623] px-1.5 py-0.5">
                      {durLabel}
                    </span>
                  ) : null}
                </span>
              </button>
            );
          })
        )}
      </div>

      {/* Pinned "+ New task..." Footer Trigger */}
      {!trimmedQuery && !quickAddMode ? (
        <div className="shrink-0 border-t border-[#1E2623] p-1.5">
          <button
            type="button"
            onClick={handleActivateQuickAdd}
            data-testid="focus-new-task-trigger"
            className={cn(
              'flex w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-[#8FB580] transition-colors hover:bg-[#18221E] cursor-pointer',
              isMobile ? 'min-h-[44px] py-2.5' : 'py-2',
            )}
          >
            <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>New task...</span>
          </button>
        </div>
      ) : null}
    </>
  );

  return (
    <div
      className={cn(
        'relative min-w-0',
        variant === 'row' ? 'w-full' : 'flex-1 max-w-xs sm:max-w-sm',
      )}
      ref={containerRef}
    >
      {variant === 'row' ? (
        <button
          type="button"
          onClick={() => (open ? closeSelector() : onOpenChange(true))}
          aria-expanded={open}
          aria-haspopup="listbox"
          data-testid="focus-task-selector-trigger"
          className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[#1A231F] cursor-pointer"
        >
          <span className="flex min-w-0 items-center gap-3">
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#232E29] bg-[#0D1210]"
              aria-hidden="true"
            >
              <span
                className={cn(
                  'h-2 w-2 rounded-full',
                  activeTitle ? 'bg-[#8FB580]' : 'bg-[#7E8B85]/60',
                )}
              />
            </span>
            <span className="min-w-0">
              <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7E8B85]">
                Session Name / Task
              </span>
              <span
                className={cn(
                  'mt-0.5 block truncate text-sm font-medium',
                  activeTitle ? 'text-[#E4E8E6]' : 'text-[#9BA8A2]',
                )}
              >
                {activeTitle ?? 'Select or + New task...'}
              </span>
            </span>
          </span>
          <ChevronDown
            className={cn(
              'h-4 w-4 shrink-0 text-[#7E8B85] transition-transform',
              open && 'rotate-180',
            )}
            aria-hidden="true"
          />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => (open ? closeSelector() : onOpenChange(true))}
          aria-expanded={open}
          aria-haspopup="listbox"
          data-testid="focus-task-selector-trigger"
          className="flex w-full items-center justify-between gap-2.5 rounded-full border border-[#232E29] bg-[#0D1210] px-4 py-2 text-xs transition-colors hover:border-[#2F3D37] cursor-pointer"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span
              className={cn(
                'h-1.5 w-1.5 shrink-0 rounded-full',
                isRunning
                  ? isBreak
                    ? 'bg-[#D4846A]'
                    : 'bg-[#8FB580]'
                  : activeTitle
                    ? 'bg-[#D4846A]'
                    : 'bg-[#7E8B85]/50',
              )}
              aria-hidden="true"
            />
            <span className="truncate text-[#E4E8E6]">
              {activeTitle ? (
                <>
                  <span className="text-[#7E8B85]">Task: </span>
                  <span className="font-medium">{activeTitle}</span>
                </>
              ) : (
                <span className="text-[#7E8B85]">Select a task...</span>
              )}
            </span>
          </span>
          <ChevronDown
            className={cn(
              'h-3.5 w-3.5 shrink-0 text-[#7E8B85] transition-transform',
              open && 'rotate-180',
            )}
            aria-hidden="true"
          />
        </button>
      )}

      {open ? (
        isMobile ? (
          <div
            className="fixed inset-0 z-50 flex flex-col justify-end"
            role="dialog"
            aria-modal="true"
            aria-label="Choose a task to focus on"
            data-testid="focus-task-bottom-sheet"
          >
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-black/60 backdrop-blur-[1px]"
              onClick={closeSelector}
            />
            <div
              role="listbox"
              aria-label="Choose a task to focus on"
              className="relative flex max-h-[80vh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-x border-[#1E2623] bg-[#0D1210] pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl"
            >
              <div className="flex justify-center pt-2.5 pb-1" aria-hidden="true">
                <span className="h-1 w-9 rounded-full bg-[#2C3732]" />
              </div>
              <div className="flex items-center justify-between px-4 py-2">
                <span className="text-xs font-medium text-[#E4E8E6]">
                  Select a task
                </span>
                <button
                  type="button"
                  onClick={closeSelector}
                  aria-label="Close task selector"
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-[#1E2623] bg-[#111614] text-[#7E8B85] hover:text-[#E4E8E6] cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              {panelBody}
            </div>
          </div>
        ) : (
          <div
            role="listbox"
            aria-label="Choose a task to focus on"
            data-testid="focus-task-dropdown"
            className={cn(
              'absolute left-0 right-0 z-30 flex min-w-[296px] flex-col overflow-hidden rounded-2xl border border-[#232E29] bg-[#0D1210] shadow-2xl',
              variant === 'row' ? 'top-[calc(100%-2px)] mx-2' : 'top-11',
            )}
          >
            {panelBody}
          </div>
        )
      ) : null}
    </div>
  );
}
