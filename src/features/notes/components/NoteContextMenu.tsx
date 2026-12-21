import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Columns2,
  Copy,
  Folder,
  FolderInput,
  Pencil,
  Star,
  Trash2,
} from 'lucide-react';
import { PortalContextMenu } from '@/components/common/PortalContextMenu';
import { buildFolderPathMap, type FolderRecord, type NoteRecord } from '@/services';
import { cn } from '@/utils/cn';

export interface NoteContextMenuState {
  note: NoteRecord;
  x: number;
  y: number;
}

export interface NoteContextMenuProps {
  menu: NoteContextMenuState | null;
  folders: readonly FolderRecord[];
  onClose: () => void;
  onOpenInSplitView?: (note: NoteRecord) => void;
  onRename: (note: NoteRecord) => void;
  onToggleFavorite: (note: NoteRecord) => Promise<unknown> | void;
  onMoveToFolder: (note: NoteRecord, folderId: string | null) => Promise<unknown> | void;
  onDuplicate: (note: NoteRecord) => Promise<unknown> | void;
  onDelete: (note: NoteRecord) => Promise<unknown> | void;
}

export function NoteContextMenu({
  menu,
  folders,
  onClose,
  onOpenInSplitView,
  onRename,
  onToggleFavorite,
  onMoveToFolder,
  onDuplicate,
  onDelete,
}: NoteContextMenuProps) {
  const [view, setView] = useState<'actions' | 'move' | 'confirm-delete'>('actions');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!menu) return;
    setView('actions');
    setBusy(false);
  }, [menu]);

  const sortedFolders = useMemo(() => {
    const pathMap = buildFolderPathMap(folders);
    return [...folders]
      .map((folder) => ({
        folder,
        path: pathMap.get(folder.id) ?? folder.name,
      }))
      .sort((a, b) =>
        a.path.localeCompare(b.path, undefined, { sensitivity: 'base' }),
      );
  }, [folders]);

  if (!menu) return null;

  const { note } = menu;

  const runAction = async (fn: () => Promise<unknown> | void) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <PortalContextMenu
      open={Boolean(menu)}
      x={menu.x}
      y={menu.y}
      onClose={onClose}
      reclampKey={view}
      ariaLabel={`Actions for ${note.title || 'Untitled note'}`}
      testId="note-context-menu"
    >
      {view === 'actions' ? (
        <div className="space-y-0.5">
          {onOpenInSplitView ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onClose();
                onOpenInSplitView(note);
              }}
              className="hidden w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer md:flex"
            >
              <Columns2 className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
              <span>Open in split view</span>
            </button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose();
              onRename(note);
            }}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
          >
            <Pencil className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
            <span>Rename</span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={() => void runAction(() => onToggleFavorite(note))}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer disabled:opacity-50"
          >
            <Star
              className={cn(
                'h-3.5 w-3.5 shrink-0',
                note.isFavorite
                  ? 'fill-[#e5a93c] text-[#e5a93c]'
                  : 'text-[#8E9B95]',
              )}
              aria-hidden="true"
            />
            <span>
              {note.isFavorite ? 'Remove from Favorites' : 'Add to Favorites'}
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => setView('move')}
            className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
          >
            <span className="flex items-center gap-2.5">
              <FolderInput
                className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]"
                aria-hidden="true"
              />
              <span>Move to Folder</span>
            </span>
            <ChevronRight
              className="h-3.5 w-3.5 shrink-0 text-[#7E8B85]"
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={() => void runAction(() => onDuplicate(note))}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer disabled:opacity-50"
          >
            <Copy className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
            <span>Duplicate Note</span>
          </button>

          <div className="my-1 h-px bg-[#1E2623]" role="separator" />

          <button
            type="button"
            role="menuitem"
            onClick={() => setView('confirm-delete')}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#D46A6A] transition-colors hover:bg-[#D46A6A]/10 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Delete Note</span>
          </button>
        </div>
      ) : view === 'move' ? (
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => setView('actions')}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs font-medium text-[#8E9B95] transition-colors hover:bg-white/[0.06] hover:text-[#E4E8E6] cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Move to Folder</span>
          </button>
          <div className="h-px bg-[#1E2623]" role="separator" />
          <div className="max-h-56 space-y-0.5 overflow-y-auto pr-0.5">
            <button
              type="button"
              role="menuitem"
              disabled={busy}
              onClick={() => void runAction(() => onMoveToFolder(note, null))}
              className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer disabled:opacity-50"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Folder className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
                <span className="truncate">Root / Uncategorized</span>
              </span>
              {note.folderId === null ? (
                <Check className="h-3.5 w-3.5 shrink-0 text-[#6FA38C]" aria-hidden="true" />
              ) : null}
            </button>

            {sortedFolders.map(({ folder, path }) => (
              <button
                key={folder.id}
                type="button"
                role="menuitem"
                disabled={busy}
                onClick={() => void runAction(() => onMoveToFolder(note, folder.id))}
                className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer disabled:opacity-50"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Folder className="h-3.5 w-3.5 shrink-0 text-[#6E9E88]" aria-hidden="true" />
                  <span className="truncate">{path}</span>
                </span>
                {note.folderId === folder.id ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-[#6FA38C]" aria-hidden="true" />
                ) : null}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-2 px-1 py-1">
          <p className="text-xs leading-relaxed text-[#E4E8E6]">
            Delete <span className="font-medium">&ldquo;{note.title || 'Untitled note'}&rdquo;</span>?
          </p>
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => setView('actions')}
              className="rounded-md px-2.5 py-1 text-xs text-[#8E9B95] transition-colors hover:bg-white/[0.06] hover:text-[#E4E8E6] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              data-testid="note-context-confirm-delete"
              onClick={() => void runAction(() => onDelete(note))}
              className="rounded-md bg-[#D46A6A]/20 border border-[#D46A6A]/50 px-2.5 py-1 text-xs font-medium text-[#F2A3A3] transition-colors hover:bg-[#D46A6A]/30 cursor-pointer disabled:opacity-50"
            >
              Delete
            </button>
          </div>
        </div>
      )}
    </PortalContextMenu>
  );
}
