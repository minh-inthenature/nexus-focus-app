import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  AlignLeft,
  ArrowLeft,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  GraduationCap,
  MoreHorizontal,
  Pencil,
  Shapes,
  Star,
  Trash2,
} from 'lucide-react';
import {
  NoteContextMenu,
  type NoteContextMenuState,
} from '@/features/notes/components/NoteContextMenu';
import { getSkillColorMeta } from '@/features/skills/skillVisuals';
import { useSkillStore } from '@/features/skills/useSkillStore';
import { isCanvasNote } from '@/features/notes/utils/canvasNote';
import {
  getCodeLanguageMeta,
  getNoteLanguage,
  isCodeNote,
} from '@/features/notes/utils/codeNote';
import { isTextNote } from '@/features/notes/utils/textNote';
import type { FolderRecord, NoteRecord } from '@/services';
import { cn } from '@/utils/cn';

export interface FolderTreeProps {
  folders: readonly FolderRecord[];
  notes: readonly NoteRecord[];
  activeNoteId: string | null;
  expandedFolderIds: readonly string[];
  isolatedFolderId?: string | null;
  onToggleFolder: (folderId: string) => void;
  onIsolateFolder?: (folderId: string | null) => void;
  onSelectNote: (noteId: string) => void;
  onOpenInSplitView?: (noteId: string) => void;
  onCreateNote: (folderId: string | null) => void;
  onCreateSubfolder: (parentId: string | null, name: string) => Promise<void>;
  onRenameFolder: (folderId: string, name: string) => Promise<void>;
  onRenameNote: (noteId: string, title: string) => Promise<void>;
  onToggleFavorite: (noteId: string) => Promise<void>;
  onMoveNote: (noteId: string, targetFolderId: string | null) => Promise<void>;
  onDuplicateNote?: (noteId: string) => Promise<void>;
  onDeleteNote?: (noteId: string) => Promise<void>;
  onRequestDeleteFolder: (folder: FolderRecord) => void;
}

type EditingTarget =
  | { kind: 'rename-folder'; id: string; value: string }
  | { kind: 'rename-note'; id: string; value: string }
  | { kind: 'new-subfolder'; parentId: string; value: string }
  | null;

function sortByName<T extends { name?: string; title?: string }>(
  items: readonly T[],
): T[] {
  return [...items].sort((a, b) => {
    const aLabel = a.name ?? a.title ?? '';
    const bLabel = b.name ?? b.title ?? '';
    return aLabel.localeCompare(bLabel, undefined, { sensitivity: 'base' });
  });
}

/**
 * Sorts notes within a folder so starred notes are pinned at the top,
 * preserving alphabetical order within starred and unstarred groups.
 */
export function sortTreeNotes(notes: readonly NoteRecord[]): NoteRecord[] {
  return [...notes].sort((a, b) => {
    if (a.isFavorite !== b.isFavorite) {
      return a.isFavorite ? -1 : 1;
    }
    return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
  });
}

/**
 * Recursive Obsidian-inspired folder and note tree supporting nested folders,
 * alphabetical sorting, inline rename, drag-and-drop moves, and UUID identity.
 */
export const FolderTree = memo(function FolderTree({
  folders,
  notes,
  activeNoteId,
  expandedFolderIds,
  isolatedFolderId,
  onToggleFolder,
  onIsolateFolder,
  onSelectNote,
  onOpenInSplitView,
  onCreateNote,
  onCreateSubfolder,
  onRenameFolder,
  onRenameNote,
  onToggleFavorite,
  onMoveNote,
  onDuplicateNote,
  onDeleteNote,
  onRequestDeleteFolder,
}: FolderTreeProps) {
  const [editing, setEditing] = useState<EditingTarget>(null);
  const [contextMenu, setContextMenu] = useState<NoteContextMenuState | null>(
    null,
  );
  const [folderMenu, setFolderMenu] = useState<{
    folder: FolderRecord;
    x: number;
    y: number;
    view: 'actions' | 'link-skill';
  } | null>(null);
  const folderMenuRef = useRef<HTMLDivElement | null>(null);
  const [folderMenuCoords, setFolderMenuCoords] = useState<{
    left: number;
    top: number;
  }>({ left: 0, top: 0 });
  const [dragOverFolderId, setDragOverFolderId] = useState<string | 'root' | null>(
    null,
  );

  const skills = useSkillStore((s) => s.skills);
  const loadSkills = useSkillStore((s) => s.loadSkills);
  const linkFolderToSkill = useSkillStore((s) => s.linkFolderToSkill);

  useEffect(() => {
    void loadSkills();
  }, [loadSkills]);

  useEffect(() => {
    if (!folderMenu) return;
    setFolderMenuCoords({ left: folderMenu.x, top: folderMenu.y });
    const handlePointerDown = (event: PointerEvent) => {
      if (
        folderMenuRef.current &&
        !folderMenuRef.current.contains(event.target as Node)
      ) {
        setFolderMenu(null);
      }
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setFolderMenu(null);
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [folderMenu]);

  useLayoutEffect(() => {
    if (!folderMenu || !folderMenuRef.current) return;
    const rect = folderMenuRef.current.getBoundingClientRect();
    setFolderMenuCoords({
      left: Math.min(
        Math.max(8, folderMenu.x),
        Math.max(8, window.innerWidth - rect.width - 8),
      ),
      top: Math.min(
        Math.max(8, folderMenu.y),
        Math.max(8, window.innerHeight - rect.height - 8),
      ),
    });
  }, [folderMenu]);

  const commitEditing = async () => {
    if (!editing) return;
    const trimmed = editing.value.trim();
    const current = editing;
    setEditing(null);

    if (!trimmed) return;
    if (current.kind === 'rename-folder') {
      await onRenameFolder(current.id, trimmed);
    } else if (current.kind === 'rename-note') {
      await onRenameNote(current.id, trimmed);
    } else if (current.kind === 'new-subfolder') {
      await onCreateSubfolder(current.parentId, trimmed);
    }
  };

  const handleEditKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void commitEditing();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setEditing(null);
    }
  };

  const handleDropOnFolder = async (
    event: DragEvent,
    targetFolderId: string | null,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    setDragOverFolderId(null);
    const draggedNoteId = event.dataTransfer.getData('text/nexus-note-id');
    if (draggedNoteId) {
      await onMoveNote(draggedNoteId, targetFolderId);
    }
  };

  const renderNoteRow = (note: NoteRecord, depth: number) => {
    const isActive = note.id === activeNoteId;
    const isRenaming =
      editing?.kind === 'rename-note' && editing.id === note.id;
    const isCanvas = isCanvasNote(note);
    const isText = isTextNote(note);
    const codeMeta = isCodeNote(note)
      ? getCodeLanguageMeta(getNoteLanguage(note))
      : null;
    const NoteIcon = note.isDaily
      ? Calendar
      : isCanvas
        ? Shapes
        : codeMeta
          ? FileCode2
          : isText
            ? AlignLeft
            : FileText;

    return (
      <div
        key={note.id}
        draggable={!isRenaming}
        onDragStart={(event) => {
          event.dataTransfer.setData('text/nexus-note-id', note.id);
          event.dataTransfer.effectAllowed = 'move';
        }}
        onContextMenu={(e) => {
          if (isRenaming) return;
          e.preventDefault();
          e.stopPropagation();
          setContextMenu({ note, x: e.clientX, y: e.clientY });
        }}
        style={{ paddingLeft: `${depth * 14 + 8}px` }}
        className={cn(
          'group flex items-start justify-between gap-1 rounded-md py-1.5 pr-1.5 text-[12.5px] font-normal transition-colors',
          isActive
            ? 'bg-accent text-accent-foreground [.forest_&]:bg-[#18221E] [.forest_&]:text-[#6E9E88] [.forest_&]:shadow-[inset_2px_0_0_#6E9E88]'
            : 'text-sidebar-foreground/85 hover:bg-accent/60 hover:text-accent-foreground [.forest_&]:text-[#96A39C] [.forest_&]:hover:bg-white/[0.05] [.forest_&]:hover:text-[#E4E8E6]',
        )}
      >
        {isRenaming ? (
          <input
            type="text"
            value={editing.value}
            onChange={(e) =>
              setEditing({ ...editing, value: e.target.value })
            }
            onKeyDown={handleEditKeyDown}
            onBlur={() => void commitEditing()}
            autoFocus
            aria-label="Rename note"
            className="h-6 w-full rounded border border-ring bg-background px-1.5 text-xs text-foreground focus:outline-none"
          />
        ) : (
          <>
            <button
              type="button"
              onClick={(e) => {
                if ((e.altKey || e.ctrlKey || e.metaKey) && onOpenInSplitView) {
                  e.preventDefault();
                  onOpenInSplitView(note.id);
                  return;
                }
                onSelectNote(note.id);
              }}
              className="flex min-w-0 flex-1 items-start gap-1.5 text-left cursor-pointer"
            >
              <NoteIcon
                className={cn(
                  'mt-0.5 h-[13.5px] w-[13.5px] shrink-0',
                  isCanvas || codeMeta
                    ? 'text-primary/85'
                    : 'text-muted-foreground',
                  isActive
                    ? '[.forest_&]:text-[#6E9E88]'
                    : '[.forest_&]:text-[#65726C] [.forest_&]:group-hover:text-[#9AA8A1]',
                )}
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1 whitespace-normal break-words leading-snug">
                {note.title}
              </span>
              {isCanvas ? (
                <span className="mt-0.5 shrink-0 rounded border border-border/80 bg-background/70 px-1 py-0 font-mono text-[9px] leading-tight text-muted-foreground">
                  CANVAS
                </span>
              ) : codeMeta ? (
                <span className="mt-0.5 shrink-0 rounded border border-border/80 bg-background/70 px-1 py-0 font-mono text-[9px] leading-tight text-muted-foreground">
                  {codeMeta.badge}
                </span>
              ) : isText ? (
                <span className="mt-0.5 shrink-0 rounded border border-border/80 bg-background/70 px-1 py-0 font-mono text-[9px] leading-tight text-muted-foreground">
                  TXT
                </span>
              ) : null}
            </button>

            <div className="mt-0.5 flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void onToggleFavorite(note.id);
                }}
                aria-label={
                  note.isFavorite
                    ? `Unstar ${note.title}`
                    : `Star ${note.title}`
                }
                aria-pressed={note.isFavorite}
                title={note.isFavorite ? 'Remove from Starred' : 'Star note'}
                className={cn(
                  'h-5 w-5 shrink-0 items-center justify-center rounded transition-colors cursor-pointer hover:bg-background/60',
                  note.isFavorite
                    ? 'flex text-amber-500'
                    : 'hidden text-muted-foreground group-hover:flex hover:text-amber-500',
                )}
              >
                <Star
                  className={cn('h-3 w-3', note.isFavorite && 'fill-current')}
                  aria-hidden="true"
                />
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const rect = e.currentTarget.getBoundingClientRect();
                  setContextMenu({
                    note,
                    x: rect.left,
                    y: rect.bottom + 4,
                  });
                }}
                aria-label={`More actions for ${note.title}`}
                title="More actions"
                className="hidden h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground group-hover:flex focus:flex hover:bg-background/60 hover:text-foreground cursor-pointer"
              >
                <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </>
        )}
      </div>
    );
  };

  const renderBranch = (parentId: string | null, depth: number) => {
    const childFolders = sortByName(
      folders.filter((f) => f.parentId === parentId),
    );
    const childNotes = sortTreeNotes(
      notes.filter((n) => n.folderId === parentId),
    );

    return (
      <>
        {childFolders.map((folder, index) => {
          const isExpanded = expandedFolderIds.includes(folder.id);
          const isRenaming =
            editing?.kind === 'rename-folder' && editing.id === folder.id;
          const isAddingSubfolder =
            editing?.kind === 'new-subfolder' &&
            editing.parentId === folder.id;
          const isDragTarget = dragOverFolderId === folder.id;

          return (
            <div
              key={folder.id}
              style={
                depth === 0 && index > 0 ? { marginTop: '0.5rem' } : undefined
              }
            >
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverFolderId(folder.id);
                }}
                onDragLeave={() => {
                  if (dragOverFolderId === folder.id) setDragOverFolderId(null);
                }}
                onDrop={(e) => void handleDropOnFolder(e, folder.id)}
                onContextMenu={(e) => {
                  if (isRenaming) return;
                  e.preventDefault();
                  e.stopPropagation();
                  setFolderMenu({
                    folder,
                    x: e.clientX,
                    y: e.clientY,
                    view: 'actions',
                  });
                }}
                style={{ paddingLeft: `${depth * 14 + 4}px` }}
                className={cn(
                  'group flex items-start justify-between gap-1 rounded-md py-1.5 pr-1 transition-colors hover:bg-accent/60',
                  isDragTarget && 'bg-accent ring-1 ring-ring',
                )}
              >
                {isRenaming ? (
                  <input
                    type="text"
                    value={editing.value}
                    onChange={(e) =>
                      setEditing({ ...editing, value: e.target.value })
                    }
                    onKeyDown={handleEditKeyDown}
                    onBlur={() => void commitEditing()}
                    autoFocus
                    aria-label="Rename folder"
                    className="h-6 w-full rounded border border-ring bg-background px-1.5 text-xs text-foreground focus:outline-none"
                  />
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => onToggleFolder(folder.id)}
                      aria-expanded={isExpanded}
                      className="flex min-w-0 flex-1 items-start gap-1.5 text-left cursor-pointer"
                    >
                      {isExpanded ? (
                        <ChevronDown
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground [.forest_&]:text-[#6E7D76]"
                          aria-hidden="true"
                        />
                      ) : (
                        <ChevronRight
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground [.forest_&]:text-[#6E7D76]"
                          aria-hidden="true"
                        />
                      )}
                      {isExpanded ? (
                        <FolderOpen
                          className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground [.forest_&]:text-[#6E9E88]"
                          aria-hidden="true"
                        />
                      ) : (
                        <Folder
                          className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground [.forest_&]:text-[#6E9E88]/85"
                          aria-hidden="true"
                        />
                      )}
                      <span
                        className={cn(
                          'min-w-0 flex-1 whitespace-normal break-words leading-snug',
                          depth === 0
                            ? 'text-[14px] font-semibold tracking-[-0.01em] text-foreground [.forest_&]:text-[#F0F4F2]'
                            : 'text-[13.5px] font-medium text-sidebar-foreground/90 [.forest_&]:text-[#D5DDD9]',
                        )}
                      >
                        {folder.name}
                      </span>
                      {folder.skill_id ? (() => {
                        const linkedSkill = skills.find(
                          (s) => s.id === folder.skill_id,
                        );
                        if (!linkedSkill) return null;
                        const colorMeta = getSkillColorMeta(linkedSkill.color);
                        return (
                          <span
                            title={`Linked to skill: ${linkedSkill.name}`}
                            className={cn(
                              'mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full',
                              colorMeta.dotClass,
                            )}
                          />
                        );
                      })() : null}
                    </button>

                    <div className="mt-0.5 hidden shrink-0 items-center gap-0.5 group-hover:flex">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = e.currentTarget.getBoundingClientRect();
                          setFolderMenu({
                            folder,
                            x: rect.left,
                            y: rect.bottom + 4,
                            view: 'link-skill',
                          });
                        }}
                        title="Link to Skill"
                        aria-label={`Link ${folder.name} to Skill`}
                        className="flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-background/60 hover:text-[#6E9E88] cursor-pointer"
                      >
                        <GraduationCap className="h-3 w-3" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onCreateNote(folder.id)}
                        title="New note in folder"
                        aria-label={`New note in ${folder.name}`}
                        className="flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-background/60 hover:text-foreground cursor-pointer"
                      >
                        <FilePlus2 className="h-3 w-3" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!isExpanded) onToggleFolder(folder.id);
                          setEditing({
                            kind: 'new-subfolder',
                            parentId: folder.id,
                            value: '',
                          });
                        }}
                        title="New subfolder"
                        aria-label={`New subfolder in ${folder.name}`}
                        className="flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-background/60 hover:text-foreground cursor-pointer"
                      >
                        <FolderPlus className="h-3 w-3" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setEditing({
                            kind: 'rename-folder',
                            id: folder.id,
                            value: folder.name,
                          })
                        }
                        title="Rename folder"
                        aria-label={`Rename ${folder.name}`}
                        className="flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-background/60 hover:text-foreground cursor-pointer"
                      >
                        <Pencil className="h-3 w-3" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRequestDeleteFolder(folder)}
                        title="Delete folder"
                        aria-label={`Delete ${folder.name}`}
                        className="flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-background/60 hover:text-destructive cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  </>
                )}
              </div>

              {isExpanded ? (
                <div className="relative">
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 border-l border-border [.forest_&]:border-[#1E2623]"
                    style={{ left: `${depth * 14 + 18}px` }}
                  />
                  {isAddingSubfolder ? (
                    <div
                      style={{ paddingLeft: `${(depth + 1) * 14 + 8}px` }}
                      className="py-1 pr-1"
                    >
                      <input
                        type="text"
                        value={editing.value}
                        placeholder="Subfolder name…"
                        onChange={(e) =>
                          setEditing({ ...editing, value: e.target.value })
                        }
                        onKeyDown={handleEditKeyDown}
                        onBlur={() => void commitEditing()}
                        autoFocus
                        aria-label="New subfolder name"
                        className="h-6 w-full rounded border border-ring bg-background px-1.5 text-xs text-foreground focus:outline-none"
                      />
                    </div>
                  ) : null}
                  {renderBranch(folder.id, depth + 1)}
                </div>
              ) : null}
            </div>
          );
        })}

        {childNotes.map((note) => renderNoteRow(note, depth))}
      </>
    );
  };

  const rootParentId =
    isolatedFolderId && folders.some((f) => f.id === isolatedFolderId)
      ? isolatedFolderId
      : null;
  const hasVisibleRootItems =
    folders.some((f) => f.parentId === rootParentId) ||
    notes.some((n) => n.folderId === rootParentId);

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragOverFolderId('root');
      }}
      onDragLeave={() => {
        if (dragOverFolderId === 'root') setDragOverFolderId(null);
      }}
      onDrop={(e) => void handleDropOnFolder(e, rootParentId)}
      className={cn(
        'min-h-[120px] space-y-0.5 rounded-md',
        dragOverFolderId === 'root' && 'ring-1 ring-border',
      )}
    >
      {!hasVisibleRootItems ? (
        <p className="px-2 py-4 text-xs text-muted-foreground">
          {rootParentId !== null
            ? 'This folder is empty.'
            : 'No notes or folders yet.'}
        </p>
      ) : (
        renderBranch(rootParentId, 0)
      )}

      <NoteContextMenu
        menu={contextMenu}
        folders={folders}
        onClose={() => setContextMenu(null)}
        onOpenInSplitView={
          onOpenInSplitView
            ? (note) => onOpenInSplitView(note.id)
            : undefined
        }
        onRename={(note) =>
          setEditing({
            kind: 'rename-note',
            id: note.id,
            value: note.title,
          })
        }
        onToggleFavorite={(note) => onToggleFavorite(note.id)}
        onMoveToFolder={(note, folderId) => onMoveNote(note.id, folderId)}
        onDuplicate={async (note) => {
          if (onDuplicateNote) {
            await onDuplicateNote(note.id);
          }
        }}
        onDelete={async (note) => {
          if (onDeleteNote) {
            await onDeleteNote(note.id);
          }
        }}
      />

      {folderMenu
        ? createPortal(
            <div
              ref={folderMenuRef}
              role="menu"
              aria-label={`Actions for ${folderMenu.folder.name}`}
              data-testid="folder-context-menu"
              style={{
                left: `${folderMenuCoords.left}px`,
                top: `${folderMenuCoords.top}px`,
              }}
              onContextMenu={(e) => e.preventDefault()}
              className="fixed z-[90] w-56 rounded-lg border border-[#1E2623] bg-[#0D1210] p-1.5 text-[13px] text-[#E4E8E6] shadow-[0_12px_32px_rgba(0,0,0,0.55)] select-none"
            >
              {folderMenu.view === 'actions' ? (
                <div className="space-y-0.5">
                  {onIsolateFolder ? (
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="folder-menu-isolate"
                      onClick={() => {
                        const targetId =
                          isolatedFolderId === folderMenu.folder.id
                            ? null
                            : folderMenu.folder.id;
                        setFolderMenu(null);
                        onIsolateFolder(targetId);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
                    >
                      <FolderSearch
                        className="h-3.5 w-3.5 shrink-0 text-[#6E9E88]"
                        aria-hidden="true"
                      />
                      <span>
                        {isolatedFolderId === folderMenu.folder.id
                          ? 'Exit Isolation'
                          : 'Isolate Folder'}
                      </span>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const fId = folderMenu.folder.id;
                      setFolderMenu(null);
                      onCreateNote(fId);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
                  >
                    <FilePlus2
                      className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]"
                      aria-hidden="true"
                    />
                    <span>New Note inside</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const folder = folderMenu.folder;
                      setFolderMenu(null);
                      if (
                        folder.id !== rootParentId &&
                        !expandedFolderIds.includes(folder.id)
                      ) {
                        onToggleFolder(folder.id);
                      }
                      setEditing({
                        kind: 'new-subfolder',
                        parentId: folder.id,
                        value: '',
                      });
                    }}
                    className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
                  >
                    <FolderPlus
                      className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]"
                      aria-hidden="true"
                    />
                    <span>New Subfolder</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const folder = folderMenu.folder;
                      setFolderMenu(null);
                      setEditing({
                        kind: 'rename-folder',
                        id: folder.id,
                        value: folder.name,
                      });
                    }}
                    className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
                  >
                    <Pencil
                      className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]"
                      aria-hidden="true"
                    />
                    <span>Rename Folder</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() =>
                      setFolderMenu((prev) =>
                        prev ? { ...prev, view: 'link-skill' } : null,
                      )
                    }
                    className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <GraduationCap
                        className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]"
                        aria-hidden="true"
                      />
                      <span>Link to Skill</span>
                    </span>
                    <ChevronRight
                      className="h-3.5 w-3.5 shrink-0 text-[#7E8B85]"
                      aria-hidden="true"
                    />
                  </button>

                  <div className="my-1 h-px bg-[#1E2623]" role="separator" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const folder = folderMenu.folder;
                      setFolderMenu(null);
                      onRequestDeleteFolder(folder);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#D46A6A] transition-colors hover:bg-[#D46A6A]/10 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Delete Folder</span>
                  </button>
                </div>
              ) : (
                <div>
                  <button
                    type="button"
                    onClick={() =>
                      setFolderMenu((prev) =>
                        prev ? { ...prev, view: 'actions' } : null,
                      )
                    }
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs font-medium text-[#8E9B95] transition-colors hover:bg-white/[0.06] hover:text-[#E4E8E6] cursor-pointer"
                  >
                    <ArrowLeft
                      className="h-3.5 w-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="truncate">
                      Link &ldquo;{folderMenu.folder.name}&rdquo; to Skill
                    </span>
                  </button>
                  <div className="my-1 h-px bg-[#1E2623]" role="separator" />
                  <div className="max-h-56 space-y-0.5 overflow-y-auto">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const fId = folderMenu.folder.id;
                        setFolderMenu(null);
                        void linkFolderToSkill(fId, null);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
                    >
                      <span className="truncate text-[#8E9B95]">
                        No Skill (Unlink)
                      </span>
                      {!folderMenu.folder.skill_id ? (
                        <Check className="h-3.5 w-3.5 shrink-0 text-[#6FA38C]" />
                      ) : null}
                    </button>
                    {skills.length === 0 ? (
                      <p className="px-2.5 py-1.5 text-xs text-[#7E8B85]">
                        No skills created yet.
                      </p>
                    ) : (
                      skills.map((skill) => {
                        const colorMeta = getSkillColorMeta(skill.color);
                        const linked = folderMenu.folder.skill_id === skill.id;
                        return (
                          <button
                            key={skill.id}
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              const fId = folderMenu.folder.id;
                              setFolderMenu(null);
                              void linkFolderToSkill(fId, skill.id);
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <span
                                className={cn(
                                  'h-2 w-2 shrink-0 rounded-full',
                                  colorMeta.dotClass,
                                )}
                              />
                              <span className="truncate">{skill.name}</span>
                            </span>
                            {linked ? (
                              <Check className="h-3.5 w-3.5 shrink-0 text-[#6FA38C]" />
                            ) : null}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
});
