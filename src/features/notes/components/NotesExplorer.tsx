import { useShallow } from 'zustand/react/shallow';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { getPlatform } from '@/platform';
import {
  AlignLeft,
  Archive,
  ArrowLeft,
  CalendarPlus,
  ChevronRight,
  Clock,
  FileCode2,
  FileText,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  Hash,
  MoreHorizontal,
  Search,
  Shapes,
  Star,
  Upload,
  X,
} from 'lucide-react';
import {
  NoteContextMenu,
  type NoteContextMenuState,
} from '@/features/notes/components/NoteContextMenu';
import { useNotesStore } from '@/features/notes/stores/useNotesStore';
import { isCanvasNote } from '@/features/notes/utils/canvasNote';
import {
  getCodeLanguageMeta,
  getNoteLanguage,
  isCodeNote,
} from '@/features/notes/utils/codeNote';
import { isTextNote } from '@/features/notes/utils/textNote';
import { searchNotes } from '@/features/notes/utils/search';
import { withNoteSearch } from '@/features/notes/utils/noteSearchJump';
import {
  buildFolderPathMap,
  exportVaultAsZip,
  type CreateNoteInput,
  type FolderRecord,
} from '@/services';
import { cn } from '@/utils/cn';
import { DeleteFolderDialog } from './DeleteFolderDialog';
import { FolderTree } from './FolderTree';
import { NewNoteMenu } from './NewNoteMenu';

type ExplorerTab = 'files' | 'tags' | 'recent' | 'favorites';

export interface NotesExplorerProps {
  onBeforeSelectNote: () => Promise<void>;
  onCloseMobile?: () => void;
  className?: string;
}

function HighlightMatch({ text, query }: { text: string; query: string }) {
  const trimmed = query.trim();
  if (!trimmed) return <>{text}</>;
  const idx = text.toLowerCase().indexOf(trimmed.toLowerCase());
  if (idx === -1) return <>{text}</>;

  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + trimmed.length);
  const after = text.slice(idx + trimmed.length);

  return (
    <>
      {before}
      <mark className="rounded-xs bg-accent px-0.5 text-foreground underline decoration-ring">
        {match}
      </mark>
      {after}
    </>
  );
}

/**
 * Integrated collapsible explorer pane for the Notes workspace: file tree,
 * offline full-text search, tag explorer, recent notes, favorites, daily notes,
 * and Markdown import/export.
 */
export function NotesExplorer({
  onBeforeSelectNote,
  onCloseMobile,
  className,
}: NotesExplorerProps) {
  const navigate = useNavigate();
  const {
    notes,
    folders,
    tags,
    noteTagsMap,
    activeNoteId,
    expandedFolderIds,
    isolatedFolderId,
    currentFolderId,
    searchQuery,
    selectedTag,
    selectedFolderFilterId,
    openNoteInActivePane,
    openInSplitView,
    toggleFolderExpanded,
    setIsolatedFolderId,
    setCurrentFolderId,
    getCurrentTargetFolderId,
    setSearchQuery,
    setSelectedTag,
    setSelectedFolderFilterId,
    createNote,
    createFolder,
    renameFolder,
    renameNote,
    moveNote,
    toggleFavorite,
    duplicateNote,
    deleteNote,
    deleteFolder,
    openDailyNote,
    importFiles,
  } = useNotesStore(useShallow((state) => ({
    notes: state.notes,
    folders: state.folders,
    tags: state.tags,
    noteTagsMap: state.noteTagsMap,
    activeNoteId: state.activeNoteId,
    expandedFolderIds: state.expandedFolderIds,
    isolatedFolderId: state.isolatedFolderId,
    currentFolderId: state.currentFolderId,
    searchQuery: state.searchQuery,
    selectedTag: state.selectedTag,
    selectedFolderFilterId: state.selectedFolderFilterId,
    openNoteInActivePane: state.openNoteInActivePane,
    openInSplitView: state.openInSplitView,
    toggleFolderExpanded: state.toggleFolderExpanded,
    setIsolatedFolderId: state.setIsolatedFolderId,
    setCurrentFolderId: state.setCurrentFolderId,
    getCurrentTargetFolderId: state.getCurrentTargetFolderId,
    setSearchQuery: state.setSearchQuery,
    setSelectedTag: state.setSelectedTag,
    setSelectedFolderFilterId: state.setSelectedFolderFilterId,
    createNote: state.createNote,
    createFolder: state.createFolder,
    renameFolder: state.renameFolder,
    renameNote: state.renameNote,
    moveNote: state.moveNote,
    toggleFavorite: state.toggleFavorite,
    duplicateNote: state.duplicateNote,
    deleteNote: state.deleteNote,
    deleteFolder: state.deleteFolder,
    openDailyNote: state.openDailyNote,
    importFiles: state.importFiles,
  })));

  const [activeTab, setActiveTab] = useState<ExplorerTab>('files');
  const [creatingRootFolder, setCreatingRootFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [folderToDelete, setFolderToDelete] = useState<FolderRecord | null>(
    null,
  );
  const [contextMenu, setContextMenu] = useState<NoteContextMenuState | null>(
    null,
  );
  const [renamingNote, setRenamingNote] = useState<{
    id: string;
    value: string;
  } | null>(null);
  const [importStatus, setImportStatus] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const importStatusTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (importStatusTimerRef.current !== null) {
        window.clearTimeout(importStatusTimerRef.current);
      }
    };
  }, []);

  const setIsolatedFolder = useCallback(
    (folderId: string | null) => {
      setIsolatedFolderId(folderId);
      if (folderId) {
        setSearchQuery('');
        setSelectedTag(null);
        setSelectedFolderFilterId(null);
        setActiveTab('files');
      }
    },
    [
      setIsolatedFolderId,
      setSearchQuery,
      setSelectedTag,
      setSelectedFolderFilterId,
    ],
  );

  useEffect(() => {
    if (isolatedFolderId) {
      setActiveTab('files');
    }
  }, [isolatedFolderId]);

  const folderPathMap = useMemo(() => buildFolderPathMap(folders), [folders]);

  const isolatedFolder = useMemo(
    () =>
      isolatedFolderId
        ? folders.find((f) => f.id === isolatedFolderId) ?? null
        : null,
    [folders, isolatedFolderId],
  );

  const isolatedBreadcrumbs = useMemo(() => {
    if (!isolatedFolder) return [];
    const byId = new Map(folders.map((f) => [f.id, f]));
    const chain: FolderRecord[] = [];
    const seen = new Set<string>();
    let cursor: FolderRecord | undefined = isolatedFolder;
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      chain.push(cursor);
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    }
    return chain.reverse();
  }, [folders, isolatedFolder]);

  const isFiltering =
    searchQuery.trim().length > 0 ||
    selectedTag !== null ||
    selectedFolderFilterId !== null;

  const searchResults = useMemo(() => {
    if (!isFiltering) return [];
    return searchNotes({
      notes,
      folders,
      noteTagsMap,
      query: searchQuery,
      tagFilter: selectedTag,
      folderFilterId: selectedFolderFilterId ?? isolatedFolder?.id ?? null,
    });
  }, [
    isFiltering,
    notes,
    folders,
    noteTagsMap,
    searchQuery,
    selectedTag,
    selectedFolderFilterId,
    isolatedFolder,
  ]);

  const recentNotes = useMemo(
    () =>
      [...notes]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 25),
    [notes],
  );

  const favoriteNotes = useMemo(
    () =>
      notes
        .filter((n) => n.isFavorite)
        .sort((a, b) =>
          a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }),
        ),
    [notes],
  );

  const handleSelectNote = useCallback(
    async (noteId: string, query = '') => {
      await onBeforeSelectNote();
      if (query.trim()) {
        useNotesStore.getState().setActivePane('left');
        navigate(withNoteSearch(`/notes/${encodeURIComponent(noteId)}`, query));
      } else {
        await openNoteInActivePane(noteId);
      }
      onCloseMobile?.();
    },
    [navigate, onBeforeSelectNote, openNoteInActivePane, onCloseMobile],
  );

  const handleOpenNoteInSplitView = useCallback(
    async (noteId: string) => {
      await onBeforeSelectNote();
      openInSplitView(noteId);
      onCloseMobile?.();
    },
    [onBeforeSelectNote, openInSplitView, onCloseMobile],
  );

  const handleTreeSelectNote = useCallback(
    (noteId: string) => {
      void handleSelectNote(noteId);
    },
    [handleSelectNote],
  );

  const handleCreateNote = useCallback(
    async (inputOrFolderId: CreateNoteInput | string | null = null) => {
      await onBeforeSelectNote();
      if (typeof inputOrFolderId === 'string') {
        await createNote({ folderId: inputOrFolderId });
        onCloseMobile?.();
        return;
      }
      if (inputOrFolderId === null) {
        await createNote({ folderId: getCurrentTargetFolderId() });
        onCloseMobile?.();
        return;
      }
      await createNote({
        ...inputOrFolderId,
        folderId:
          inputOrFolderId.folderId !== undefined
            ? inputOrFolderId.folderId
            : getCurrentTargetFolderId(),
      });
      onCloseMobile?.();
    },
    [onBeforeSelectNote, createNote, getCurrentTargetFolderId, onCloseMobile],
  );

  const handleTreeCreateNote = useCallback(
    (folderId: string | null) => {
      void handleCreateNote(folderId);
    },
    [handleCreateNote],
  );

  const handleTreeCreateSubfolder = useCallback(
    async (parentId: string | null, name: string) => {
      await createFolder(name, parentId);
    },
    [createFolder],
  );

  const handleTreeRenameFolder = useCallback(
    async (folderId: string, name: string) => {
      await renameFolder(folderId, name);
    },
    [renameFolder],
  );

  const handleTreeRenameNote = useCallback(
    async (noteId: string, title: string) => {
      await renameNote(noteId, title);
    },
    [renameNote],
  );

  const handleTreeToggleFavorite = useCallback(
    async (noteId: string) => {
      await toggleFavorite(noteId);
    },
    [toggleFavorite],
  );

  const handleTreeDuplicateNote = useCallback(
    async (noteId: string) => {
      await onBeforeSelectNote();
      await duplicateNote(noteId);
      onCloseMobile?.();
    },
    [onBeforeSelectNote, duplicateNote, onCloseMobile],
  );

  const handleTreeDeleteNote = useCallback(
    async (noteId: string) => {
      await deleteNote(noteId);
    },
    [deleteNote],
  );

  const commitExplorerRename = async () => {
    if (!renamingNote) return;
    const current = renamingNote;
    setRenamingNote(null);
    const trimmed = current.value.trim();
    if (!trimmed) return;
    await renameNote(current.id, trimmed);
  };

  const handleExplorerRenameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void commitExplorerRename();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setRenamingNote(null);
    }
  };

  const handleTreeMoveNote = useCallback(
    async (noteId: string, folderId: string | null) => {
      await moveNote(noteId, folderId);
    },
    [moveNote],
  );

  const handleOpenToday = async () => {
    await onBeforeSelectNote();
    await openDailyNote();
    onCloseMobile?.();
  };

  const commitRootFolder = async () => {
    const trimmed = newFolderName.trim();
    setCreatingRootFolder(false);
    setNewFolderName('');
    if (trimmed) {
      await createFolder(trimmed, isolatedFolder?.id ?? currentFolderId ?? null);
      setActiveTab('files');
    }
  };

  const handleRootFolderKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void commitRootFolder();
    } else if (event.key === 'Escape') {
      setCreatingRootFolder(false);
      setNewFolderName('');
    }
  };

  const runImportFiles = async (files: FileList | readonly File[]) => {
    if (files.length === 0) return;

    await onBeforeSelectNote();
    const result = await importFiles(files);
    setImportStatus(
      `Imported ${result.importedNotes.length} note(s)${
        result.importedAttachmentCount > 0
          ? ` and ${result.importedAttachmentCount} attachment(s)`
          : ''
      }.`,
    );
    if (importStatusTimerRef.current !== null) {
      window.clearTimeout(importStatusTimerRef.current);
    }
    importStatusTimerRef.current = window.setTimeout(() => {
      importStatusTimerRef.current = null;
      setImportStatus(null);
    }, 4000);
  };

  const handleImportChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;
    await runImportFiles(files);
    event.target.value = '';
  };

  const handlePickImportFiles = async () => {
    const platform = getPlatform();
    if (platform.runtime.isDesktop) {
      const files = await platform.filesystem.pickFiles({
        multiple: true,
        filterName: 'Notes & Attachments',
        extensions: [
          'md',
          'markdown',
          'txt',
          'canvas',
          'draw',
          'excalidraw',
          'cpp',
          'cc',
          'c',
          'h',
          'hpp',
          'py',
          'ts',
          'tsx',
          'js',
          'jsx',
          'png',
          'jpg',
          'jpeg',
          'webp',
          'gif',
          'svg',
          'pdf',
          'csv',
        ],
      });
      await runImportFiles(files);
      return;
    }
    fileInputRef.current?.click();
  };

  const handlePickImportFolder = async () => {
    const platform = getPlatform();
    if (platform.runtime.isDesktop) {
      const files = await platform.filesystem.pickDirectoryFiles();
      if (files && files.length > 0) {
        await runImportFiles(files);
      }
      return;
    }
    folderInputRef.current?.click();
  };

  return (
    <aside
      aria-label="Notes explorer"
      className={cn(
        'flex h-full w-64 shrink-0 flex-col border-r border-border bg-sidebar/40 select-none [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]',
        className,
      )}
    >
      {/* Top Action Strip */}
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <button
          type="button"
          onClick={() => {
            setCurrentFolderId(null);
            setIsolatedFolderId(null);
          }}
          title="Return to Vault overview"
          className="rounded px-1 font-serif text-[15px] font-medium tracking-[-0.02em] text-foreground transition-colors hover:bg-accent cursor-pointer"
        >
          Vault
        </button>
        <div className="flex items-center gap-0.5">
          <NewNoteMenu
            onCreateNote={(input) => handleCreateNote(input)}
            align="left"
          />
          <button
            type="button"
            onClick={() => {
              setActiveTab('files');
              setCreatingRootFolder(true);
            }}
            title="New folder"
            aria-label="New folder"
            className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground cursor-pointer"
          >
            <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => void handleOpenToday()}
            title="Open today's daily note"
            aria-label="Today's daily note"
            className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground cursor-pointer"
          >
            <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => void handlePickImportFiles()}
            title="Import Markdown, code, or canvas files"
            aria-label="Import Markdown, code, or canvas files"
            className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => void handlePickImportFolder()}
            title="Import folder"
            aria-label="Import folder"
            className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground cursor-pointer"
          >
            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => void exportVaultAsZip()}
            title="Export all notes as ZIP"
            aria-label="Export vault as ZIP"
            className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground cursor-pointer"
          >
            <Archive className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          {onCloseMobile ? (
            <button
              type="button"
              onClick={onCloseMobile}
              title="Close vault sidebar"
              aria-label="Close vault sidebar"
              className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".md,.markdown,.txt,.canvas,.draw,.excalidraw,.cpp,.cc,.c,.h,.hpp,.py,.ts,.tsx,.js,.jsx,image/*"
          onChange={(e) => void handleImportChange(e)}
          className="hidden"
          aria-hidden="true"
        />
        <input
          ref={folderInputRef}
          type="file"
          // @ts-expect-error webkitdirectory is a non-standard attribute supported by Chromium/Firefox/Safari
          webkitdirectory=""
          multiple
          onChange={(e) => void handleImportChange(e)}
          className="hidden"
          aria-hidden="true"
        />
      </div>

      {/* Offline Search + Filters */}
      <div className="space-y-2 border-b border-border p-2.5">
        <div className="flex items-center gap-1.5 rounded-md border border-border bg-background/70 px-2 py-1">
          <Search
            className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              isolatedFolder
                ? `Search in ${isolatedFolder.name}…`
                : 'Search notes, #tags…'
            }
            aria-label="Search notes"
            className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        {folders.length > 0 ? (
          <select
            aria-label="Filter by folder"
            value={selectedFolderFilterId ?? ''}
            onChange={(e) =>
              setSelectedFolderFilterId(e.target.value || null)
            }
            className="w-full rounded-md border border-border bg-background/60 px-2 py-1 text-[11px] text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring cursor-pointer"
          >
            <option value="">All folders</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {folderPathMap.get(f.id) ?? f.name}
              </option>
            ))}
          </select>
        ) : null}

        {selectedTag ? (
          <div className="flex items-center justify-between rounded bg-accent px-2 py-1 text-[11px] text-foreground">
            <span className="truncate font-mono">#{selectedTag}</span>
            <button
              type="button"
              onClick={() => setSelectedTag(null)}
              aria-label="Clear tag filter"
              className="text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        ) : null}

        {importStatus ? (
          <p className="text-[11px] text-muted-foreground">{importStatus}</p>
        ) : null}
      </div>

      {/* Folder Isolation Header Banner */}
      {isolatedFolder ? (
        <div
          data-testid="folder-isolation-banner"
          className="border-b border-[#1E2623] bg-[#111614]/80 px-2.5 py-2"
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              data-testid="exit-folder-isolation"
              onClick={() => setIsolatedFolder(null)}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-[#6E9E88] transition-colors hover:bg-white/[0.06] hover:text-[#E4E8E6] cursor-pointer"
            >
              <ArrowLeft className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>All folders</span>
            </button>
            <span className="rounded border border-[#1E2623] bg-[#0D1210] px-1.5 py-0.5 text-[10px] font-medium text-[#7E8B85]">
              Isolated
            </span>
          </div>
          <div className="mt-1.5 flex items-start gap-1.5 px-1 text-xs">
            <FolderSearch
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#6E9E88]"
              aria-hidden="true"
            />
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
              {isolatedBreadcrumbs.map((crumb, idx) => {
                const isLast = idx === isolatedBreadcrumbs.length - 1;
                return (
                  <span
                    key={crumb.id}
                    className="inline-flex min-w-0 items-center gap-1"
                  >
                    {idx > 0 ? (
                      <ChevronRight
                        className="h-3 w-3 shrink-0 text-[#7E8B85]"
                        aria-hidden="true"
                      />
                    ) : null}
                    {isLast ? (
                      <span className="font-semibold text-[#E4E8E6] whitespace-normal break-words leading-snug">
                        {crumb.name}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setIsolatedFolder(crumb.id)}
                        className="text-[#7E8B85] transition-colors hover:text-[#E4E8E6] whitespace-normal break-words leading-snug cursor-pointer"
                      >
                        {crumb.name}
                      </button>
                    )}
                  </span>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      {/* Mode Tabs when not actively searching */}
      {!isFiltering ? (
        <div
          role="tablist"
          aria-label="Explorer views"
          className="grid grid-cols-4 border-b border-border text-[11px]"
        >
          {(
            [
              { id: 'files', label: 'Files' },
              { id: 'tags', label: 'Tags' },
              { id: 'recent', label: 'Recent' },
              { id: 'favorites', label: 'Starred' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'py-1.5 font-medium transition-colors cursor-pointer',
                activeTab === tab.id
                  ? 'border-b-2 border-foreground text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      ) : null}

      {/* Content Area */}
      <div className="flex-1 overflow-y-auto p-2">
        {isFiltering ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-1 text-[11px] text-muted-foreground">
              <span>{searchResults.length} result(s)</span>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSelectedTag(null);
                  setSelectedFolderFilterId(null);
                }}
                className="hover:text-foreground cursor-pointer"
              >
                Clear
              </button>
            </div>

            {searchResults.length === 0 ? (
              <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                No matching notes found.
              </p>
            ) : (
              searchResults.map((result) => {
                const isCanvas = isCanvasNote(result.note);
                const isText = isTextNote(result.note);
                const codeMeta = isCodeNote(result.note)
                  ? getCodeLanguageMeta(getNoteLanguage(result.note))
                  : null;
                return (
                  <button
                    key={result.note.id}
                    type="button"
                    onClick={() => void handleSelectNote(result.note.id, searchQuery)}
                    className={cn(
                      'w-full rounded-md border border-transparent px-2.5 py-2 text-left transition-colors cursor-pointer',
                      result.note.id === activeNoteId
                        ? 'border-border bg-accent text-accent-foreground [.forest_&]:border-transparent [.forest_&]:bg-[#18221E] [.forest_&]:text-[#8AB8A3] [.forest_&]:shadow-[inset_2px_0_0_#8AB8A3]'
                        : 'hover:bg-accent/60 [.forest_&]:hover:bg-white/[0.05]',
                    )}
                  >
                    <div className="flex items-start gap-1.5 text-xs font-medium text-foreground">
                      {isCanvas ? (
                        <Shapes
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary/85"
                          aria-hidden="true"
                        />
                      ) : codeMeta ? (
                        <FileCode2
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary/85"
                          aria-hidden="true"
                        />
                      ) : isText ? (
                        <AlignLeft
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                      ) : (
                        <FileText
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                      )}
                      <span className="min-w-0 flex-1 whitespace-normal break-words leading-snug">
                        <HighlightMatch
                          text={result.note.title}
                          query={searchQuery}
                        />
                      </span>
                      {isCanvas ? (
                        <span className="mt-0.5 shrink-0 rounded border border-border/80 bg-background/70 px-1 font-mono text-[9px] text-muted-foreground">
                          CANVAS
                        </span>
                      ) : codeMeta ? (
                        <span className="mt-0.5 shrink-0 rounded border border-border/80 bg-background/70 px-1 font-mono text-[9px] text-muted-foreground">
                          {codeMeta.badge}
                        </span>
                      ) : isText ? (
                        <span className="mt-0.5 shrink-0 rounded border border-border/80 bg-background/70 px-1 font-mono text-[9px] text-muted-foreground">
                          TXT
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">
                      <HighlightMatch
                        text={isCanvas ? 'Excalidraw visual canvas' : result.snippet}
                        query={searchQuery}
                      />
                    </p>
                  </button>
                );
              })
            )}
          </div>
        ) : activeTab === 'files' ? (
          <div className="space-y-1">
            {creatingRootFolder ? (
              <div className="px-1 pb-1">
                <input
                  type="text"
                  value={newFolderName}
                  placeholder="New folder name…"
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={handleRootFolderKeyDown}
                  onBlur={() => void commitRootFolder()}
                  autoFocus
                  aria-label="New folder name"
                  className="h-7 w-full rounded border border-ring bg-background px-2 text-xs text-foreground focus:outline-none"
                />
              </div>
            ) : null}

            <FolderTree
              folders={folders}
              notes={notes}
              activeNoteId={activeNoteId}
              expandedFolderIds={expandedFolderIds}
              isolatedFolderId={isolatedFolder?.id ?? null}
              selectedFolderId={currentFolderId}
              onToggleFolder={toggleFolderExpanded}
              onIsolateFolder={setIsolatedFolder}
              onSelectFolder={setCurrentFolderId}
              onSelectNote={handleTreeSelectNote}
              onOpenInSplitView={onCloseMobile ? undefined : (noteId) => void handleOpenNoteInSplitView(noteId)}
              onCreateNote={handleTreeCreateNote}
              onCreateSubfolder={handleTreeCreateSubfolder}
              onRenameFolder={handleTreeRenameFolder}
              onRenameNote={handleTreeRenameNote}
              onToggleFavorite={handleTreeToggleFavorite}
              onMoveNote={handleTreeMoveNote}
              onDuplicateNote={handleTreeDuplicateNote}
              onDeleteNote={handleTreeDeleteNote}
              onRequestDeleteFolder={setFolderToDelete}
            />
          </div>
        ) : activeTab === 'tags' ? (
          <div className="space-y-1">
            {tags.length === 0 ? (
              <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                No #tags found yet. Add #tags in any note to organize topics.
              </p>
            ) : (
              tags.map((tag) => (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => setSelectedTag(tag.name)}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-accent cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 font-mono text-foreground">
                    <Hash
                      className="h-3 w-3 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span>{tag.name}</span>
                  </span>
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                    {tag.count}
                  </span>
                </button>
              ))
            )}
          </div>
        ) : activeTab === 'recent' ? (
          <div className="space-y-0.5">
            {recentNotes.length === 0 ? (
              <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                No recently modified notes yet.
              </p>
            ) : (
              recentNotes.map((note) => {
                const isCanvas = isCanvasNote(note);
                const isText = isTextNote(note);
                const codeMeta = isCodeNote(note)
                  ? getCodeLanguageMeta(getNoteLanguage(note))
                  : null;
                const isRenaming = renamingNote?.id === note.id;
                if (isRenaming) {
                  return (
                    <div key={note.id} className="px-1 py-0.5">
                      <input
                        type="text"
                        value={renamingNote.value}
                        onChange={(e) =>
                          setRenamingNote((prev) =>
                            prev ? { ...prev, value: e.target.value } : null,
                          )
                        }
                        onKeyDown={handleExplorerRenameKeyDown}
                        onBlur={() => void commitExplorerRename()}
                        autoFocus
                        aria-label="Rename note"
                        className="h-6 w-full rounded border border-ring bg-background px-1.5 text-xs text-foreground focus:outline-none"
                      />
                    </div>
                  );
                }
                return (
                  <div
                    key={note.id}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setContextMenu({ note, x: e.clientX, y: e.clientY });
                    }}
                    className={cn(
                      'group flex w-full items-start justify-between gap-1.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                      note.id === activeNoteId
                        ? 'bg-accent text-accent-foreground [.forest_&]:bg-[#18221E] [.forest_&]:text-[#8AB8A3] [.forest_&]:shadow-[inset_2px_0_0_#8AB8A3]'
                        : 'text-sidebar-foreground/85 hover:bg-accent/60 [.forest_&]:hover:bg-white/[0.05]',
                    )}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        if (!onCloseMobile && (e.altKey || e.ctrlKey || e.metaKey)) {
                          e.preventDefault();
                          void handleOpenNoteInSplitView(note.id);
                          return;
                        }
                        void handleSelectNote(note.id);
                      }}
                      className="flex min-w-0 flex-1 items-start gap-1.5 text-left cursor-pointer"
                    >
                      {isCanvas ? (
                        <Shapes
                          className="mt-0.5 h-3 w-3 shrink-0 text-primary/85"
                          aria-hidden="true"
                        />
                      ) : codeMeta ? (
                        <FileCode2
                          className="mt-0.5 h-3 w-3 shrink-0 text-primary/85"
                          aria-hidden="true"
                        />
                      ) : isText ? (
                        <AlignLeft
                          className="mt-0.5 h-3 w-3 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                      ) : (
                        <Clock
                          className="mt-0.5 h-3 w-3 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                      )}
                      <span className="min-w-0 flex-1 whitespace-normal break-words leading-snug">
                        {note.title}
                      </span>
                      {isCanvas ? (
                        <span className="mt-0.5 shrink-0 rounded border border-border/80 bg-background/70 px-1 font-mono text-[9px] text-muted-foreground">
                          CANVAS
                        </span>
                      ) : codeMeta ? (
                        <span className="mt-0.5 shrink-0 rounded border border-border/80 bg-background/70 px-1 font-mono text-[9px] text-muted-foreground">
                          {codeMeta.badge}
                        </span>
                      ) : isText ? (
                        <span className="mt-0.5 shrink-0 rounded border border-border/80 bg-background/70 px-1 font-mono text-[9px] text-muted-foreground">
                          TXT
                        </span>
                      ) : null}
                    </button>
                    <span className="mt-0.5 shrink-0 font-mono text-[10px] text-muted-foreground group-hover:hidden">
                      {note.updatedAt.slice(5, 10)}
                    </span>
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
                      className="mt-0.5 hidden h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground group-hover:flex hover:bg-background/60 hover:text-foreground cursor-pointer"
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <div className="space-y-0.5">
            {favoriteNotes.length === 0 ? (
              <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                No favorite notes yet.
              </p>
            ) : (
              favoriteNotes.map((note) => {
                const isCanvas = isCanvasNote(note);
                const isText = isTextNote(note);
                const codeMeta = isCodeNote(note)
                  ? getCodeLanguageMeta(getNoteLanguage(note))
                  : null;
                const isRenaming = renamingNote?.id === note.id;
                if (isRenaming) {
                  return (
                    <div key={note.id} className="px-1 py-0.5">
                      <input
                        type="text"
                        value={renamingNote.value}
                        onChange={(e) =>
                          setRenamingNote((prev) =>
                            prev ? { ...prev, value: e.target.value } : null,
                          )
                        }
                        onKeyDown={handleExplorerRenameKeyDown}
                        onBlur={() => void commitExplorerRename()}
                        autoFocus
                        aria-label="Rename note"
                        className="h-6 w-full rounded border border-ring bg-background px-1.5 text-xs text-foreground focus:outline-none"
                      />
                    </div>
                  );
                }
                return (
                  <div
                    key={note.id}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setContextMenu({ note, x: e.clientX, y: e.clientY });
                    }}
                    className={cn(
                      'group flex w-full items-start justify-between gap-1.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                      note.id === activeNoteId
                        ? 'bg-accent text-accent-foreground [.forest_&]:bg-[#18221E] [.forest_&]:text-[#8AB8A3] [.forest_&]:shadow-[inset_2px_0_0_#8AB8A3]'
                        : 'text-sidebar-foreground/85 hover:bg-accent/60 [.forest_&]:hover:bg-white/[0.05]',
                    )}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        if (!onCloseMobile && (e.altKey || e.ctrlKey || e.metaKey)) {
                          e.preventDefault();
                          void handleOpenNoteInSplitView(note.id);
                          return;
                        }
                        void handleSelectNote(note.id);
                      }}
                      className="flex min-w-0 flex-1 items-start gap-1.5 text-left cursor-pointer"
                    >
                      <Star
                        className="mt-0.5 h-3 w-3 shrink-0 fill-current text-amber-500"
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1 whitespace-normal break-words leading-snug">
                        {note.title}
                      </span>
                      {isCanvas ? (
                        <span className="mt-0.5 shrink-0 rounded border border-border/80 bg-background/70 px-1 font-mono text-[9px] text-muted-foreground">
                          CANVAS
                        </span>
                      ) : codeMeta ? (
                        <span className="mt-0.5 shrink-0 rounded border border-border/80 bg-background/70 px-1 font-mono text-[9px] text-muted-foreground">
                          {codeMeta.badge}
                        </span>
                      ) : isText ? (
                        <span className="mt-0.5 shrink-0 rounded border border-border/80 bg-background/70 px-1 font-mono text-[9px] text-muted-foreground">
                          TXT
                        </span>
                      ) : null}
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
                      className="mt-0.5 hidden h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground group-hover:flex hover:bg-background/60 hover:text-foreground cursor-pointer"
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      <NoteContextMenu
        menu={contextMenu}
        folders={folders}
        onClose={() => setContextMenu(null)}
        onOpenInSplitView={onCloseMobile ? undefined : (note) => void handleOpenNoteInSplitView(note.id)}
        onRename={(note) =>
          setRenamingNote({ id: note.id, value: note.title })
        }
        onToggleFavorite={(note) => toggleFavorite(note.id)}
        onMoveToFolder={(note, folderId) => moveNote(note.id, folderId)}
        onDuplicate={(note) => handleTreeDuplicateNote(note.id)}
        onDelete={(note) => handleTreeDeleteNote(note.id)}
      />

      <DeleteFolderDialog
        folder={folderToDelete}
        onConfirm={async (folderId, mode) => {
          await onBeforeSelectNote();
          await deleteFolder(folderId, mode);
          if (isolatedBreadcrumbs.some((f) => f.id === folderId)) {
            setIsolatedFolder(null);
          }
        }}
        onClose={() => setFolderToDelete(null)}
      />
    </aside>
  );
}
