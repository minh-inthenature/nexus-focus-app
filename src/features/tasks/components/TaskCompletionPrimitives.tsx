import { useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '@/utils/cn';

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Coordinates the ~420ms visual completion hold so the checkbox pop, SVG stroke
 * draw, and strikethrough sweep finish cleanly before moving/filtering a task
 * into Done/Completed. Reopening an already-completed task commits immediately.
 */
export function useDelayedTaskCompletion(
  onCommitToggle: (taskId: string) => Promise<unknown> | void,
  delayMs = 420,
) {
  const [completingIds, setCompletingIds] = useState<Set<string>>(
    () => new Set(),
  );
  const timersRef = useRef<Map<string, number>>(new Map());
  const commitRef = useRef(onCommitToggle);
  commitRef.current = onCommitToggle;

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      timers.clear();
    };
  }, []);

  const isSettling = useCallback(
    (taskId: string) => completingIds.has(taskId),
    [completingIds],
  );

  const isVisuallyDone = useCallback(
    (taskId: string, actualDone: boolean) =>
      actualDone || completingIds.has(taskId),
    [completingIds],
  );

  const handleToggle = useCallback(
    (taskId: string, actualDone: boolean) => {
      const existingTimer = timersRef.current.get(taskId);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
        timersRef.current.delete(taskId);
        setCompletingIds((prev) => {
          if (!prev.has(taskId)) return prev;
          const next = new Set(prev);
          next.delete(taskId);
          return next;
        });
        return;
      }

      if (actualDone || prefersReducedMotion() || delayMs <= 0) {
        void commitRef.current(taskId);
        return;
      }

      setCompletingIds((prev) => {
        const next = new Set(prev);
        next.add(taskId);
        return next;
      });

      const timerId = window.setTimeout(() => {
        timersRef.current.delete(taskId);
        setCompletingIds((prev) => {
          if (!prev.has(taskId)) return prev;
          const next = new Set(prev);
          next.delete(taskId);
          return next;
        });
        void commitRef.current(taskId);
      }, delayMs);

      timersRef.current.set(taskId, timerId);
    },
    [delayMs],
  );

  return {
    isSettling,
    isVisuallyDone,
    handleToggle,
  };
}

export interface AnimatedTaskCheckboxProps {
  checked: boolean;
  ariaLabel: string;
  onToggle: () => void;
  size?: 'sm' | 'touch';
  className?: string;
}

/**
 * Tactile sage-accent checkbox featuring spring pop scale and animated SVG
 * checkmark stroke draw.
 */
export function AnimatedTaskCheckbox({
  checked,
  ariaLabel,
  onToggle,
  size = 'sm',
  className,
}: AnimatedTaskCheckboxProps) {
  const box = (
    <span
      data-checked={checked ? 'true' : 'false'}
      className={cn(
        'nexus-check-box flex items-center justify-center border',
        size === 'touch' ? 'h-5 w-5 rounded-md' : 'h-4 w-4 rounded',
        checked
          ? 'border-[#6E9E88] bg-[#6E9E88] text-[#0A0E0C]'
          : size === 'touch'
            ? 'border-[#33403A] bg-transparent text-transparent'
            : 'border-border bg-background text-transparent hover:border-primary/70',
        size === 'sm' && className,
      )}
    >
      <svg
        viewBox="0 0 14 14"
        fill="none"
        className={size === 'touch' ? 'h-3.5 w-3.5' : 'h-3 w-3'}
        aria-hidden="true"
      >
        <path
          d="M2.5 7.2L5.6 10.3L11.5 3.8"
          stroke="currentColor"
          strokeWidth={size === 'touch' ? 2.4 : 2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="nexus-check-path"
        />
      </svg>
    </span>
  );

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className={cn(
        'shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
        size === 'touch'
          ? 'flex h-11 w-11 items-center justify-center rounded-xl active:bg-[#18221E] transition-colors'
          : 'inline-flex items-center justify-center rounded',
        size === 'touch' && className,
      )}
    >
      {box}
    </button>
  );
}

export interface AnimatedTaskTitleProps {
  title: string;
  struck: boolean;
  className?: string;
}

/**
 * Task title wrapper with left-to-right `scaleX` strikethrough sweep and muted
 * color dimming when completed.
 */
export function AnimatedTaskTitle({
  title,
  struck,
  className,
}: AnimatedTaskTitleProps) {
  return (
    <span
      data-struck={struck ? 'true' : 'false'}
      className={cn(
        'nexus-strike-overlay',
        struck && 'text-[#7E8B85]',
        className,
      )}
    >
      {title}
    </span>
  );
}
