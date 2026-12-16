import { ArrowDown, ArrowUp, X } from 'lucide-react';
import type { useNoteSearchJump } from '../hooks/useNoteSearchJump';

export function NoteSearchPill({ jump }: { jump: ReturnType<typeof useNoteSearchJump> }) {
  const { request, index, count, move, dismiss } = jump;
  if (!request || !count) return null;

  const buttonClass = 'grid size-7 shrink-0 place-items-center rounded-full hover:bg-accent disabled:opacity-40';
  return (
    <div
      data-note-search-controls
      role="group"
      aria-label="Note search matches"
      className="absolute right-3 top-2 z-20 flex max-w-[calc(100%-1.5rem)] items-center gap-0.5 rounded-full border border-border bg-popover p-1 text-xs text-popover-foreground shadow-md"
    >
      <span className="flex min-w-0 items-center gap-1.5 pl-2 pr-1" aria-live="polite">
        <span className="truncate" title={request.term}>“{request.term}”</span>
        <span className="shrink-0 text-muted-foreground">· {index + 1} of {count}</span>
      </span>
      <button type="button" className={buttonClass} aria-label="Previous match" disabled={count < 2} onClick={() => move(-1)}>
        <ArrowUp className="size-3.5" aria-hidden="true" />
      </button>
      <button type="button" className={buttonClass} aria-label="Next match" disabled={count < 2} onClick={() => move(1)}>
        <ArrowDown className="size-3.5" aria-hidden="true" />
      </button>
      <button type="button" className={buttonClass} aria-label="Dismiss note search" onClick={dismiss}>
        <X className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
