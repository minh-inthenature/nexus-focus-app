import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Check, Folder, FolderPlus, Pin, X } from 'lucide-react';
import {
  QUICK_NOTE_UNCATEGORIZED_SENTINEL,
  useNotesStore,
} from '@/features/notes/stores/useNotesStore';
import { buildFolderPathMap } from '@/services';
import { cn } from '@/utils/cn';

export interface MobileFolderPickerSheetProps {
  open: boolean;
  title?: string;
  selectedFolderId: string | null;
  uncategorizedLabel?: string;
  pinnedDefaultFolderId?: string | null;
  onTogglePinDefault?: (folderKey: string) => void;
  onSelect: (folderId: string | null) => Promise<void> | void;
  onClose: () => void;
}

/**
 * Reusable minimalist folder selector sheet allowing quick folder assignment
 * and on-the-spot `+ New Folder` creation without leaving the active editor or list.
 */
export function MobileFolderPickerSheet({
  open,
  title = 'Choose Folder',
  selectedFolderId,
  uncategorizedLabel = 'Uncategorized',
  pinnedDefaultFolderId,
  onTogglePinDefault,
  onSelect,
  onClose,
}: MobileFolderPickerSheetProps) {
  const folders = useNotesStore((s) => s.folders);
  const notes = useNotesStore((s) => s.notes);
  const createFolder = useNotesStore((s) => s.createFolder);

  const [creatingNew, setCreatingNew] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCreatingNew(false);
    setNewFolderName('');
    setSubmitting(false);
  }, [open]);

  const folderPathMap = useMemo(() => buildFolderPathMap(folders), [folders]);

  const sortedFolders = useMemo(() => {
    return [...folders].sort((a, b) =>
      (folderPathMap.get(a.id) ?? a.name).localeCompare(
        folderPathMap.get(b.id) ?? b.name,
        undefined,
        { sensitivity: 'base' },
      ),
    );
  }, [folders, folderPathMap]);

  const countsByFolder = useMemo(() => {
    const counts = new Map<string | null, number>();
    for (const note of notes) {
      counts.set(note.folderId, (counts.get(note.folderId) ?? 0) + 1);
    }
    return counts;
  }, [notes]);

  if (!open) return null;

  const handleSelectFolder = async (folderId: string | null) => {
    setSubmitting(true);
    try {
      await onSelect(folderId);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateAndSelect = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    setSubmitting(true);
    try {
      const created = await createFolder(trimmed, null);
      await onSelect(created.id);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex flex-col justify-end bg-[#050706]/75 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="flex max-h-[78dvh] w-full flex-col rounded-t-2xl border-t border-[#1E2623] bg-[#0F1412] text-[#E4E8E6] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 border-b border-[#1E2623] px-4 pt-2.5 pb-3">
          <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-[#2A332F]" />
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#E4E8E6]">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close folder picker"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#7E8B85] active:bg-[#18221E]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-4 py-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          {/* + New Folder Inline Creator */}
          {creatingNew ? (
            <form
              onSubmit={(e) => void handleCreateAndSelect(e)}
              className="mb-2 flex items-center gap-2 rounded-xl border border-[#8AB8A3]/45 bg-[#111614] p-2"
            >
              <input
                type="text"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="New folder name…"
                aria-label="New folder name"
                autoFocus
                className="min-w-0 flex-1 bg-transparent px-2 text-sm text-[#E4E8E6] placeholder:text-[#6E7D76] outline-none"
              />
              <button
                type="submit"
                disabled={submitting || !newFolderName.trim()}
                className="shrink-0 rounded-lg bg-[#d97757] px-3 py-1.5 text-xs font-semibold text-[#0A0E0C] disabled:opacity-40"
              >
                Create
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setCreatingNew(true)}
              className="mb-2 flex w-full items-center gap-2.5 rounded-xl border border-dashed border-[#2A332F] bg-[#111614] px-3.5 py-2.5 text-left text-xs font-medium text-[#8AB8A3] active:bg-[#18221E]"
            >
              <FolderPlus className="h-4 w-4 shrink-0" />
              <span>+ New Folder</span>
            </button>
          )}

          {/* Uncategorized / Root */}
          {(() => {
            const isPinnedDefault =
              pinnedDefaultFolderId === QUICK_NOTE_UNCATEGORIZED_SENTINEL;
            return (
              <div
                className={cn(
                  'flex w-full items-center gap-1.5 rounded-xl border px-2 py-1.5 transition-colors',
                  selectedFolderId === null
                    ? 'border-[#8AB8A3]/45 bg-[#18221E] text-[#8AB8A3]'
                    : 'border-[#1E2623] bg-[#111614] text-[#E4E8E6]',
                )}
              >
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleSelectFolder(null)}
                  className="flex min-w-0 flex-1 items-center justify-between gap-2 px-1.5 py-1 text-left"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Folder className="h-4 w-4 shrink-0 text-[#7E8B85]" />
                    <span className="truncate text-xs font-medium">
                      {uncategorizedLabel}
                    </span>
                    {isPinnedDefault ? (
                      <span className="shrink-0 rounded-full border border-[#6E9E88]/40 bg-[#13201B] px-1.5 py-0.5 text-[10px] font-medium text-[#8AB8A3]">
                        Default
                      </span>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-[11px] text-[#7E8B85] tabular-nums">
                      {countsByFolder.get(null) ?? 0}
                    </span>
                    {selectedFolderId === null && (
                      <Check className="h-3.5 w-3.5 text-[#8AB8A3]" />
                    )}
                  </div>
                </button>
                {onTogglePinDefault ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onTogglePinDefault(QUICK_NOTE_UNCATEGORIZED_SENTINEL);
                    }}
                    aria-label={
                      isPinnedDefault
                        ? `Unpin ${uncategorizedLabel} as default folder`
                        : `Pin ${uncategorizedLabel} as default folder`
                    }
                    aria-pressed={isPinnedDefault}
                    className={cn(
                      'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors',
                      isPinnedDefault
                        ? 'bg-[#6E9E88]/20 text-[#8AB8A3]'
                        : 'text-[#6E7D76] active:bg-[#18221E]',
                    )}
                  >
                    <Pin
                      className={cn(
                        'h-3.5 w-3.5',
                        isPinnedDefault && 'fill-[#8AB8A3]/30',
                      )}
                    />
                  </button>
                ) : null}
              </div>
            );
          })()}

          {/* Existing Folders */}
          {sortedFolders.map((folder) => {
            const active = selectedFolderId === folder.id;
            const isPinnedDefault = pinnedDefaultFolderId === folder.id;
            const pathLabel = folderPathMap.get(folder.id) ?? folder.name;
            return (
              <div
                key={folder.id}
                className={cn(
                  'flex w-full items-center gap-1.5 rounded-xl border px-2 py-1.5 transition-colors',
                  active
                    ? 'border-[#8AB8A3]/45 bg-[#18221E] text-[#8AB8A3]'
                    : 'border-[#1E2623] bg-[#111614] text-[#E4E8E6]',
                )}
              >
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleSelectFolder(folder.id)}
                  className="flex min-w-0 flex-1 items-center justify-between gap-2 px-1.5 py-1 text-left"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Folder
                      className={cn(
                        'h-4 w-4 shrink-0',
                        active ? 'text-[#8AB8A3]' : 'text-[#7E8B85]',
                      )}
                    />
                    <span className="truncate text-xs font-medium">{pathLabel}</span>
                    {isPinnedDefault ? (
                      <span className="shrink-0 rounded-full border border-[#6E9E88]/40 bg-[#13201B] px-1.5 py-0.5 text-[10px] font-medium text-[#8AB8A3]">
                        Default
                      </span>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-[11px] text-[#7E8B85] tabular-nums">
                      {countsByFolder.get(folder.id) ?? 0}
                    </span>
                    {active && <Check className="h-3.5 w-3.5 text-[#8AB8A3]" />}
                  </div>
                </button>
                {onTogglePinDefault ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onTogglePinDefault(folder.id);
                    }}
                    aria-label={
                      isPinnedDefault
                        ? `Unpin ${pathLabel} as default folder`
                        : `Pin ${pathLabel} as default folder`
                    }
                    aria-pressed={isPinnedDefault}
                    className={cn(
                      'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors',
                      isPinnedDefault
                        ? 'bg-[#6E9E88]/20 text-[#8AB8A3]'
                        : 'text-[#6E7D76] active:bg-[#18221E]',
                    )}
                  >
                    <Pin
                      className={cn(
                        'h-3.5 w-3.5',
                        isPinnedDefault && 'fill-[#8AB8A3]/30',
                      )}
                    />
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
