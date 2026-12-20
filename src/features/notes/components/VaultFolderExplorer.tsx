import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';
import {
  AlignLeft,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CalendarPlus,
  ChevronRight,
  Cloud,
  FileCode2,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  LayoutGrid,
  List,
  Menu,
  MoreHorizontal,
  PanelLeftOpen,
  Pencil,
  Search,
  Shapes,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';
import { Button } from '@/components/ui/button';
import { useNotesStore } from '@/features/notes/stores/useNotesStore';
import {
  buildFolderBreadcrumb,
  computeDirectFolderItemCounts,
  filterAndSortExplorerFolders,
  filterAndSortExplorerNotes,
  formatExplorerItemCount,
  getDirectChildFolders,
  getDirectChildNotes,
  getNoteFileTypeInfo,
  type NoteFileTypeInfo,
} from '@/features/notes/utils/folderExplorer';
import { getPlatform } from '@/platform';
import { classifyFileStoragePolicy } from '@/services/assets/storagePolicy';
import {
  useLocalAssetsStore,
  type LocalAssetRecord,
} from '@/stores/useLocalAssetsStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type {
  CreateNoteInput,
  DeleteFolderMode,
  FolderRecord,
  NoteRecord,
} from '@/services';
import { cn } from '@/utils/cn';
import { DeleteFolderDialog } from './DeleteFolderDialog';
import {
  LocalAssetContextMenu,
  type LocalAssetContextMenuState,
} from './LocalAssetContextMenu';
import { LocalAssetGridSection } from './LocalAssetGridSection';
import { LocalAssetViewerModal } from './LocalAssetViewerModal';
import { NewNoteMenu } from './NewNoteMenu';
import {
  NoteContextMenu,
  type NoteContextMenuState,
} from './NoteContextMenu';

export interface VaultFolderExplorerProps {
  onBeforeSelectNote: () => Promise<void>;
  compact: boolean;
}

interface FolderMenuState {
  folder: FolderRecord;
  x: number;
  y: number;
}

const IMPORT_EXTENSIONS = [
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
];

function formatModifiedDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

function NoteFileIcon({
  info,
  className,
}: {
  info: NoteFileTypeInfo;
  className?: string;
}) {
  if (info.kind === 'canvas') {
    return <Shapes className={cn('h-4 w-4 shrink-0', className)} aria-hidden="true" />;
  }
  if (info.kind === 'code') {
    return <FileCode2 className={cn('h-4 w-4 shrink-0', className)} aria-hidden="true" />;
  }
  if (info.kind === 'text') {
    return <AlignLeft className={cn('h-4 w-4 shrink-0', className)} aria-hidden="true" />;
  }
  return <FileText className={cn('h-4 w-4 shrink-0', className)} aria-hidden="true" />;
}

/**
 * Visual folder and file explorer shown inside the Notes main content area when
 * no note is currently selected. Works across Cloud (Dexie/Supabase) and Local
 * (Tauri filesystem) workspaces using existing `useNotesStore` operations.
 */
export function VaultFolderExplorer({
  onBeforeSelectNote,
  compact,
}: VaultFolderExplorerProps) {
  const {
    notes,
    folders,
    currentFolderId,
    isolatedFolderId,
    explorerCollapsed,
    folderExplorerViewMode,
    folderExplorerSortBy,
    folderExplorerSortDir,
    setCurrentFolderId,
    setIsolatedFolderId,
    setFolderExplorerViewMode,
    setFolderExplorerSort,
    toggleExplorer,
    toggleMobileExplorer,
    openNoteInActivePane,
    openInSplitView,
    createNote,
    createFolder,
    renameFolder,
    deleteFolder,
    renameNote,
    moveNote,
    toggleFavorite,
    duplicateNote,
    deleteNote,
    openDailyNote,
    importFiles,
  } = useNotesStore(
    useShallow((state) => ({
      notes: state.notes,
      folders: state.folders,
      currentFolderId: state.currentFolderId,
      isolatedFolderId: state.isolatedFolderId,
      explorerCollapsed: state.explorerCollapsed,
      folderExplorerViewMode: state.folderExplorerViewMode,
      folderExplorerSortBy: state.folderExplorerSortBy,
      folderExplorerSortDir: state.folderExplorerSortDir,
      setCurrentFolderId: state.setCurrentFolderId,
      setIsolatedFolderId: state.setIsolatedFolderId,
      setFolderExplorerViewMode: state.setFolderExplorerViewMode,
      setFolderExplorerSort: state.setFolderExplorerSort,
      toggleExplorer: state.toggleExplorer,
      toggleMobileExplorer: state.toggleMobileExplorer,
      openNoteInActivePane: state.openNoteInActivePane,
      openInSplitView: state.openInSplitView,
      createNote: state.createNote,
      createFolder: state.createFolder,
      renameFolder: state.renameFolder,
      deleteFolder: state.deleteFolder,
      renameNote: state.renameNote,
      moveNote: state.moveNote,
      toggleFavorite: state.toggleFavorite,
      duplicateNote: state.duplicateNote,
      deleteNote: state.deleteNote,
      openDailyNote: state.openDailyNote,
      importFiles: state.importFiles,
    })),
  );

  const [inFolderQuery, setInFolderQuery] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingFolder, setRenamingFolder] = useState<{
    id: string;
    value: string;
  } | null>(null);
  const [renamingNote, setRenamingNote] = useState<{
    id: string;
    value: string;
  } | null>(null);
  const [noteContextMenu, setNoteContextMenu] =
    useState<NoteContextMenuState | null>(null);
  const [folderMenu, setFolderMenu] = useState<FolderMenuState | null>(null);
  const [folderMenuCoords, setFolderMenuCoords] = useState({ left: 0, top: 0 });
  const [folderToDelete, setFolderToDelete] = useState<FolderRecord | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<string | 'root' | null>(null);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [storageFilter, setStorageFilter] = useState<'all' | 'cloud' | 'local'>('all');
  const [previewAsset, setPreviewAsset] = useState<LocalAssetRecord | null>(null);
  const [assetMenu, setAssetMenu] = useState<LocalAssetContextMenuState | null>(null);
  const [renamingAsset, setRenamingAsset] = useState<{
    id: string;
    value: string;
  } | null>(null);

  const isDesktop = getPlatform().runtime.isDesktop;
  const workspaceMode = useWorkspaceStore((s) => s.mode);
  const localAssets = useLocalAssetsStore((s) => s.assets);
  const importAssetFilePaths = useLocalAssetsStore((s) => s.importFilePaths);
  const importAssetBrowserFiles = useLocalAssetsStore((s) => s.importBrowserFiles);
  const renameLocalAsset = useLocalAssetsStore((s) => s.renameAsset);
  const moveLocalAssetToFolder = useLocalAssetsStore((s) => s.moveAssetToFolder);
  const relinkLocalAsset = useLocalAssetsStore((s) => s.relinkAsset);
  const deleteLocalAsset = useLocalAssetsStore((s) => s.deleteAsset);
  const openLocalAssetExternal = useLocalAssetsStore((s) => s.openAssetExternal);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderMenuRef = useRef<HTMLDivElement | null>(null);
  const newFolderInputRef = useRef<HTMLInputElement | null>(null);
  const importTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setInFolderQuery('');
    setRenamingFolder(null);
    setRenamingNote(null);
    setNoteContextMenu(null);
    setFolderMenu(null);
    setAssetMenu(null);
    setRenamingAsset(null);
  }, [currentFolderId]);

  useEffect(() => {
    if (creatingFolder) {
      newFolderInputRef.current?.focus();
    }
  }, [creatingFolder]);

  useEffect(() => {
    return () => {
      if (importTimerRef.current !== null) {
        window.clearTimeout(importTimerRef.current);
      }
    };
  }, []);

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
        event.preventDefault();
        setFolderMenu(null);
      }
    };
    const handleScroll = () => setFolderMenu(null);
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [folderMenu]);

  useLayoutEffect(() => {
    if (!folderMenu || !folderMenuRef.current) return;
    const rect = folderMenuRef.current.getBoundingClientRect();
    const pad = 8;
    const maxLeft = Math.max(pad, window.innerWidth - rect.width - pad);
    const maxTop = Math.max(pad, window.innerHeight - rect.height - pad);
    setFolderMenuCoords({
      left: Math.min(Math.max(pad, folderMenu.x), maxLeft),
      top: Math.min(Math.max(pad, folderMenu.y), maxTop),
    });
  }, [folderMenu]);

  const activeFolder = useMemo(
    () =>
      currentFolderId
        ? folders.find((f) => !f.deletedAt && f.id === currentFolderId) ?? null
        : null,
    [folders, currentFolderId],
  );

  const effectiveFolderId = activeFolder?.id ?? null;

  const breadcrumbs = useMemo(
    () => buildFolderBreadcrumb(folders, effectiveFolderId),
    [folders, effectiveFolderId],
  );

  const folderItemCounts = useMemo(
    () => computeDirectFolderItemCounts(folders, notes),
    [folders, notes],
  );

  const rawChildFolders = useMemo(
    () => getDirectChildFolders(folders, effectiveFolderId),
    [folders, effectiveFolderId],
  );

  const rawChildNotes = useMemo(
    () => getDirectChildNotes(notes, effectiveFolderId),
    [notes, effectiveFolderId],
  );

  const visibleFolders = useMemo(
    () =>
      filterAndSortExplorerFolders(
        rawChildFolders,
        inFolderQuery,
        folderExplorerSortBy,
        folderExplorerSortDir,
      ),
    [rawChildFolders, inFolderQuery, folderExplorerSortBy, folderExplorerSortDir],
  );

  const visibleNotes = useMemo(
    () =>
      storageFilter === 'local'
        ? []
        : filterAndSortExplorerNotes(
            rawChildNotes,
            inFolderQuery,
            folderExplorerSortBy,
            folderExplorerSortDir,
          ),
    [
      storageFilter,
      rawChildNotes,
      inFolderQuery,
      folderExplorerSortBy,
      folderExplorerSortDir,
    ],
  );

  const rawChildLocalAssets = useMemo(
    () =>
      isDesktop
        ? localAssets.filter((a) => (a.folderId ?? null) === effectiveFolderId)
        : [],
    [isDesktop, localAssets, effectiveFolderId],
  );

  const visibleLocalAssets = useMemo(() => {
    if (!isDesktop || storageFilter === 'cloud') return [];
    const q = inFolderQuery.trim().toLowerCase();
    const filtered = q
      ? rawChildLocalAssets.filter(
          (a) =>
            a.fileName.toLowerCase().includes(q) ||
            a.category.toLowerCase().includes(q),
        )
      : [...rawChildLocalAssets];
    const dir = folderExplorerSortDir === 'asc' ? 1 : -1;
    return filtered.sort((a, b) => {
      if (folderExplorerSortBy === 'modified') {
        const cmp = a.updatedAt.localeCompare(b.updatedAt);
        if (cmp !== 0) return cmp * dir;
      }
      return a.fileName.localeCompare(b.fileName, undefined, { sensitivity: 'base' }) * dir;
    });
  }, [
    isDesktop,
    storageFilter,
    rawChildLocalAssets,
    inFolderQuery,
    folderExplorerSortBy,
    folderExplorerSortDir,
  ]);

  const showStorageFilter = isDesktop || localAssets.length > 0;
  const isVaultCompletelyEmpty =
    notes.filter((n) => !n.deletedAt).length === 0 &&
    folders.filter((f) => !f.deletedAt).length === 0 &&
    localAssets.length === 0;
  const isFolderEmpty =
    rawChildFolders.length === 0 &&
    rawChildNotes.length === 0 &&
    rawChildLocalAssets.length === 0;
  const hasSearchQuery = inFolderQuery.trim().length > 0;
  const hasSearchMatches =
    visibleFolders.length > 0 ||
    visibleNotes.length > 0 ||
    visibleLocalAssets.length > 0;

  const handleNavigateBack = useCallback(() => {
    if (!activeFolder) return;
    setCurrentFolderId(activeFolder.parentId ?? null);
  }, [activeFolder, setCurrentFolderId]);

  const handleCreateNoteHere = useCallback(
    async (input: CreateNoteInput, folderIdOverride?: string | null) => {
      await onBeforeSelectNote();
      const targetFolderId =
        folderIdOverride !== undefined ? folderIdOverride : effectiveFolderId;
      await createNote({
        ...input,
        folderId: targetFolderId,
      });
    },
    [onBeforeSelectNote, createNote, effectiveFolderId],
  );

  const handleOpenNote = useCallback(
    async (noteId: string) => {
      await onBeforeSelectNote();
      await openNoteInActivePane(noteId);
    },
    [onBeforeSelectNote, openNoteInActivePane],
  );

  const commitNewFolder = useCallback(async () => {
    const trimmed = newFolderName.trim();
    setCreatingFolder(false);
    setNewFolderName('');
    if (!trimmed) return;
    await createFolder(trimmed, effectiveFolderId);
  }, [newFolderName, createFolder, effectiveFolderId]);

  const handleNewFolderKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void commitNewFolder();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setCreatingFolder(false);
      setNewFolderName('');
    }
  };

  const commitRenameFolder = useCallback(async () => {
    if (!renamingFolder) return;
    const current = renamingFolder;
    setRenamingFolder(null);
    const trimmed = current.value.trim();
    if (!trimmed) return;
    await renameFolder(current.id, trimmed);
  }, [renamingFolder, renameFolder]);

  const commitRenameNote = useCallback(async () => {
    if (!renamingNote) return;
    const current = renamingNote;
    setRenamingNote(null);
    const trimmed = current.value.trim();
    if (!trimmed) return;
    await renameNote(current.id, trimmed);
  }, [renamingNote, renameNote]);

  const runImportFiles = useCallback(
    async (files: FileList | readonly File[]) => {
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
      if (importTimerRef.current !== null) {
        window.clearTimeout(importTimerRef.current);
      }
      importTimerRef.current = window.setTimeout(() => {
        importTimerRef.current = null;
        setImportStatus(null);
      }, 4000);
    },
    [onBeforeSelectNote, importFiles],
  );

  const showTransientStatus = useCallback((message: string) => {
    setImportStatus(message);
    if (importTimerRef.current !== null) {
      window.clearTimeout(importTimerRef.current);
    }
    importTimerRef.current = window.setTimeout(() => {
      importTimerRef.current = null;
      setImportStatus(null);
    }, 4000);
  }, []);

  const handleSmartImportFiles = useCallback(
    async (files: readonly File[]) => {
      if (files.length === 0) return;
      const cloudFiles: File[] = [];
      const localFiles: File[] = [];
      for (const file of files) {
        if (
          isDesktop &&
          workspaceMode === 'cloud' &&
          classifyFileStoragePolicy(file.name, file.type).behavior === 'local'
        ) {
          localFiles.push(file);
        } else {
          cloudFiles.push(file);
        }
      }
      await onBeforeSelectNote();
      let cloudCount = 0;
      let localCount = 0;
      if (cloudFiles.length > 0) {
        const res = await importFiles(cloudFiles);
        cloudCount = res.importedNotes.length;
      }
      if (localFiles.length > 0) {
        const res = await importAssetBrowserFiles(effectiveFolderId, localFiles);
        localCount = res.length;
      }
      showTransientStatus(
        `Imported ${cloudCount} cloud note(s) and ${localCount} local file(s).`,
      );
    },
    [
      effectiveFolderId,
      importAssetBrowserFiles,
      importFiles,
      isDesktop,
      onBeforeSelectNote,
      showTransientStatus,
      workspaceMode,
    ],
  );

  const handlePickImportFiles = useCallback(async () => {
    const platform = getPlatform();
    if (platform.runtime.isDesktop && workspaceMode === 'cloud' && platform.filesystem.pickFilePaths) {
      const paths = await platform.filesystem.pickFilePaths({
        title: 'Import Notes or Local Files',
        multiple: true,
      });
      if (paths.length === 0) return;
      const localPaths: string[] = [];
      const cloudFiles: File[] = [];
      for (const p of paths) {
        const name = p.split(/[/\\]/).pop() ?? '';
        if (classifyFileStoragePolicy(name).behavior === 'local') {
          localPaths.push(p);
        } else {
          try {
            const { readFile } = await import('@tauri-apps/plugin-fs');
            const bytes = await readFile(p);
            cloudFiles.push(new File([new Uint8Array(bytes)], name));
          } catch {
            localPaths.push(p);
          }
        }
      }
      await onBeforeSelectNote();
      let cloudCount = 0;
      let localCount = 0;
      if (cloudFiles.length > 0) {
        const res = await importFiles(cloudFiles);
        cloudCount = res.importedNotes.length;
      }
      if (localPaths.length > 0) {
        const res = await importAssetFilePaths(effectiveFolderId, localPaths);
        localCount = res.length;
      }
      showTransientStatus(
        `Imported ${cloudCount} cloud note(s) and ${localCount} local file(s).`,
      );
      return;
    }
    if (platform.runtime.isDesktop) {
      const files = await platform.filesystem.pickFiles({
        multiple: true,
        filterName: 'Notes & Attachments',
        extensions: IMPORT_EXTENSIONS,
      });
      await runImportFiles(files);
      return;
    }
    fileInputRef.current?.click();
  }, [
    effectiveFolderId,
    importAssetFilePaths,
    importFiles,
    onBeforeSelectNote,
    runImportFiles,
    showTransientStatus,
    workspaceMode,
  ]);

  const handleImportInputChange = async (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const files = event.target.files;
    if (files && files.length > 0) {
      await handleSmartImportFiles(Array.from(files));
    }
    event.target.value = '';
  };

  const handleNoteDragStart = (
    event: DragEvent<HTMLElement>,
    note: NoteRecord,
  ) => {
    event.dataTransfer.setData('text/nexus-note-id', note.id);
    event.dataTransfer.effectAllowed = 'move';
  };

  const handleDropOnTarget = async (
    event: DragEvent<HTMLElement>,
    targetFolderId: string | null,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    setDragOverTarget(null);
    const draggedAssetId = event.dataTransfer.getData('text/nexus-local-asset-id');
    if (draggedAssetId) {
      await moveLocalAssetToFolder(draggedAssetId, targetFolderId);
      return;
    }
    const draggedNoteId = event.dataTransfer.getData('text/nexus-note-id');
    if (draggedNoteId) {
      await moveNote(draggedNoteId, targetFolderId);
    }
  };

  const commitRenameAsset = useCallback(async () => {
    if (!renamingAsset) return;
    const current = renamingAsset;
    setRenamingAsset(null);
    const trimmed = current.value.trim();
    if (!trimmed) return;
    await renameLocalAsset(current.id, trimmed);
  }, [renamingAsset, renameLocalAsset]);

  const handleConfirmDeleteFolder = async (
    folderId: string,
    mode: DeleteFolderMode,
  ) => {
    const fallbackParentId =
      activeFolder?.id === folderId ? activeFolder.parentId ?? null : effectiveFolderId;
    await deleteFolder(folderId, mode);
    if (effectiveFolderId === folderId) {
      setCurrentFolderId(fallbackParentId);
    }
  };

  const openFolderMenuAt = (
    event: React.MouseEvent<HTMLElement>,
    folder: FolderRecord,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const isClick = event.type === 'click';
    setFolderMenu({
      folder,
      x: isClick ? rect.left : event.clientX,
      y: isClick ? rect.bottom + 4 : event.clientY,
    });
  };

  const openNoteMenuAt = (
    event: React.MouseEvent<HTMLElement>,
    note: NoteRecord,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const isClick = event.type === 'click';
    setNoteContextMenu({
      note,
      x: isClick ? rect.left : event.clientX,
      y: isClick ? rect.bottom + 4 : event.clientY,
    });
  };

  return (
    <div
      data-testid="vault-folder-explorer"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
        }
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          e.preventDefault();
          void handleSmartImportFiles(Array.from(e.dataTransfer.files));
        }
      }}
      className="flex h-full w-full min-w-0 flex-1 flex-col bg-background"
    >
      {/* Hidden Web file import input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".md,.markdown,.txt,.canvas,.draw,.excalidraw,.cpp,.cc,.c,.h,.hpp,.py,.ts,.tsx,.js,.jsx,.png,.jpg,.jpeg,.webp,.gif,.svg,.pdf,.csv"
        onChange={(e) => void handleImportInputChange(e)}
        className="hidden"
        aria-hidden="true"
      />

      {/* Header: Sidebar toggle, Back, Breadcrumbs & Primary Actions */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5 [.forest_&]:border-[#1E2623]">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {compact ? (
            <button
              type="button"
              onClick={toggleMobileExplorer}
              aria-label="Open vault sidebar"
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer lg:hidden"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
              <span>Vault files</span>
            </button>
          ) : explorerCollapsed ? (
            <button
              type="button"
              onClick={toggleExplorer}
              aria-label="Show notes explorer"
              title="Show vault sidebar"
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
            >
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}

          <button
            type="button"
            onClick={handleNavigateBack}
            disabled={!activeFolder}
            title={
              activeFolder
                ? 'Go up to parent folder'
                : 'Already at Vault root'
            }
            aria-label="Go to parent folder"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </button>

          <nav
            aria-label="Folder breadcrumb"
            className="flex min-w-0 items-center gap-1 overflow-x-auto text-sm"
          >
            <button
              type="button"
              onClick={() => setCurrentFolderId(null)}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverTarget('root');
              }}
              onDragLeave={() => {
                if (dragOverTarget === 'root') setDragOverTarget(null);
              }}
              onDrop={(e) => void handleDropOnTarget(e, null)}
              className={cn(
                'shrink-0 rounded px-1.5 py-0.5 font-serif tracking-[-0.01em] transition-colors hover:bg-accent cursor-pointer',
                effectiveFolderId === null
                  ? 'font-medium text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
                dragOverTarget === 'root' && 'bg-accent ring-1 ring-ring',
              )}
            >
              Vault
            </button>
            {breadcrumbs.map((crumb, idx) => {
              const isLast = idx === breadcrumbs.length - 1;
              return (
                <Fragment key={crumb.id}>
                  <ChevronRight
                    className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70"
                    aria-hidden="true"
                  />
                  <button
                    type="button"
                    onClick={() => setCurrentFolderId(crumb.id)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOverTarget(crumb.id);
                    }}
                    onDragLeave={() => {
                      if (dragOverTarget === crumb.id) setDragOverTarget(null);
                    }}
                    onDrop={(e) => void handleDropOnTarget(e, crumb.id)}
                    title={crumb.name}
                    className={cn(
                      'max-w-44 truncate rounded px-1.5 py-0.5 text-sm transition-colors hover:bg-accent cursor-pointer',
                      isLast
                        ? 'font-medium text-foreground'
                        : 'text-muted-foreground hover:text-foreground',
                      dragOverTarget === crumb.id && 'bg-accent ring-1 ring-ring',
                    )}
                  >
                    {crumb.name}
                  </button>
                </Fragment>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <NewNoteMenu
            variant="button"
            label="New Note"
            align="right"
            folderId={effectiveFolderId}
            onCreateNote={(input) => handleCreateNoteHere(input)}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setCreatingFolder(true)}
            className="h-8 gap-1.5 text-xs"
          >
            <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New Folder</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handlePickImportFiles()}
            className="h-8 gap-1.5 text-xs"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Import</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void openDailyNote()}
            title="Open today's daily note"
            className="h-8 gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Daily Note</span>
          </Button>
        </div>
      </header>

      {/* Controls Bar: In-folder search, Sort, View Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-2 [.forest_&]:border-[#1E2623]">
        <div className="relative min-w-44 flex-1 max-w-sm">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="text"
            value={inFolderQuery}
            onChange={(e) => setInFolderQuery(e.target.value)}
            placeholder={`Search in ${activeFolder?.name ?? 'Vault'}…`}
            aria-label="Search within current folder"
            className="h-7 w-full rounded-md border border-border bg-card/60 pl-8 pr-7 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]"
          />
          {inFolderQuery ? (
            <button
              type="button"
              onClick={() => setInFolderQuery('')}
              aria-label="Clear folder search"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          {showStorageFilter ? (
            <div
              role="group"
              aria-label="Filter by storage"
              className="inline-flex items-center rounded-md border border-border bg-card/50 p-0.5 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]"
            >
              {(['all', 'cloud', 'local'] as const).map((filterKey) => (
                <button
                  key={filterKey}
                  type="button"
                  onClick={() => setStorageFilter(filterKey)}
                  className={cn(
                    'inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium capitalize transition-colors cursor-pointer',
                    storageFilter === filterKey
                      ? 'bg-accent text-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {filterKey === 'cloud' ? (
                    <Cloud className="h-3 w-3" aria-hidden="true" />
                  ) : null}
                  <span>{filterKey}</span>
                </button>
              ))}
            </div>
          ) : null}
          {/* Sort controls */}
          <div
            role="group"
            aria-label="Sort items"
            className="inline-flex items-center rounded-md border border-border bg-card/50 p-0.5 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]"
          >
            <button
              type="button"
              onClick={() => setFolderExplorerSort('name')}
              className={cn(
                'inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium transition-colors cursor-pointer',
                folderExplorerSortBy === 'name'
                  ? 'bg-accent text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <span>Name</span>
              {folderExplorerSortBy === 'name' ? (
                folderExplorerSortDir === 'asc' ? (
                  <ArrowUp className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <ArrowDown className="h-3 w-3" aria-hidden="true" />
                )
              ) : null}
            </button>
            <button
              type="button"
              onClick={() => setFolderExplorerSort('modified')}
              className={cn(
                'inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium transition-colors cursor-pointer',
                folderExplorerSortBy === 'modified'
                  ? 'bg-accent text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <span>Modified</span>
              {folderExplorerSortBy === 'modified' ? (
                folderExplorerSortDir === 'asc' ? (
                  <ArrowUp className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <ArrowDown className="h-3 w-3" aria-hidden="true" />
                )
              ) : null}
            </button>
          </div>

          {/* View toggle */}
          <div
            role="group"
            aria-label="View mode"
            className="inline-flex items-center rounded-md border border-border bg-card/50 p-0.5 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]"
          >
            <button
              type="button"
              onClick={() => setFolderExplorerViewMode('grid')}
              aria-label="Grid view"
              aria-pressed={folderExplorerViewMode === 'grid'}
              title="Grid view"
              className={cn(
                'flex h-6 w-6 items-center justify-center rounded transition-colors cursor-pointer',
                folderExplorerViewMode === 'grid'
                  ? 'bg-accent text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setFolderExplorerViewMode('list')}
              aria-label="List view"
              aria-pressed={folderExplorerViewMode === 'list'}
              title="List view"
              className={cn(
                'flex h-6 w-6 items-center justify-center rounded transition-colors cursor-pointer',
                folderExplorerViewMode === 'list'
                  ? 'bg-accent text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <List className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Scrollable Content */}
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
          {importStatus ? (
            <div className="rounded-md border border-border bg-card px-3 py-2 text-xs text-muted-foreground">
              {importStatus}
            </div>
          ) : null}

          {/* Inline New Folder input */}
          {creatingFolder ? (
            <div className="flex max-w-md items-center gap-2 rounded-lg border border-ring bg-card/80 px-3 py-2">
              <FolderPlus
                className="h-4 w-4 shrink-0 text-muted-foreground [.forest_&]:text-[#6E9E88]"
                aria-hidden="true"
              />
              <input
                ref={newFolderInputRef}
                type="text"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={handleNewFolderKeyDown}
                onBlur={() => void commitNewFolder()}
                placeholder={`New folder in ${activeFolder?.name ?? 'Vault'}…`}
                aria-label="New folder name"
                className="min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
            </div>
          ) : null}

          {isVaultCompletelyEmpty && !creatingFolder ? (
            <div className="py-12">
              <EmptyState
                icon={FolderOpen}
                title="Your knowledge vault is empty"
                description="Create a folder, Markdown note, Code file, or Canvas drawing, open today's daily note, or import files from your computer."
                action={
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <NewNoteMenu
                      variant="button"
                      label="New Note"
                      folderId={null}
                      onCreateNote={(input) => handleCreateNoteHere(input, null)}
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setCreatingFolder(true)}
                    >
                      <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>New Folder</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void handlePickImportFiles()}
                    >
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Import Files</span>
                    </Button>
                  </div>
                }
              />
            </div>
          ) : isFolderEmpty && !creatingFolder ? (
            <div className="py-12">
              <EmptyState
                icon={Folder}
                title={activeFolder ? `"${activeFolder.name}" is empty` : 'No items at Vault root'}
                description="Create a note or subfolder inside this directory, or import files from your computer."
                action={
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <NewNoteMenu
                      variant="button"
                      label="New Note"
                      folderId={effectiveFolderId}
                      onCreateNote={(input) => handleCreateNoteHere(input)}
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setCreatingFolder(true)}
                    >
                      <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>New Folder</span>
                    </Button>
                  </div>
                }
              />
            </div>
          ) : hasSearchQuery && !hasSearchMatches ? (
            <div className="py-12">
              <EmptyState
                icon={Search}
                title="No matching folders or files in this directory"
                description={`Nothing inside "${activeFolder?.name ?? 'Vault'}" matches "${inFolderQuery.trim()}". Use Ctrl+K for global search.`}
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setInFolderQuery('')}
                  >
                    Clear search
                  </Button>
                }
              />
            </div>
          ) : (
            <>
              {/* Folders Section */}
              {visibleFolders.length > 0 ? (
                <section aria-label="Folders" className="space-y-2.5">
                  <div className="flex items-center gap-2">
                    <h2 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                      Folders
                    </h2>
                    <span className="text-[11px] text-muted-foreground/75">
                      {visibleFolders.length}
                    </span>
                  </div>

                  {folderExplorerViewMode === 'grid' ? (
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
                      {visibleFolders.map((folder) => {
                        const isRenaming = renamingFolder?.id === folder.id;
                        const isDragOver = dragOverTarget === folder.id;
                        const counts = folderItemCounts.get(folder.id);
                        return (
                          <div
                            key={folder.id}
                            role={isRenaming ? undefined : 'button'}
                            tabIndex={isRenaming ? -1 : 0}
                            onClick={() => {
                              if (!isRenaming) setCurrentFolderId(folder.id);
                            }}
                            onKeyDown={(e) => {
                              if (isRenaming) return;
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setCurrentFolderId(folder.id);
                              }
                            }}
                            onContextMenu={(e) => {
                              if (!isRenaming) openFolderMenuAt(e, folder);
                            }}
                            onDragOver={(e) => {
                              e.preventDefault();
                              setDragOverTarget(folder.id);
                            }}
                            onDragLeave={() => {
                              if (dragOverTarget === folder.id) {
                                setDragOverTarget(null);
                              }
                            }}
                            onDrop={(e) => void handleDropOnTarget(e, folder.id)}
                            className={cn(
                              'group flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border bg-card/70 px-3 py-2.5 transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210] [.forest_&]:hover:bg-[#161E1B]',
                              !isRenaming && 'cursor-pointer',
                              isDragOver && 'border-ring bg-accent ring-1 ring-ring',
                            )}
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-2.5">
                              <Folder
                                className="h-4 w-4 shrink-0 text-muted-foreground [.forest_&]:text-[#6E9E88]"
                                aria-hidden="true"
                              />
                              {isRenaming ? (
                                <input
                                  type="text"
                                  value={renamingFolder.value}
                                  onChange={(e) =>
                                    setRenamingFolder({
                                      id: folder.id,
                                      value: e.target.value,
                                    })
                                  }
                                  onClick={(e) => e.stopPropagation()}
                                  onBlur={() => void commitRenameFolder()}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      void commitRenameFolder();
                                    } else if (e.key === 'Escape') {
                                      e.preventDefault();
                                      setRenamingFolder(null);
                                    }
                                  }}
                                  autoFocus
                                  aria-label="Rename folder"
                                  className="h-6 min-w-0 flex-1 rounded border border-ring bg-background px-1.5 text-sm text-foreground focus:outline-none"
                                />
                              ) : (
                                <div className="min-w-0 flex-1">
                                  <p
                                    title={folder.name}
                                    className="truncate text-sm font-medium text-foreground"
                                  >
                                    {folder.name}
                                  </p>
                                  <p className="truncate text-[11px] text-muted-foreground">
                                    {formatExplorerItemCount(counts)}
                                  </p>
                                </div>
                              )}
                            </div>

                            {!isRenaming ? (
                              <button
                                type="button"
                                onClick={(e) => openFolderMenuAt(e, folder)}
                                aria-label={`Actions for ${folder.name}`}
                                className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-background/60 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 cursor-pointer"
                              >
                                <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card/50 [.forest_&]:divide-[#1E2623] [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]">
                      {visibleFolders.map((folder) => {
                        const isRenaming = renamingFolder?.id === folder.id;
                        const isDragOver = dragOverTarget === folder.id;
                        const counts = folderItemCounts.get(folder.id);
                        return (
                          <div
                            key={folder.id}
                            role={isRenaming ? undefined : 'button'}
                            tabIndex={isRenaming ? -1 : 0}
                            onClick={() => {
                              if (!isRenaming) setCurrentFolderId(folder.id);
                            }}
                            onKeyDown={(e) => {
                              if (isRenaming) return;
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setCurrentFolderId(folder.id);
                              }
                            }}
                            onContextMenu={(e) => {
                              if (!isRenaming) openFolderMenuAt(e, folder);
                            }}
                            onDragOver={(e) => {
                              e.preventDefault();
                              setDragOverTarget(folder.id);
                            }}
                            onDragLeave={() => {
                              if (dragOverTarget === folder.id) {
                                setDragOverTarget(null);
                              }
                            }}
                            onDrop={(e) => void handleDropOnTarget(e, folder.id)}
                            className={cn(
                              'group flex min-w-0 items-center justify-between gap-3 px-3 py-2 transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring [.forest_&]:hover:bg-[#161E1B]',
                              !isRenaming && 'cursor-pointer',
                              isDragOver && 'bg-accent ring-1 ring-inset ring-ring',
                            )}
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-2.5">
                              <Folder
                                className="h-4 w-4 shrink-0 text-muted-foreground [.forest_&]:text-[#6E9E88]"
                                aria-hidden="true"
                              />
                              {isRenaming ? (
                                <input
                                  type="text"
                                  value={renamingFolder.value}
                                  onChange={(e) =>
                                    setRenamingFolder({
                                      id: folder.id,
                                      value: e.target.value,
                                    })
                                  }
                                  onClick={(e) => e.stopPropagation()}
                                  onBlur={() => void commitRenameFolder()}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      void commitRenameFolder();
                                    } else if (e.key === 'Escape') {
                                      e.preventDefault();
                                      setRenamingFolder(null);
                                    }
                                  }}
                                  autoFocus
                                  aria-label="Rename folder"
                                  className="h-6 min-w-0 flex-1 rounded border border-ring bg-background px-1.5 text-sm text-foreground focus:outline-none"
                                />
                              ) : (
                                <span
                                  title={folder.name}
                                  className="truncate text-sm font-medium text-foreground"
                                >
                                  {folder.name}
                                </span>
                              )}
                            </div>

                            <div className="flex shrink-0 items-center gap-3">
                              <span className="hidden text-xs text-muted-foreground sm:inline">
                                {formatExplorerItemCount(counts)}
                              </span>
                              <span className="hidden w-16 text-right text-xs text-muted-foreground/80 md:inline">
                                {formatModifiedDate(folder.updatedAt)}
                              </span>
                              {!isRenaming ? (
                                <button
                                  type="button"
                                  onClick={(e) => openFolderMenuAt(e, folder)}
                                  aria-label={`Actions for ${folder.name}`}
                                  className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-background/60 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 cursor-pointer"
                                >
                                  <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              ) : null}

              {/* Files Section */}
              {visibleNotes.length > 0 ? (
                <section aria-label="Files" className="space-y-2.5">
                  <div className="flex items-center gap-2">
                    <h2 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                      Files
                    </h2>
                    <span className="text-[11px] text-muted-foreground/75">
                      {visibleNotes.length}
                    </span>
                  </div>

                  {folderExplorerViewMode === 'grid' ? (
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
                      {visibleNotes.map((note) => {
                        const typeInfo = getNoteFileTypeInfo(note);
                        const isRenaming = renamingNote?.id === note.id;
                        const displayTitle = note.title || 'Untitled Note';
                        return (
                          <div
                            key={note.id}
                            role={isRenaming ? undefined : 'button'}
                            tabIndex={isRenaming ? -1 : 0}
                            draggable={!isRenaming}
                            onDragStart={(e) => handleNoteDragStart(e, note)}
                            onClick={() => {
                              if (!isRenaming) void handleOpenNote(note.id);
                            }}
                            onKeyDown={(e) => {
                              if (isRenaming) return;
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                void handleOpenNote(note.id);
                              }
                            }}
                            onContextMenu={(e) => {
                              if (!isRenaming) openNoteMenuAt(e, note);
                            }}
                            className={cn(
                              'group flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card/70 px-3 py-2.5 transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210] [.forest_&]:hover:bg-[#161E1B]',
                              !isRenaming && 'cursor-pointer',
                            )}
                          >
                            <div className="flex min-w-0 items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <NoteFileIcon
                                  info={typeInfo}
                                  className="text-muted-foreground"
                                />
                                <span className="rounded border border-border/80 bg-muted/50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
                                  {typeInfo.badge}
                                </span>
                                {note.isFavorite ? (
                                  <Star
                                    className="h-3 w-3 shrink-0 fill-amber-400/90 text-amber-400/90"
                                    aria-label="Starred"
                                  />
                                ) : null}
                              </div>
                              {!isRenaming ? (
                                <button
                                  type="button"
                                  onClick={(e) => openNoteMenuAt(e, note)}
                                  aria-label={`Actions for ${displayTitle}`}
                                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-background/60 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 cursor-pointer"
                                >
                                  <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              ) : null}
                            </div>

                            {isRenaming ? (
                              <input
                                type="text"
                                value={renamingNote.value}
                                onChange={(e) =>
                                  setRenamingNote({
                                    id: note.id,
                                    value: e.target.value,
                                  })
                                }
                                onClick={(e) => e.stopPropagation()}
                                onBlur={() => void commitRenameNote()}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    void commitRenameNote();
                                  } else if (e.key === 'Escape') {
                                    e.preventDefault();
                                    setRenamingNote(null);
                                  }
                                }}
                                autoFocus
                                aria-label="Rename note"
                                className="h-6 w-full rounded border border-ring bg-background px-1.5 text-sm text-foreground focus:outline-none"
                              />
                            ) : (
                              <div className="min-w-0">
                                <p
                                  title={displayTitle}
                                  className="truncate text-sm font-medium text-foreground"
                                >
                                  {displayTitle}
                                </p>
                                <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                                  {formatModifiedDate(note.updatedAt)}
                                </p>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card/50 [.forest_&]:divide-[#1E2623] [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]">
                      {visibleNotes.map((note) => {
                        const typeInfo = getNoteFileTypeInfo(note);
                        const isRenaming = renamingNote?.id === note.id;
                        const displayTitle = note.title || 'Untitled Note';
                        return (
                          <div
                            key={note.id}
                            role={isRenaming ? undefined : 'button'}
                            tabIndex={isRenaming ? -1 : 0}
                            draggable={!isRenaming}
                            onDragStart={(e) => handleNoteDragStart(e, note)}
                            onClick={() => {
                              if (!isRenaming) void handleOpenNote(note.id);
                            }}
                            onKeyDown={(e) => {
                              if (isRenaming) return;
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                void handleOpenNote(note.id);
                              }
                            }}
                            onContextMenu={(e) => {
                              if (!isRenaming) openNoteMenuAt(e, note);
                            }}
                            className={cn(
                              'group flex min-w-0 items-center justify-between gap-3 px-3 py-2 transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring [.forest_&]:hover:bg-[#161E1B]',
                              !isRenaming && 'cursor-pointer',
                            )}
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-2.5">
                              <NoteFileIcon
                                info={typeInfo}
                                className="text-muted-foreground"
                              />
                              {isRenaming ? (
                                <input
                                  type="text"
                                  value={renamingNote.value}
                                  onChange={(e) =>
                                    setRenamingNote({
                                      id: note.id,
                                      value: e.target.value,
                                    })
                                  }
                                  onClick={(e) => e.stopPropagation()}
                                  onBlur={() => void commitRenameNote()}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      void commitRenameNote();
                                    } else if (e.key === 'Escape') {
                                      e.preventDefault();
                                      setRenamingNote(null);
                                    }
                                  }}
                                  autoFocus
                                  aria-label="Rename note"
                                  className="h-6 min-w-0 flex-1 rounded border border-ring bg-background px-1.5 text-sm text-foreground focus:outline-none"
                                />
                              ) : (
                                <span
                                  title={displayTitle}
                                  className="truncate text-sm font-medium text-foreground"
                                >
                                  {displayTitle}
                                </span>
                              )}
                              {note.isFavorite ? (
                                <Star
                                  className="h-3 w-3 shrink-0 fill-amber-400/90 text-amber-400/90"
                                  aria-label="Starred"
                                />
                              ) : null}
                            </div>

                            <div className="flex shrink-0 items-center gap-3">
                              <span className="hidden rounded border border-border/80 bg-muted/50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground sm:inline">
                                {typeInfo.badge}
                              </span>
                              <span className="hidden w-16 text-right text-xs text-muted-foreground/80 md:inline">
                                {formatModifiedDate(note.updatedAt)}
                              </span>
                              {!isRenaming ? (
                                <button
                                  type="button"
                                  onClick={(e) => openNoteMenuAt(e, note)}
                                  aria-label={`Actions for ${displayTitle}`}
                                  className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-background/60 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 cursor-pointer"
                                >
                                  <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              ) : null}

              {/* Local Files Section (Hybrid Storage) */}
              <LocalAssetGridSection
                assets={visibleLocalAssets}
                viewMode={folderExplorerViewMode}
                renamingAsset={renamingAsset}
                onChangeRenameValue={(value) =>
                  setRenamingAsset((prev) => (prev ? { ...prev, value } : null))
                }
                onCommitRename={() => void commitRenameAsset()}
                onCancelRename={() => setRenamingAsset(null)}
                onOpenViewer={setPreviewAsset}
                onOpenContextMenu={(event, asset) => {
                  event.preventDefault();
                  event.stopPropagation();
                  const rect = event.currentTarget.getBoundingClientRect();
                  const isClick = event.type === 'click';
                  setAssetMenu({
                    asset,
                    x: isClick ? rect.left : event.clientX,
                    y: isClick ? rect.bottom + 4 : event.clientY,
                  });
                }}
              />
            </>
          )}
        </div>
      </div>

      {/* Note Context Menu (reused from sidebar) */}
      <NoteContextMenu
        menu={noteContextMenu}
        folders={folders}
        onClose={() => setNoteContextMenu(null)}
        onOpenInSplitView={
          compact
            ? undefined
            : (note) => {
                void onBeforeSelectNote().then(() => openInSplitView(note.id));
              }
        }
        onRename={(note) =>
          setRenamingNote({ id: note.id, value: note.title })
        }
        onToggleFavorite={(note) => toggleFavorite(note.id)}
        onMoveToFolder={(note, folderId) => moveNote(note.id, folderId)}
        onDuplicate={(note) =>
          onBeforeSelectNote().then(() => duplicateNote(note.id))
        }
        onDelete={(note) => deleteNote(note.id)}
      />

      {/* Folder Context Menu */}
      {folderMenu
        ? createPortal(
            <div
              ref={folderMenuRef}
              role="menu"
              aria-label={`Actions for ${folderMenu.folder.name}`}
              data-testid="explorer-folder-context-menu"
              style={{
                left: `${folderMenuCoords.left}px`,
                top: `${folderMenuCoords.top}px`,
              }}
              onContextMenu={(e) => e.preventDefault()}
              className="fixed z-[90] w-56 rounded-lg border border-[#1E2623] bg-[#0D1210] p-1.5 text-[13px] text-[#E4E8E6] shadow-[0_12px_32px_rgba(0,0,0,0.55)] select-none"
            >
              <div className="space-y-0.5">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const id = folderMenu.folder.id;
                    setFolderMenu(null);
                    setCurrentFolderId(id);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left hover:bg-white/[0.06] cursor-pointer"
                >
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
                  <span>Open</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const id = folderMenu.folder.id;
                    setFolderMenu(null);
                    void handleCreateNoteHere({ title: 'Untitled Note' }, id);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left hover:bg-white/[0.06] cursor-pointer"
                >
                  <FilePlus2 className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
                  <span>New note here</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const id = folderMenu.folder.id;
                    setFolderMenu(null);
                    setCurrentFolderId(id);
                    setCreatingFolder(true);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left hover:bg-white/[0.06] cursor-pointer"
                >
                  <FolderPlus className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
                  <span>New subfolder</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const target = folderMenu.folder;
                    setFolderMenu(null);
                    setRenamingFolder({ id: target.id, value: target.name });
                  }}
                  className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left hover:bg-white/[0.06] cursor-pointer"
                >
                  <Pencil className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
                  <span>Rename</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const id = folderMenu.folder.id;
                    const nextIsolated = isolatedFolderId === id ? null : id;
                    setFolderMenu(null);
                    setIsolatedFolderId(nextIsolated);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left hover:bg-white/[0.06] cursor-pointer"
                >
                  <FolderSearch className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
                  <span>
                    {isolatedFolderId === folderMenu.folder.id
                      ? 'Unfocus in sidebar'
                      : 'Focus in sidebar'}
                  </span>
                </button>
                <div className="my-1 border-t border-white/[0.08]" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const target = folderMenu.folder;
                    setFolderMenu(null);
                    setFolderToDelete(target);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Delete folder</span>
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}

      {/* Reused Delete Folder confirmation dialog */}
      <DeleteFolderDialog
        folder={folderToDelete}
        onClose={() => setFolderToDelete(null)}
        onConfirm={handleConfirmDeleteFolder}
      />

      {/* Local asset context menu */}
      <LocalAssetContextMenu
        menu={assetMenu}
        folders={folders}
        onClose={() => setAssetMenu(null)}
        onPreview={setPreviewAsset}
        onOpenExternal={(asset) =>
          openLocalAssetExternal(asset.id).catch((err) =>
            showTransientStatus(
              err instanceof Error ? err.message : 'Unable to open file.',
            ),
          )
        }
        onRename={(asset) =>
          setRenamingAsset({ id: asset.id, value: asset.fileName })
        }
        onMoveToFolder={(asset, folderId) =>
          moveLocalAssetToFolder(asset.id, folderId)
        }
        onCopyLink={(asset) => {
          void navigator.clipboard
            ?.writeText(`nexus-asset://${asset.id}`)
            .then(() => showTransientStatus(`Copied nexus-asset://${asset.id}`))
            .catch(() => undefined);
        }}
        onRelink={(asset) => relinkLocalAsset(asset.id)}
        onDelete={(asset) => deleteLocalAsset(asset.id, true)}
      />

      {/* Integrated local asset viewer modal (lazy-loaded PDF viewer inside) */}
      <LocalAssetViewerModal
        asset={previewAsset}
        onClose={() => setPreviewAsset(null)}
      />
    </div>
  );
}
