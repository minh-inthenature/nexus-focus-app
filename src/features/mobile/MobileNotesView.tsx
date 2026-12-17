import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  AlignLeft,
  FileText,
  Folder,
  FolderCog,
  Plus,
  Search,
  Star,
  X,
} from 'lucide-react';
import {
  NoteContextMenu,
  type NoteContextMenuState,
} from '@/features/notes/components/NoteContextMenu';
import { useNotesStore } from '@/features/notes/stores/useNotesStore';
import { isTextNote } from '@/features/notes/utils/textNote';
import type { NoteRecord } from '@/services';
import { cn } from '@/utils/cn';
import { MobileFolderPickerSheet } from './MobileFolderPickerSheet';
import { MobileFoldersSheet } from './MobileFoldersSheet';

export interface MobileNotesViewProps {
  onOpenNote: (noteId: string, searchQuery?: string) => void;
  variant?: 'masonry' | 'list';
}

function formatUpdatedLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function stripMarkdownPreviewLine(line: string): string {
  return line
    .replace(/^#{1,6}\s+/, '')
    .replace(/^>\s+/, '')
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/, '• ')
    .replace(/^\s*[-*+]\s+/, '• ')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();
}

function getPreviewSnippet(note: NoteRecord): string {
  const firstNonEmpty = note.content
    .split(/\r?\n/)
    .map(stripMarkdownPreviewLine)
    .find(Boolean);
  return firstNonEmpty || 'Empty note';
}

function getCardPreviewLines(note: NoteRecord): string {
  const lines = note.content
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('```'))
    .map(stripMarkdownPreviewLine)
    .filter(Boolean)
    .slice(0, 5);
  return lines.length > 0 ? lines.join('\n') : 'Empty note';
}

/**
 * Mobile Notes browser defaulting to a Google Keep–style 2-column Masonry Grid
 * of floating cards (with a compact list variant for narrow slide-over drawers).
 */
export function MobileNotesView({
  onOpenNote,
  variant = 'masonry',
}: MobileNotesViewProps) {
  const notes = useNotesStore((s) => s.notes);
  const folders = useNotesStore((s) => s.folders);
  const initialized = useNotesStore((s) => s.initialized);
  const initialize = useNotesStore((s) => s.initialize);
  const searchQuery = useNotesStore((s) => s.searchQuery);
  const setSearchQuery = useNotesStore((s) => s.setSearchQuery);
  const selectedFolderFilterId = useNotesStore((s) => s.selectedFolderFilterId);
  const setSelectedFolderFilterId = useNotesStore(
    (s) => s.setSelectedFolderFilterId,
  );
  const toggleFavorite = useNotesStore((s) => s.toggleFavorite);
  const setActiveNoteId = useNotesStore((s) => s.setActiveNoteId);
  const moveNote = useNotesStore((s) => s.moveNote);
  const createNote = useNotesStore((s) => s.createNote);
  const renameNote = useNotesStore((s) => s.renameNote);
  const duplicateNote = useNotesStore((s) => s.duplicateNote);
  const deleteNote = useNotesStore((s) => s.deleteNote);

  const [foldersSheetOpen, setFoldersSheetOpen] = useState(false);
  const [movingNote, setMovingNote] = useState<NoteRecord | null>(null);
  const [creatingInFolder, setCreatingInFolder] = useState(false);
  const [contextMenu, setContextMenu] = useState<NoteContextMenuState | null>(
    null,
  );
  const [renamingNote, setRenamingNote] = useState<{
    id: string;
    value: string;
  } | null>(null);

  const longPressTimerRef = useRef<number | null>(null);
  const touchOriginRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => clearLongPressTimer();
  }, []);

  const commitMobileRename = async () => {
    if (!renamingNote) return;
    const current = renamingNote;
    setRenamingNote(null);
    const trimmed = current.value.trim();
    if (!trimmed) return;
    await renameNote(current.id, trimmed);
  };

  const handleMobileRenameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void commitMobileRename();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setRenamingNote(null);
    }
  };

  useEffect(() => {
    if (!initialized) void initialize();
  }, [initialized, initialize]);

  const folderNameMap = useMemo(
    () => new Map(folders.map((f) => [f.id, f.name])),
    [folders],
  );

  const activeFolder = useMemo(
    () =>
      selectedFolderFilterId
        ? folders.find((f) => f.id === selectedFolderFilterId) ?? null
        : null,
    [folders, selectedFolderFilterId],
  );

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return notes
      .filter((note) => {
        if (
          selectedFolderFilterId !== null &&
          note.folderId !== selectedFolderFilterId
        ) {
          return false;
        }
        if (q) {
          const titleHit = note.title.toLowerCase().includes(q);
          const contentHit = note.content.toLowerCase().includes(q);
          if (!titleHit && !contentHit) return false;
        }
        return true;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [notes, selectedFolderFilterId, searchQuery]);

  const favorites = useMemo(
    () => filteredNotes.filter((n) => n.isFavorite),
    [filteredNotes],
  );
  const recent = useMemo(
    () => filteredNotes.filter((n) => !n.isFavorite),
    [filteredNotes],
  );

  const handleOpen = (noteId: string) => {
    void setActiveNoteId(noteId);
    onOpenNote(noteId, searchQuery);
  };

  const handleCreateInActiveFolder = async () => {
    if (!activeFolder || creatingInFolder) return;
    setCreatingInFolder(true);
    try {
      const created = await createNote({
        title: 'Untitled Note',
        content: '',
        folderId: activeFolder.id,
      });
      onOpenNote(created.id);
    } finally {
      setCreatingInFolder(false);
    }
  };

  const bindLongPressHandlers = (note: NoteRecord, isRenaming: boolean) => ({
    onClick: () => {
      if (isRenaming) return;
      if (suppressNextClickRef.current) {
        suppressNextClickRef.current = false;
        return;
      }
      handleOpen(note.id);
    },
    onContextMenu: (e: React.MouseEvent) => {
      if (isRenaming) return;
      e.preventDefault();
      e.stopPropagation();
      setContextMenu({ note, x: e.clientX, y: e.clientY });
    },
    onTouchStart: (e: React.TouchEvent) => {
      if (isRenaming || e.touches.length !== 1) return;
      const touch = e.touches[0];
      if (!touch) return;
      const x = touch.clientX;
      const y = touch.clientY;
      touchOriginRef.current = { x, y };
      clearLongPressTimer();
      longPressTimerRef.current = window.setTimeout(() => {
        suppressNextClickRef.current = true;
        setContextMenu({ note, x, y });
      }, 480);
    },
    onTouchMove: (e: React.TouchEvent) => {
      if (!touchOriginRef.current || e.touches.length !== 1) {
        clearLongPressTimer();
        return;
      }
      const touch = e.touches[0];
      if (!touch) return;
      const dx = touch.clientX - touchOriginRef.current.x;
      const dy = touch.clientY - touchOriginRef.current.y;
      if (Math.hypot(dx, dy) > 10) {
        clearLongPressTimer();
      }
    },
    onTouchEnd: () => clearLongPressTimer(),
    onTouchCancel: () => clearLongPressTimer(),
    onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
      if (isRenaming) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handleOpen(note.id);
      }
    },
  });

  const renderNoteCard = (note: NoteRecord) => {
    const folderLabel = note.folderId ? folderNameMap.get(note.folderId) : null;
    const isText = isTextNote(note);
    const formatExt = isText ? '.txt' : '.md';
    const isRenaming = renamingNote?.id === note.id;

    return (
      <div
        key={note.id}
        role="button"
        tabIndex={0}
        data-testid={`mobile-note-card-${note.id}`}
        {...bindLongPressHandlers(note, isRenaming)}
        className="flex flex-col rounded-2xl border border-[#1E2623] bg-[#131917] p-3.5 shadow-[0_2px_10px_rgba(0,0,0,0.28)] transition-all active:scale-[0.985] active:bg-[#18221E] cursor-pointer select-none"
      >
        <div className="flex items-start justify-between gap-1.5">
          {isRenaming ? (
            <input
              type="text"
              value={renamingNote.value}
              onChange={(e) =>
                setRenamingNote((prev) =>
                  prev ? { ...prev, value: e.target.value } : null,
                )
              }
              onClick={(e) => e.stopPropagation()}
              onKeyDown={handleMobileRenameKeyDown}
              onBlur={() => void commitMobileRename()}
              autoFocus
              aria-label="Rename note"
              className="h-6 w-full rounded border border-[#6E9E88] bg-[#0A0E0C] px-1.5 text-[13px] font-semibold text-[#E4E8E6] outline-none"
            />
          ) : (
            <p className="min-w-0 flex-1 text-[13.5px] font-semibold leading-snug text-[#E4E8E6] line-clamp-2 break-words">
              {note.title || 'Untitled note'}
            </p>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void toggleFavorite(note.id);
            }}
            aria-label={
              note.isFavorite ? `Unstar ${note.title}` : `Star ${note.title}`
            }
            className="flex h-6 w-6 -mr-1 -mt-0.5 shrink-0 items-center justify-center rounded-md text-[#6E7D76] active:bg-[#1E2623]"
          >
            <Star
              className={cn(
                'h-3.5 w-3.5',
                note.isFavorite && 'fill-[#e5a93c] text-[#e5a93c]',
              )}
            />
          </button>
        </div>

        <p className="mt-1.5 text-xs leading-relaxed text-[#8E9B95] line-clamp-5 whitespace-pre-line break-words">
          {getCardPreviewLines(note)}
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setMovingNote(note);
            }}
            aria-label={`Move "${note.title || 'Untitled note'}" to folder`}
            className="inline-flex max-w-full items-center gap-1 rounded-md border border-[#1E2623] bg-[#18221E]/85 px-1.5 py-0.5 text-[10px] font-medium text-[#8AB8A3] active:border-[#8AB8A3]/50"
          >
            <Folder className="h-2.5 w-2.5 shrink-0" />
            <span className="truncate">{folderLabel ?? 'Uncategorized'}</span>
          </button>

          <span className="shrink-0 rounded-md border border-[#1E2623] bg-[#0D1210]/85 px-1.5 py-0.5 font-mono text-[9.5px] text-[#7E8B85]">
            {formatExt}
          </span>
        </div>
      </div>
    );
  };

  const renderMasonryGrid = (items: NoteRecord[]) => {
    const leftCol: NoteRecord[] = [];
    const rightCol: NoteRecord[] = [];
    items.forEach((item, index) => {
      if (index % 2 === 0) {
        leftCol.push(item);
      } else {
        rightCol.push(item);
      }
    });

    return (
      <div
        data-testid="mobile-notes-masonry-grid"
        className="grid grid-cols-2 items-start gap-2.5"
      >
        <div className="flex min-w-0 flex-col gap-2.5">
          {leftCol.map(renderNoteCard)}
        </div>
        <div className="flex min-w-0 flex-col gap-2.5">
          {rightCol.map(renderNoteCard)}
        </div>
      </div>
    );
  };

  const renderNoteRow = (note: NoteRecord) => {
    const folderLabel = note.folderId ? folderNameMap.get(note.folderId) : null;
    const isText = isTextNote(note);
    const isRenaming = renamingNote?.id === note.id;
    return (
      <div
        key={note.id}
        role="button"
        tabIndex={0}
        {...bindLongPressHandlers(note, isRenaming)}
        className="flex items-start gap-2.5 rounded-xl border border-[#1E2623] bg-[#111614] px-3.5 py-3 active:bg-[#18221E] transition-colors cursor-pointer select-none"
      >
        {isText ? (
          <AlignLeft className="h-4 w-4 mt-0.5 shrink-0 text-[#8AB8A3]" />
        ) : (
          <FileText className="h-4 w-4 mt-0.5 shrink-0 text-[#6E7D76]" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              {isRenaming ? (
                <input
                  type="text"
                  value={renamingNote.value}
                  onChange={(e) =>
                    setRenamingNote((prev) =>
                      prev ? { ...prev, value: e.target.value } : null,
                    )
                  }
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={handleMobileRenameKeyDown}
                  onBlur={() => void commitMobileRename()}
                  autoFocus
                  aria-label="Rename note"
                  className="h-6 w-full rounded border border-[#6E9E88] bg-[#0A0E0C] px-1.5 text-sm font-medium text-[#E4E8E6] outline-none"
                />
              ) : (
                <p className="text-sm font-medium text-[#E4E8E6] truncate">
                  {note.title || 'Untitled note'}
                </p>
              )}
              {isText && (
                <span className="shrink-0 rounded border border-[#1E2623] bg-[#161D1A] px-1 py-0.5 font-mono text-[9px] text-[#7E8B85]">
                  TXT
                </span>
              )}
            </div>
            <span className="text-[11px] text-[#7E8B85] shrink-0">
              {formatUpdatedLabel(note.updatedAt)}
            </span>
          </div>
          <p className="text-xs text-[#7E8B85] truncate mt-0.5">
            {getPreviewSnippet(note)}
          </p>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setMovingNote(note);
            }}
            aria-label={`Move "${note.title || 'Untitled note'}" to folder`}
            className="mt-1.5 inline-flex max-w-full items-center gap-1 rounded border border-[#1E2623] bg-[#18221E] px-1.5 py-0.5 text-[10px] font-medium text-[#8AB8A3] active:border-[#8AB8A3]/50"
          >
            <Folder className="h-2.5 w-2.5 shrink-0" />
            <span className="truncate">{folderLabel ?? 'Uncategorized'}</span>
          </button>
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void toggleFavorite(note.id);
          }}
          aria-label={note.isFavorite ? `Unstar ${note.title}` : `Star ${note.title}`}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#6E7D76] active:bg-[#1E2623]"
        >
          <Star
            className={cn(
              'h-3.5 w-3.5',
              note.isFavorite && 'fill-[#e5a93c] text-[#e5a93c]',
            )}
          />
        </button>
      </div>
    );
  };

  return (
    <div className="px-4 py-4 space-y-4">
      {/* Search Bar */}
      <div className="relative flex items-center">
        <Search className="pointer-events-none absolute left-3 h-4 w-4 text-[#6E7D76]" />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search notes…"
          aria-label="Search notes"
          className="h-10 w-full rounded-xl border border-[#1E2623] bg-[#111614] pl-9 pr-9 text-sm text-[#E4E8E6] placeholder:text-[#6E7D76] outline-none focus:border-[#8AB8A3]/60"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            aria-label="Clear note search"
            className="absolute right-2.5 rounded p-1 text-[#7E8B85]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Horizontal Folder Pill Bar + Dedicated Folder Manager Trigger */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
        <button
          type="button"
          onClick={() => setFoldersSheetOpen(true)}
          aria-label="Manage folders"
          title="Folders"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#1E2623] bg-[#111614] text-[#8AB8A3] active:bg-[#18221E]"
        >
          <FolderCog className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setSelectedFolderFilterId(null)}
          className={cn(
            'shrink-0 rounded-full px-3 py-1.5 text-xs font-medium border transition-colors',
            selectedFolderFilterId === null
              ? 'border-[#8AB8A3]/40 bg-[#18221E] text-[#8AB8A3]'
              : 'border-[#1E2623] bg-[#111614] text-[#7E8B85]',
          )}
        >
          All Folders
        </button>
        {folders.map((folder) => (
          <button
            key={folder.id}
            type="button"
            onClick={() =>
              setSelectedFolderFilterId(
                selectedFolderFilterId === folder.id ? null : folder.id,
              )
            }
            className={cn(
              'shrink-0 rounded-full px-3 py-1.5 text-xs font-medium border transition-colors',
              selectedFolderFilterId === folder.id
                ? 'border-[#8AB8A3]/40 bg-[#18221E] text-[#8AB8A3]'
                : 'border-[#1E2623] bg-[#111614] text-[#7E8B85]',
            )}
          >
            {folder.name}
          </button>
        ))}
      </div>

      {/* Dedicated Filtered Folder Header */}
      {activeFolder && (
        <div
          data-testid="mobile-folder-header"
          className="flex items-center justify-between gap-2 rounded-xl border border-[#1E2623] bg-[#111614] px-3.5 py-2.5"
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <Folder className="h-3.5 w-3.5 shrink-0 text-[#8AB8A3]" />
              <p className="truncate text-sm font-medium text-[#E4E8E6]">
                {activeFolder.name}
              </p>
            </div>
            <p className="text-[11px] text-[#7E8B85] tabular-nums">
              {filteredNotes.length}{' '}
              {filteredNotes.length === 1 ? 'note' : 'notes'}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={creatingInFolder}
              onClick={() => void handleCreateInActiveFolder()}
              className="inline-flex items-center gap-1 rounded-lg bg-[#d97757] px-2.5 py-1.5 text-[11px] font-semibold text-[#0A0E0C] active:opacity-90 disabled:opacity-50"
            >
              <Plus className="h-3 w-3 stroke-[2.25]" />
              <span>Note in folder</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedFolderFilterId(null)}
              aria-label="Exit folder view"
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#1E2623] text-[#7E8B85]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Favorites Section */}
      {favorites.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#7E8B85] flex items-center gap-1.5">
            <Star className="h-3 w-3 fill-[#e5a93c] text-[#e5a93c]" />
            Favorites
          </h2>
          {variant === 'masonry' ? (
            renderMasonryGrid(favorites)
          ) : (
            <div className="space-y-2">{favorites.map(renderNoteRow)}</div>
          )}
        </section>
      )}

      {/* Recent Section */}
      <section className="space-y-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#7E8B85]">
          {favorites.length > 0 ? 'Recent' : 'Notes'} ({recent.length})
        </h2>
        {filteredNotes.length === 0 ? (
          <div className="rounded-xl border border-[#1E2623] bg-[#111614] px-3.5 py-6 text-center text-xs text-[#7E8B85]">
            {activeFolder
              ? `No notes in "${activeFolder.name}" yet.`
              : 'No matching notes. Tap + below to write a quick note.'}
          </div>
        ) : variant === 'masonry' ? (
          renderMasonryGrid(recent)
        ) : (
          <div className="space-y-2">{recent.map(renderNoteRow)}</div>
        )}
      </section>

      <MobileFoldersSheet
        open={foldersSheetOpen}
        selectedFolderId={selectedFolderFilterId}
        onSelectFolder={(folderId) => setSelectedFolderFilterId(folderId)}
        onClose={() => setFoldersSheetOpen(false)}
      />

      <MobileFolderPickerSheet
        open={movingNote !== null}
        title={
          movingNote
            ? `Move "${movingNote.title || 'Untitled note'}"`
            : 'Move note'
        }
        selectedFolderId={movingNote?.folderId ?? null}
        onSelect={async (targetFolderId) => {
          if (!movingNote) return;
          await moveNote(movingNote.id, targetFolderId);
        }}
        onClose={() => setMovingNote(null)}
      />

      <NoteContextMenu
        menu={contextMenu}
        folders={folders}
        onClose={() => setContextMenu(null)}
        onRename={(note) =>
          setRenamingNote({ id: note.id, value: note.title })
        }
        onToggleFavorite={(note) => toggleFavorite(note.id)}
        onMoveToFolder={(note, folderId) => moveNote(note.id, folderId)}
        onDuplicate={async (note) => {
          const created = await duplicateNote(note.id);
          onOpenNote(created.id);
        }}
        onDelete={(note) => deleteNote(note.id)}
      />
    </div>
  );
}
