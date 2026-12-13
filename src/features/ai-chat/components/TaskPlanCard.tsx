import { useState } from 'react';
import {
  Calendar,
  Check,
  CheckCircle2,
  ListChecks,
  Loader2,
  Plus,
} from 'lucide-react';
import { useTasksStore } from '@/features/tasks/stores/useTasksStore';
import {
  bulkAddPlannedTasksToDexie,
  type PlannedTaskItem,
} from '@/services/geminiService';
import { useAuthStore } from '@/stores/useAuthStore';
import { cn } from '@/utils/cn';

export interface TaskPlanCardProps {
  readonly tasks: readonly PlannedTaskItem[];
  readonly linkedNoteId?: string | null;
}

const PRIORITY_BADGE_MAP = {
  high: {
    label: 'High',
    dotClass: 'bg-[#e07a5f]',
    pillClass: 'border-[#e07a5f]/35 bg-[#e07a5f]/15 text-[#f09b84]',
  },
  medium: {
    label: 'Medium',
    dotClass: 'bg-amber-400',
    pillClass: 'border-amber-400/30 bg-amber-400/10 text-amber-300',
  },
  low: {
    label: 'Low',
    dotClass: 'bg-emerald-400/80',
    pillClass: 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300',
  },
} as const;

/**
 * Interactive Task Plan Card rendered inside a Nexus AI assistant bubble.
 * Lets the user toggle proposed tasks and bulk-insert them into Dexie.
 */
export function TaskPlanCard({ tasks, linkedNoteId }: TaskPlanCardProps) {
  const userId = useAuthStore((s) => s.session?.user.id);
  const refreshTasks = useTasksStore((s) => s.refreshTasks);

  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(
    () => new Set(tasks.map((_, index) => index)),
  );
  const [adding, setAdding] = useState(false);
  const [addedCount, setAddedCount] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const allSelected =
    tasks.length > 0 && selectedIndices.size === tasks.length;
  const selectedTasks = tasks.filter((_, index) => selectedIndices.has(index));
  const isLocked = adding || addedCount !== null;

  const toggleIndex = (index: number) => {
    if (isLocked) return;
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return next;
    });
  };

  const toggleAll = () => {
    if (isLocked) return;
    if (allSelected) {
      setSelectedIndices(new Set());
    } else {
      setSelectedIndices(new Set(tasks.map((_, index) => index)));
    }
  };

  const handleBulkAdd = async () => {
    if (isLocked || selectedTasks.length === 0) return;
    setAdding(true);
    setError(null);
    try {
      const created = await bulkAddPlannedTasksToDexie(selectedTasks, {
        userId: userId ?? 'local',
        linkedNoteId: linkedNoteId ?? null,
      });
      await refreshTasks().catch(() => undefined);
      setAddedCount(created.length);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not save tasks to Dexie.',
      );
    } finally {
      setAdding(false);
    }
  };

  return (
    <div
      data-testid="ai-task-plan-card"
      className="mt-2.5 overflow-hidden rounded-xl border border-white/10 bg-[#121514]/90 shadow-lg"
    >
      {/* Card Header */}
      <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-white/[0.025] px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <ListChecks
            className="h-3.5 w-3.5 shrink-0 text-[#e07a5f]"
            aria-hidden="true"
          />
          <span className="truncate text-[11px] font-semibold tracking-tight text-foreground">
            Task Plan
          </span>
          <span className="rounded-full bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            {selectedTasks.length}/{tasks.length}
          </span>
        </div>

        {addedCount === null ? (
          <button
            type="button"
            onClick={toggleAll}
            disabled={adding}
            className="text-[10px] font-medium text-muted-foreground transition-colors hover:text-foreground cursor-pointer disabled:opacity-40"
          >
            {allSelected ? 'Clear all' : 'Select all'}
          </button>
        ) : null}
      </div>

      {/* Proposed Task Rows */}
      <div className="max-h-56 divide-y divide-white/[0.06] overflow-y-auto [scrollbar-width:thin]">
        {tasks.map((task, index) => {
          const checked = selectedIndices.has(index);
          const priorityMeta = PRIORITY_BADGE_MAP[task.priority];
          return (
            <label
              key={`${index}-${task.title}`}
              className={cn(
                'flex items-start gap-2.5 px-3 py-2 transition-colors',
                !isLocked && 'cursor-pointer hover:bg-white/[0.03]',
                !checked && 'opacity-55',
              )}
            >
              <input
                type="checkbox"
                checked={checked}
                disabled={isLocked}
                onChange={() => toggleIndex(index)}
                className="sr-only"
              />
              <span
                aria-hidden="true"
                className={cn(
                  'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
                  checked
                    ? 'border-[#e07a5f] bg-[#e07a5f] text-white'
                    : 'border-white/20 bg-white/[0.03] text-transparent',
                )}
              >
                <Check className="h-2.5 w-2.5 stroke-[2.5]" />
              </span>

              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-medium leading-snug text-foreground break-words">
                  {task.title}
                </p>
                {task.description ? (
                  <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                    {task.description}
                  </p>
                ) : null}
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9.5px] font-medium',
                      priorityMeta.pillClass,
                    )}
                  >
                    <span
                      className={cn(
                        'h-1.5 w-1.5 rounded-full',
                        priorityMeta.dotClass,
                      )}
                    />
                    {priorityMeta.label}
                  </span>

                  {task.dueDate ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[9.5px] text-muted-foreground">
                      <Calendar className="h-2.5 w-2.5" aria-hidden="true" />
                      {task.dueDate}
                      {task.dueTime ? ` ${task.dueTime}` : ''}
                    </span>
                  ) : null}

                  {task.category ? (
                    <span className="rounded-full border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[9.5px] text-muted-foreground">
                      {task.category}
                    </span>
                  ) : null}
                </div>
              </div>
            </label>
          );
        })}
      </div>

      {/* Footer / Bulk Insert Action */}
      <div className="flex items-center justify-between gap-2 border-t border-white/10 bg-white/[0.02] px-3 py-2">
        {error ? (
          <span className="min-w-0 flex-1 truncate text-[10.5px] text-destructive">
            {error}
          </span>
        ) : (
          <span className="text-[10.5px] text-muted-foreground">
            {addedCount !== null
              ? 'Saved to local workspace'
              : 'Direct sync to Dexie Tasks'}
          </span>
        )}

        {addedCount !== null ? (
          <span
            data-testid="ai-task-plan-added-badge"
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-300"
          >
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              Added {addedCount} {addedCount === 1 ? 'task' : 'tasks'}
            </span>
          </span>
        ) : (
          <button
            type="button"
            disabled={adding || selectedTasks.length === 0}
            onClick={() => void handleBulkAdd()}
            title="Add Selected to Tasks"
            data-testid="ai-task-plan-add-btn"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#e07a5f] px-2.5 py-1.5 text-[11px] font-medium text-white shadow-sm transition-all hover:bg-[#e07a5f]/90 active:scale-[0.98] disabled:opacity-40 cursor-pointer"
          >
            {adding ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <Plus className="h-3 w-3" aria-hidden="true" />
            )}
            <span>Thêm vào Tasks</span>
          </button>
        )}
      </div>
    </div>
  );
}
