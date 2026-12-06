import {
  ArrowUpRight,
  Code2,
  FileText,
  NotebookPen,
  PenTool,
  Plus,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatRelativeTimestamp } from '../utils/dashboardSelectors';
import type { NoteRecord } from '@/services';
import { EditorialSectionHeader } from './EditorialSectionHeader';

export interface RecentNotesGridProps {
  notes: readonly NoteRecord[];
  /** folderId → slash-delimited folder path. */
  folderPaths: ReadonlyMap<string, string>;
  /** Mobile shells open notes in their own editor instead of routing. */
  onOpenNote?: (note: NoteRecord) => void;
  onCreateNote?: () => void;
}

function resolveNoteIcon(note: NoteRecord) {
  if (note.isDaily) return NotebookPen;
  if (note.type === 'code') return Code2;
  if (note.type === 'canvas') return PenTool;
  return FileText;
}

function resolveNoteFolderLabel(
  note: NoteRecord,
  folderPaths: ReadonlyMap<string, string>,
): string | null {
  if (note.isDaily) return 'Daily note';
  if (!note.folderId) return null;
  const path = folderPaths.get(note.folderId);
  if (!path) return null;
  const segments = path.split('/').filter(Boolean);
  return segments[segments.length - 1] ?? null;
}

const CARD_CLASS =
  'group flex h-full min-h-[132px] cursor-pointer flex-col justify-between rounded-2xl border border-border bg-card p-4 text-left transition-colors duration-150 hover:border-muted-foreground/25 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6E9E88]/50';

/**
 * `Pick up where you left off` — the most recently edited notes as a sleek
 * responsive card grid showing icon, 2-line title, folder pill, and relative
 * timestamp. Opens the note directly on click.
 */
export function RecentNotesGrid({
  notes,
  folderPaths,
  onOpenNote,
  onCreateNote,
}: RecentNotesGridProps) {
  return (
    <section aria-label="Recent notes" className="space-y-4">
      <EditorialSectionHeader
        title="Pick up where you left off"
        actionLabel="All notes"
        actionTo="/notes"
      />

      {notes.length === 0 ? (
        <div className="rounded-2xl border border-border bg-card px-5 py-8 text-center">
          <p className="text-sm font-medium text-foreground">
            A blank page, whenever you are ready
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            New and recently edited notes will gather here.
          </p>
          {onCreateNote ? (
            <button
              type="button"
              onClick={onCreateNote}
              className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-border bg-muted px-3 py-1.5 text-[11px] font-medium text-foreground transition-colors duration-150 hover:border-muted-foreground/25 cursor-pointer"
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
              <span>New note</span>
            </button>
          ) : null}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {notes.map((note) => {
            const NoteIcon = resolveNoteIcon(note);
            const folderLabel = resolveNoteFolderLabel(note, folderPaths);
            const timestamp = formatRelativeTimestamp(note.updatedAt);

            const body = (
              <>
                <div className="flex items-start justify-between gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-[#6E9E88]">
                    <NoteIcon className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <ArrowUpRight
                    className="mt-1 h-3.5 w-3.5 shrink-0 text-subtle-foreground opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100"
                    aria-hidden="true"
                  />
                </div>

                <div className="mt-4 min-w-0">
                  <h3 className="line-clamp-2 text-[13.5px] font-medium leading-snug text-foreground">
                    {note.title.trim() || 'Untitled note'}
                  </h3>
                  <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                    {folderLabel ? (
                      <span className="inline-flex max-w-[10rem] items-center truncate rounded-full border border-border bg-muted px-1.5 py-[1px] text-[10px] font-medium leading-4 text-muted-foreground">
                        {folderLabel}
                      </span>
                    ) : null}
                    <span className="text-[10.5px] tabular-nums text-muted-foreground">
                      {timestamp}
                    </span>
                  </div>
                </div>
              </>
            );

            return onOpenNote ? (
              <button
                key={note.id}
                type="button"
                onClick={() => onOpenNote(note)}
                className={CARD_CLASS}
              >
                {body}
              </button>
            ) : (
              <Link key={note.id} to={`/notes/${note.id}`} className={CARD_CLASS}>
                {body}
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}
