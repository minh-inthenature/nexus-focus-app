import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Check,
  Folder,
  FolderPlus,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { useNotesStore } from '@/features/notes/stores/useNotesStore';
import { buildFolderPathMap } from '@/services';
import { cn } from '@/utils/cn';

export interface MobileFoldersSheetProps {
  open: boolean;
  selectedFolderId: string | null;
  onSelectFolder: (folderId: string | null) => void;
  onClose: () => void;
}

/**
 * Dedicated Folders browser and management sheet listing all folders with note
 * counts plus inline Create, Rename, and Delete (moving notes to Uncategorized).
 */
export function MobileFoldersSheet({
  open,
  selectedFolderId,
  onSelectFolder,
  onClose,
}: MobileFoldersSheetProps) {
  const folders = useNotesStore((s) => s.folders);
  const notes = useNotesStore((s) => s.notes);
  const createFolder = useNotesStore((s) => s.createFolder);
  const renameFolder = useNotesStore((s) => s.renameFolder);
  const deleteFolder = useNotesStore((s) => s.deleteFolder);

  const [newFolderName, setNewFolderName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setNewFolderName('');
    setRenamingId(null);
    setRenameDraft('');
    setConfirmDeleteId(null);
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

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    setSubmitting(true);
    try {
      await createFolder(trimmed, null);
      setNewFolderName('');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCommitRename = async (folderId: string) => {
    const trimmed = renameDraft.trim();
    if (!trimmed) return;
    setSubmitting(true);
    try {
      await renameFolder(folderId, trimmed);
      setRenamingId(null);
      setRenameDraft('');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async (folderId: string) => {
    setSubmitting(true);
    try {
      await deleteFolder(folderId, 'move-to-root');
      if (selectedFolderId === folderId) {
        onSelectFolder(null);
      }
      setConfirmDeleteId(null);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end bg-[#050706]/75 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Folders"
      onClick={onClose}
    >
      <div
        className="flex max-h-[82dvh] w-full flex-col rounded-t-2xl border-t border-[#1E2623] bg-[#0F1412] text-[#E4E8E6] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 border-b border-[#1E2623] px-4 pt-2.5 pb-3">
          <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-[#2A332F]" />
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#E4E8E6]">Folders</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close folders sheet"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#7E8B85] active:bg-[#18221E]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 py-3.5 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          {/* Create Folder Form */}
          <form
            onSubmit={(e) => void handleCreate(e)}
            className="flex items-center gap-2 rounded-xl border border-[#1E2623] bg-[#111614] p-1.5"
          >
            <FolderPlus className="ml-2 h-4 w-4 shrink-0 text-[#8AB8A3]" />
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Create a new folder…"
              aria-label="New folder name"
              className="min-w-0 flex-1 bg-transparent px-1.5 text-sm text-[#E4E8E6] placeholder:text-[#6E7D76] outline-none"
            />
            <button
              type="submit"
              disabled={submitting || !newFolderName.trim()}
              className="shrink-0 rounded-lg bg-[#d97757] px-3 py-1.5 text-xs font-semibold text-[#0A0E0C] disabled:opacity-40"
            >
              Add
            </button>
          </form>

          {/* All Folders Entry */}
          <button
            type="button"
            onClick={() => {
              onSelectFolder(null);
              onClose();
            }}
            className={cn(
              'flex w-full items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left transition-colors',
              selectedFolderId === null
                ? 'border-[#8AB8A3]/45 bg-[#18221E] text-[#8AB8A3]'
                : 'border-[#1E2623] bg-[#111614] text-[#E4E8E6] active:bg-[#18221E]',
            )}
          >
            <span className="text-xs font-medium">All Folders</span>
            <span className="text-[11px] text-[#7E8B85] tabular-nums">
              {notes.length} {notes.length === 1 ? 'note' : 'notes'}
            </span>
          </button>

          {/* Folder List */}
          {sortedFolders.length === 0 ? (
            <div className="rounded-xl border border-[#1E2623] bg-[#111614] px-3.5 py-5 text-center text-xs text-[#7E8B85]">
              No folders yet. Create one above to organize your notes.
            </div>
          ) : (
            <div className="space-y-1.5">
              {sortedFolders.map((folder) => {
                const isSelected = selectedFolderId === folder.id;
                const isRenaming = renamingId === folder.id;
                const isDeleting = confirmDeleteId === folder.id;
                const count = countsByFolder.get(folder.id) ?? 0;
                const pathLabel = folderPathMap.get(folder.id) ?? folder.name;

                return (
                  <div
                    key={folder.id}
                    className={cn(
                      'rounded-xl border px-3 py-2 transition-colors',
                      isSelected
                        ? 'border-[#8AB8A3]/45 bg-[#18221E]'
                        : 'border-[#1E2623] bg-[#111614]',
                    )}
                  >
                    {isRenaming ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleCommitRename(folder.id);
                        }}
                        className="flex items-center gap-2"
                      >
                        <input
                          type="text"
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          aria-label={`Rename ${folder.name}`}
                          autoFocus
                          className="min-w-0 flex-1 rounded-lg border border-[#2A332F] bg-[#0A0E0C] px-2.5 py-1.5 text-xs text-[#E4E8E6] outline-none focus:border-[#8AB8A3]/60"
                        />
                        <button
                          type="submit"
                          disabled={submitting || !renameDraft.trim()}
                          aria-label="Save folder name"
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#8AB8A3] text-[#0A0E0C] disabled:opacity-40"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingId(null);
                            setRenameDraft('');
                          }}
                          aria-label="Cancel rename"
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#1E2623] text-[#7E8B85]"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </form>
                    ) : isDeleting ? (
                      <div className="flex items-center justify-between gap-2 py-0.5">
                        <span className="text-[11px] text-[#f0a287]">
                          Delete folder? Notes move to Uncategorized.
                        </span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-lg border border-[#1E2623] px-2.5 py-1 text-[11px] text-[#9BA8A2]"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => void handleConfirmDelete(folder.id)}
                            className="rounded-lg bg-[#d97757] px-2.5 py-1 text-[11px] font-semibold text-[#0A0E0C]"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectFolder(folder.id);
                            onClose();
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2.5 py-1 text-left"
                        >
                          <Folder
                            className={cn(
                              'h-4 w-4 shrink-0',
                              isSelected ? 'text-[#8AB8A3]' : 'text-[#7E8B85]',
                            )}
                          />
                          <div className="min-w-0 flex-1">
                            <p
                              className={cn(
                                'truncate text-xs font-medium',
                                isSelected ? 'text-[#8AB8A3]' : 'text-[#E4E8E6]',
                              )}
                            >
                              {pathLabel}
                            </p>
                            <p className="text-[10px] text-[#7E8B85] tabular-nums">
                              {count} {count === 1 ? 'note' : 'notes'}
                            </p>
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              setRenamingId(folder.id);
                              setRenameDraft(folder.name);
                            }}
                            aria-label={`Rename folder ${folder.name}`}
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#7E8B85] active:bg-[#18221E] hover:text-[#E4E8E6]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingId(null);
                              setConfirmDeleteId(folder.id);
                            }}
                            aria-label={`Delete folder ${folder.name}`}
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#7E8B85] active:bg-[#18221E] hover:text-[#f0a287]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
