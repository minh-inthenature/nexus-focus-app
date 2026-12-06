import { useState, type FormEvent } from 'react';
import { Play, Plus } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useFocusStore } from '@/features/focus/stores/useFocusStore';
import {
  AnimatedTaskCheckbox,
  AnimatedTaskTitle,
  useDelayedTaskCompletion,
} from '@/features/tasks/components/TaskCompletionPrimitives';
import { formatDurationLabel } from '@/features/tasks/utils/taskFilters';
import type { TaskPriority, TaskRecord } from '@/services';
import { cn } from '@/utils/cn';
import type {
  EditorialTaskGroup,
  TodayFocusGroups,
} from '../utils/dashboardSelectors';
import { EditorialSectionHeader } from './EditorialSectionHeader';

const GROUP_LABEL_CLASS: Record<EditorialTaskGroup['tone'], string> = {
  overdue: 'text-[#D4846A]',
  sage: 'text-[#6E9E88]',
  muted: 'text-muted-foreground',
};

const PRIORITY_COPY: Record<Exclude<TaskPriority, 'medium'>, string> = {
  high: 'High',
  low: 'Low',
};

function TaskTag({
  children,
  tone = 'muted',
}: {
  children: string;
  tone?: 'muted' | 'sage' | 'terracotta';
}) {
  return (
    <span
      className={cn(
        'inline-flex max-w-[9rem] items-center truncate rounded-full border px-1.5 py-[1px] text-[10px] font-medium leading-4',
        tone === 'terracotta'
          ? 'border-[#D4846A]/30 bg-[#D4846A]/10 text-[#D4846A]'
          : tone === 'sage'
            ? 'border-[#6E9E88]/30 bg-[#6E9E88]/10 text-[#6E9E88]'
            : 'border-border bg-muted text-muted-foreground',
      )}
    >
      {children}
    </span>
  );
}

export interface TodayFocusCardProps {
  data: TodayFocusGroups;
  hasAnyTasks: boolean;
  /** Mobile shells keep the Focus affordance permanently visible. */
  isMobile?: boolean;
  onToggleComplete: (taskId: string) => Promise<unknown> | void;
  onOpenTask: (task: TaskRecord) => void;
  onCreateTask: (title: string) => Promise<void> | void;
}

/**
 * Editorial `Today's Focus` card: Overdue → Due today → In progress → Active
 * rows in a single hairline card, with tactile completion, quiet tags, a
 * hover-revealed Focus affordance, and an inline quick-add row.
 */
export function TodayFocusCard({
  data,
  hasAnyTasks,
  isMobile = false,
  onToggleComplete,
  onOpenTask,
  onCreateTask,
}: TodayFocusCardProps) {
  const navigate = useNavigate();
  const launchForTask = useFocusStore((state) => state.launchForTask);
  const { isSettling, isVisuallyDone, handleToggle } =
    useDelayedTaskCompletion(onToggleComplete);

  const [draft, setDraft] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleQuickAdd = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const title = draft.trim();
    if (!title || isSubmitting) return;

    setIsSubmitting(true);
    try {
      await onCreateTask(title);
      setDraft('');
    } catch {
      // Keep the draft so the user can retry; the page surfaces store errors.
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section aria-label="Today's Focus" className="space-y-4">
      <EditorialSectionHeader
        title="Today's Focus"
        hint={data.totalCount > 0 ? `${data.totalCount} open` : undefined}
        actionLabel="View all"
        actionTo="/tasks"
      />

      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        {data.groups.length === 0 ? (
          <div className="px-4 py-7 text-center">
            <p className="text-sm font-medium text-foreground">
              Nothing pressing today
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {hasAnyTasks
                ? 'Your focus list is clear — enjoy the breathing room.'
                : 'Capture the first task below and begin gently.'}
            </p>
          </div>
        ) : (
          <div className="px-1.5 py-1.5">
            {data.groups.map((group) => (
              <div key={group.key} className="pt-1.5 first:pt-0">
                <div className="flex items-center gap-2 px-3 pt-1.5 pb-1">
                  <span
                    className={cn(
                      'text-[10px] font-medium uppercase tracking-[0.16em]',
                      GROUP_LABEL_CLASS[group.tone],
                    )}
                  >
                    {group.label}
                  </span>
                  <span className="text-[10px] tabular-nums text-subtle-foreground">
                    {group.tasks.length}
                  </span>
                </div>

                <div className="divide-y divide-border">
                  {group.tasks.map((task) => {
                    const isDone = task.status === 'done';
                    const visualDone = isVisuallyDone(task.id, isDone);
                    const durationLabel = formatDurationLabel(
                      task.durationMinutes,
                    );
                    const priorityTag =
                      task.priority !== 'medium' ? task.priority : null;

                    return (
                      <div
                        key={task.id}
                        className={cn(
                          'group/row flex items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors duration-150 hover:bg-accent/50',
                          isSettling(task.id) && 'nexus-task-settling',
                        )}
                      >
                        <AnimatedTaskCheckbox
                          checked={visualDone}
                          size={isMobile ? 'touch' : 'sm'}
                          ariaLabel={
                            visualDone
                              ? `Reopen "${task.title}"`
                              : `Complete "${task.title}"`
                          }
                          onToggle={() => handleToggle(task.id, isDone)}
                        />

                        <button
                          type="button"
                          onClick={() => onOpenTask(task)}
                          className="min-w-0 flex-1 cursor-pointer text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6E9E88]/50"
                        >
                          <span
                            className={cn(
                              'block truncate text-[13.5px] font-medium leading-snug',
                              visualDone ? 'text-muted-foreground' : 'text-foreground',
                            )}
                          >
                            <AnimatedTaskTitle
                              title={task.title}
                              struck={visualDone}
                              className="max-w-full truncate"
                            />
                          </span>

                          {task.group ||
                          priorityTag ||
                          task.dueTime ||
                          durationLabel ? (
                            <span className="mt-1 flex flex-wrap items-center gap-1.5">
                              {task.group ? (
                                <TaskTag>{task.group}</TaskTag>
                              ) : null}
                              {priorityTag ? (
                                <TaskTag
                                  tone={
                                    priorityTag === 'high'
                                      ? 'terracotta'
                                      : undefined
                                  }
                                >
                                  {PRIORITY_COPY[priorityTag]}
                                </TaskTag>
                              ) : null}
                              {task.dueTime ? (
                                <span className="text-[10px] tabular-nums text-muted-foreground">
                                  {task.dueTime}
                                </span>
                              ) : null}
                              {durationLabel ? (
                                <span className="text-[10px] tabular-nums text-muted-foreground">
                                  {durationLabel}
                                </span>
                              ) : null}
                            </span>
                          ) : null}
                        </button>

                        {!isDone ? (
                          <button
                            type="button"
                            onClick={() => {
                              launchForTask(task);
                              navigate('/focus');
                            }}
                            aria-label={`Focus on "${task.title}"`}
                            title="Start a focus session"
                            className={cn(
                              'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-all duration-150 hover:bg-accent hover:text-[#6E9E88] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6E9E88]/50 cursor-pointer',
                              isMobile
                                ? 'opacity-100'
                                : 'opacity-0 group-hover/row:opacity-100',
                            )}
                          >
                            <Play
                              className="h-2.5 w-2.5 fill-current"
                              aria-hidden="true"
                            />
                          </button>
                        ) : (
                          <span className="w-7 shrink-0" aria-hidden="true" />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        <form
          onSubmit={handleQuickAdd}
          className="flex items-center gap-2.5 border-t border-border px-4 py-3"
        >
          <Plus className="h-3.5 w-3.5 shrink-0 text-subtle-foreground" aria-hidden="true" />
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Add a task for today..."
            aria-label="Add a task for today"
            autoComplete="off"
            disabled={isSubmitting}
            className="min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-subtle-foreground focus:outline-none disabled:opacity-60 sm:text-sm"
          />
          {draft.trim().length > 0 ? (
            <kbd className="shrink-0 rounded border border-border bg-muted px-1.5 py-0.5 font-sans text-[10px] text-muted-foreground">
              ↵
            </kbd>
          ) : null}
        </form>
      </div>
    </section>
  );
}
