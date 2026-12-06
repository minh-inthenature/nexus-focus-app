import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { cn } from '@/utils/cn';

export interface EditorialSectionHeaderProps {
  title: string;
  /** Optional quiet descriptor rendered beside the title. */
  hint?: string;
  /** Defaults to `View all`. */
  actionLabel?: string;
  actionTo?: string;
  onAction?: () => void;
  className?: string;
}

const ACTION_CLASS =
  'group inline-flex items-center gap-1.5 rounded-full text-[11px] font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6E9E88]/50 cursor-pointer';

/**
 * Restrained editorial section heading with an optional quiet `View all →`
 * affordance, shared by the Home sections.
 */
export function EditorialSectionHeader({
  title,
  hint,
  actionLabel = 'View all',
  actionTo,
  onAction,
  className,
}: EditorialSectionHeaderProps) {
  const action = actionTo ? (
    <Link to={actionTo} className={ACTION_CLASS}>
      <span>{actionLabel}</span>
      <ArrowRight
        className="h-3 w-3 transition-transform duration-150 group-hover:translate-x-0.5"
        aria-hidden="true"
      />
    </Link>
  ) : onAction ? (
    <button type="button" onClick={onAction} className={ACTION_CLASS}>
      <span>{actionLabel}</span>
      <ArrowRight
        className="h-3 w-3 transition-transform duration-150 group-hover:translate-x-0.5"
        aria-hidden="true"
      />
    </button>
  ) : null;

  return (
    <div
      className={cn(
        'flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1',
        className,
      )}
    >
      <div className="flex min-w-0 items-baseline gap-2.5">
        <h2 className="text-sm font-medium tracking-[-0.01em] text-foreground">
          {title}
        </h2>
        {hint ? (
          <span className="text-[11px] tabular-nums text-muted-foreground">{hint}</span>
        ) : null}
      </div>
      {action}
    </div>
  );
}
