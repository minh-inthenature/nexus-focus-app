import { liveQuery } from 'dexie';
import { db } from '@/services/storage/db';
import { isLocalWorkspaceActive } from '@/stores/useWorkspaceStore';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  buildFolderPathMap,
  createFolder as repoCreateFolder,
  createNote as repoCreateNote,
  deleteFolder as repoDeleteFolder,
  deleteNote as repoDeleteNote,
  disambiguateWikiLink as repoDisambiguateWikiLink,
  getBacklinks,
  getOrCreateDailyNote as repoGetOrCreateDailyNote,
  importMarkdownFiles,
  listFolders,
  listNotes,
  listTagsAndMappings,
  moveNote as repoMoveNote,
  renameFolder as repoRenameFolder,
  renameNote as repoRenameNote,
  toggleFavoriteNote as repoToggleFavoriteNote,
  updateNoteContent as repoUpdateNoteContent,
  updateNoteLanguage as repoUpdateNoteLanguage,
  type CodeLanguage,
  type CreateNoteInput,
  type DeleteFolderMode,
  type FolderRecord,
  type ImportResult,
  type NoteRecord,
  type TagWithCount,
} from '@/services';

import type {
  FolderExplorerSortBy,
  FolderExplorerSortDir,
  FolderExplorerViewMode,
} from '@/features/notes/utils/folderExplorer';

export type SaveStatus = 'saved' | 'saving' | 'unsaved' | 'error';
export type EditorMode = 'edit' | 'preview';
export type EditorPane = 'left' | 'right';

export interface WikiLinkResolution {
  readonly exactMatch: NoteRecord | null;
  readonly ambiguousMatches: readonly NoteRecord[];
}

const FOLDER_FILTER_STORAGE_KEY = 'nexus_vault_folder_filter';
export const ISOLATED_FOLDER_STORAGE_KEY = 'nexus_vault_isolated_folder_id';
export const CURRENT_FOLDER_STORAGE_KEY = 'nexus_vault_current_folder_id';
export const QUICK_NOTE_UNCATEGORIZED_SENTINEL = '__uncategorized__';

function loadFolderSelection(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage.getItem(key) || null;
  } catch {
    return null;
  }
}

function saveFolderSelection(key: string, folderId: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (folderId) {
      window.sessionStorage.setItem(key, folderId);
    } else {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

function collectFolderAndAncestors(
  folders: readonly FolderRecord[],
  folderId: string,
): string[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const ids: string[] = [];
  const seen = new Set<string>();
  let cursor = byId.get(folderId);
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    ids.push(cursor.id);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  return ids;
}

export interface TargetFolderResolutionState {
  readonly isolatedFolderId: string | null;
  readonly selectedFolderFilterId: string | null;
  readonly currentFolderId?: string | null;
  readonly activeNoteId: string | null;
  readonly secondaryNoteId: string | null;
  readonly splitViewOpen: boolean;
  readonly activePane: EditorPane;
  readonly notes: readonly NoteRecord[];
  readonly folders: readonly FolderRecord[];
}

/**
 * Resolves the target folder for a new note in strict priority order:
 * 1. Currently isolated folder in the Vault sidebar (`isolatedFolderId`)
 * 2. Active folder filter dropdown (`selectedFolderFilterId`)
 * 3. Folder of the currently open note (`activeNote?.folderId`)
 * 4. Active folder in the visual folder explorer (`currentFolderId`)
 * 5. `null` (`Uncategorized`)
 */
export function resolveTargetFolderId(
  state: TargetFolderResolutionState,
): string | null {
  const folderExists = (id: string | null | undefined): id is string =>
    Boolean(id && state.folders.some((f) => f.id === id));

  if (folderExists(state.isolatedFolderId)) {
    return state.isolatedFolderId;
  }
  if (folderExists(state.selectedFolderFilterId)) {
    return state.selectedFolderFilterId;
  }

  const currentNoteId =
    state.splitViewOpen && state.activePane === 'right' && state.secondaryNoteId
      ? state.secondaryNoteId
      : state.activeNoteId;
  if (currentNoteId) {
    const activeNote = state.notes.find((n) => n.id === currentNoteId);
    if (folderExists(activeNote?.folderId)) {
      return activeNote.folderId;
    }
  }

  if (folderExists(state.currentFolderId)) {
    return state.currentFolderId;
  }

  return null;
}

interface NotesStoreState {
  notes: NoteRecord[];
  folders: FolderRecord[];
  tags: TagWithCount[];
  noteTagsMap: Map<string, string[]>;
  activeNoteId: string | null;
  splitViewOpen: boolean;
  secondaryNoteId: string | null;
  activePane: EditorPane;
  backlinks: NoteRecord[];
  saveStatus: SaveStatus;
  saveError: string | null;
  editorMode: EditorMode;
  isFullscreen: boolean;
  explorerCollapsed: boolean;
  mobileExplorerOpen: boolean;
  metadataPanelCollapsed: boolean;
  expandedFolderIds: string[];
  isolatedFolderId: string | null;
  currentFolderId: string | null;
  folderExplorerViewMode: FolderExplorerViewMode;
  folderExplorerSortBy: FolderExplorerSortBy;
  folderExplorerSortDir: FolderExplorerSortDir;
  searchQuery: string;
  selectedTag: string | null;
  selectedFolderFilterId: string | null;
  defaultQuickNoteFolderId: string | null;
  lastQuickNoteFolderId: string | null;
  initialized: boolean;
  loading: boolean;

  initialize: (force?: boolean) => Promise<void>;
  refreshVault: () => Promise<void>;
  setActiveNoteId: (noteId: string | null) => Promise<void>;
  setActivePane: (pane: EditorPane) => void;
  openInSplitView: (noteId: string) => void;
  toggleSplitView: () => void;
  closePane: (pane: EditorPane) => void;
  openNoteInActivePane: (noteId: string) => Promise<void>;
  setSaveStatus: (status: SaveStatus, error?: string | null) => void;
  setEditorMode: (mode: EditorMode) => void;
  toggleEditorMode: () => void;
  setFullscreen: (fullscreen: boolean) => void;
  toggleFullscreen: () => void;
  toggleExplorer: () => void;
  setExplorerCollapsed: (collapsed: boolean) => void;
  toggleMobileExplorer: () => void;
  setMobileExplorerOpen: (open: boolean) => void;
  toggleMetadataPanel: () => void;
  setMetadataPanelCollapsed: (collapsed: boolean) => void;
  toggleFolderExpanded: (folderId: string) => void;
  expandFolder: (folderId: string) => void;
  setIsolatedFolderId: (folderId: string | null) => void;
  setCurrentFolderId: (folderId: string | null) => void;
  setFolderExplorerViewMode: (mode: FolderExplorerViewMode) => void;
  setFolderExplorerSort: (
    sortBy: FolderExplorerSortBy,
    sortDir?: FolderExplorerSortDir,
  ) => void;
  getCurrentTargetFolderId: () => string | null;
  setSearchQuery: (query: string) => void;
  setSelectedTag: (tag: string | null) => void;
  setSelectedFolderFilterId: (folderId: string | null) => void;
  setDefaultQuickNoteFolderId: (folderId: string | null) => void;
  setLastQuickNoteFolderId: (folderId: string | null) => void;

  createNote: (input?: CreateNoteInput) => Promise<NoteRecord>;
  saveNoteContent: (noteId: string, content: string, expectedContent?: string) => Promise<NoteRecord>;
  renameNote: (noteId: string, newTitle: string, expectedTitle?: string) => Promise<NoteRecord>;
  updateNoteLanguage: (noteId: string, language: CodeLanguage) => Promise<NoteRecord>;
  moveNote: (noteId: string, folderId: string | null) => Promise<NoteRecord>;
  toggleFavorite: (noteId: string) => Promise<NoteRecord>;
  duplicateNote: (noteId: string) => Promise<NoteRecord>;
  deleteNote: (noteId: string) => Promise<void>;

  createFolder: (name: string, parentId?: string | null) => Promise<FolderRecord>;
  renameFolder: (folderId: string, newName: string) => Promise<FolderRecord>;
  deleteFolder: (folderId: string, mode: DeleteFolderMode) => Promise<void>;

  openDailyNote: (dateStr?: string) => Promise<NoteRecord>;
  disambiguateLink: (
    sourceNoteId: string,
    oldTargetText: string,
    targetNoteId: string,
  ) => Promise<NoteRecord>;
  importFiles: (files: FileList | readonly File[]) => Promise<ImportResult>;
  resolveWikiLinkTargets: (targetText: string) => WikiLinkResolution;
}

const NOTES_UI_STORAGE_KEY = 'nexus-notes-ui-store';
let inflightInit: Promise<void> | null = null;

export const useNotesStore = create<NotesStoreState>()(
  persist(
    (set, get) => ({
      notes: [],
      folders: [],
      tags: [],
      noteTagsMap: new Map(),
      activeNoteId: null,
      splitViewOpen: false,
      secondaryNoteId: null,
      activePane: 'left',
      backlinks: [],
      saveStatus: 'saved',
      saveError: null,
      editorMode: 'edit',
      isFullscreen: false,
      explorerCollapsed: false,
      mobileExplorerOpen: false,
      metadataPanelCollapsed: false,
      expandedFolderIds: [],
      isolatedFolderId: loadFolderSelection(ISOLATED_FOLDER_STORAGE_KEY),
      currentFolderId:
        loadFolderSelection(CURRENT_FOLDER_STORAGE_KEY) ??
        loadFolderSelection(ISOLATED_FOLDER_STORAGE_KEY),
      folderExplorerViewMode: 'grid',
      folderExplorerSortBy: 'name',
      folderExplorerSortDir: 'asc',
      searchQuery: '',
      selectedTag: null,
      selectedFolderFilterId: loadFolderSelection(FOLDER_FILTER_STORAGE_KEY),
      defaultQuickNoteFolderId: null,
      lastQuickNoteFolderId: null,
      initialized: false,
      loading: false,

      initialize: async (force = false) => {
        if (get().initialized && !force) return;
        if (inflightInit && !force) return inflightInit;

        set({ loading: !get().initialized });
        inflightInit = (async () => {
          try {
            await get().refreshVault();
            set({ initialized: true, loading: false });
          } catch (error) {
            set({
              loading: false,
              saveError:
                error instanceof Error
                  ? error.message
                  : 'Failed to load notes database.',
            });
          } finally {
            inflightInit = null;
          }
        })();

        return inflightInit;
      },

      refreshVault: async () => {
        applyVault(await readVault());
      },

      setActiveNoteId: async (noteId) => {
        set({
          activeNoteId: noteId,
          backlinks: [],
          mobileExplorerOpen: false,
        });
        await refreshBacklinks();
      },

      setActivePane: (pane) => set({ activePane: pane }),

      openInSplitView: (noteId) => {
        const { activeNoteId } = get();
        set({
          activeNoteId: activeNoteId ?? noteId,
          splitViewOpen: true,
          secondaryNoteId: noteId,
          activePane: 'right',
          mobileExplorerOpen: false,
        });
      },

      toggleSplitView: () => {
        const { splitViewOpen, activeNoteId } = get();
        if (splitViewOpen) {
          set({
            splitViewOpen: false,
            secondaryNoteId: null,
            activePane: 'left',
          });
        } else if (activeNoteId) {
          set({
            splitViewOpen: true,
            secondaryNoteId: activeNoteId,
            activePane: 'right',
          });
        }
      },

      closePane: (pane) => {
        const { secondaryNoteId } = get();
        if (pane === 'left' && secondaryNoteId) {
          set({
            activeNoteId: secondaryNoteId,
            splitViewOpen: false,
            secondaryNoteId: null,
            activePane: 'left',
          });
        } else {
          set({
            splitViewOpen: false,
            secondaryNoteId: null,
            activePane: 'left',
          });
        }
      },

      openNoteInActivePane: async (noteId) => {
        const { splitViewOpen, activePane } = get();
        if (splitViewOpen && activePane === 'right') {
          set({
            secondaryNoteId: noteId,
            mobileExplorerOpen: false,
          });
          return;
        }
        await get().setActiveNoteId(noteId);
      },

      setSaveStatus: (status, error = null) =>
        set({ saveStatus: status, saveError: error }),

      setEditorMode: (mode) => set({ editorMode: mode }),

      toggleEditorMode: () =>
        set((state) => ({
          editorMode: state.editorMode === 'edit' ? 'preview' : 'edit',
        })),

      setFullscreen: (fullscreen) => set({ isFullscreen: fullscreen }),

      toggleFullscreen: () =>
        set((state) => ({ isFullscreen: !state.isFullscreen })),

      toggleExplorer: () =>
        set((state) => ({ explorerCollapsed: !state.explorerCollapsed })),

      setExplorerCollapsed: (collapsed) => set({ explorerCollapsed: collapsed }),

      toggleMobileExplorer: () =>
        set((state) => ({ mobileExplorerOpen: !state.mobileExplorerOpen })),

      setMobileExplorerOpen: (open) => set({ mobileExplorerOpen: open }),

      toggleMetadataPanel: () =>
        set((state) => ({
          metadataPanelCollapsed: !state.metadataPanelCollapsed,
        })),

      setMetadataPanelCollapsed: (collapsed) =>
        set({ metadataPanelCollapsed: collapsed }),

      toggleFolderExpanded: (folderId) =>
        set((state) => ({
          expandedFolderIds: state.expandedFolderIds.includes(folderId)
            ? state.expandedFolderIds.filter((id) => id !== folderId)
            : [...state.expandedFolderIds, folderId],
        })),

      expandFolder: (folderId) =>
        set((state) => {
          const toAdd = collectFolderAndAncestors(state.folders, folderId);
          const merged = new Set([...state.expandedFolderIds, folderId, ...toAdd]);
          return merged.size === state.expandedFolderIds.length
            ? state
            : { expandedFolderIds: Array.from(merged) };
        }),

      setIsolatedFolderId: (folderId) => {
        saveFolderSelection(ISOLATED_FOLDER_STORAGE_KEY, folderId);
        saveFolderSelection(CURRENT_FOLDER_STORAGE_KEY, folderId);
        set((state) => {
          if (!folderId) {
            return { isolatedFolderId: null, currentFolderId: null };
          }
          const toAdd = collectFolderAndAncestors(state.folders, folderId);
          const merged = new Set([...state.expandedFolderIds, folderId, ...toAdd]);
          return {
            isolatedFolderId: folderId,
            currentFolderId: folderId,
            expandedFolderIds: Array.from(merged),
          };
        });
      },

      setCurrentFolderId: (folderId) => {
        saveFolderSelection(CURRENT_FOLDER_STORAGE_KEY, folderId);
        set((state) => {
          if (!folderId) {
            return { currentFolderId: null };
          }
          const toAdd = collectFolderAndAncestors(state.folders, folderId);
          const merged = new Set([...state.expandedFolderIds, folderId, ...toAdd]);
          return {
            currentFolderId: folderId,
            expandedFolderIds: Array.from(merged),
          };
        });
      },

      setFolderExplorerViewMode: (mode) => set({ folderExplorerViewMode: mode }),

      setFolderExplorerSort: (sortBy, sortDir) =>
        set((state) => {
          if (sortDir) {
            return {
              folderExplorerSortBy: sortBy,
              folderExplorerSortDir: sortDir,
            };
          }
          if (state.folderExplorerSortBy === sortBy) {
            return {
              folderExplorerSortDir:
                state.folderExplorerSortDir === 'asc' ? 'desc' : 'asc',
            };
          }
          return {
            folderExplorerSortBy: sortBy,
            folderExplorerSortDir: sortBy === 'modified' ? 'desc' : 'asc',
          };
        }),

      getCurrentTargetFolderId: () => resolveTargetFolderId(get()),

      setSearchQuery: (query) => set({ searchQuery: query }),

      setSelectedTag: (tag) => set({ selectedTag: tag }),

      setSelectedFolderFilterId: (folderId) => {
        saveFolderSelection(FOLDER_FILTER_STORAGE_KEY, folderId);
        set({ selectedFolderFilterId: folderId });
      },

      setDefaultQuickNoteFolderId: (folderId) =>
        set({ defaultQuickNoteFolderId: folderId }),

      setLastQuickNoteFolderId: (folderId) =>
        set({ lastQuickNoteFolderId: folderId }),

      createNote: async (input) => {
        const resolvedFolderId =
          input?.folderId !== undefined
            ? input.folderId
            : get().getCurrentTargetFolderId();
        const created = await repoCreateNote({
          ...input,
          folderId: resolvedFolderId,
        });
        if (created.folderId) {
          get().expandFolder(created.folderId);
        }
        await get().refreshVault();
        const backlinks = await getBacklinks(created.id);
        set({
          activeNoteId: created.id,
          backlinks,
          mobileExplorerOpen: false,
        });
        return created;
      },

      saveNoteContent: async (noteId, content, expectedContent) => {
        set({ saveStatus: 'saving', saveError: null });
        try {
          const updated = await repoUpdateNoteContent(noteId, content, expectedContent);
          if (isLocalWorkspaceActive()) {
            await get().refreshVault();
          } else {
            // Dexie liveQuery refreshes vault metadata asynchronously; patch in-place
            // to avoid a double full-vault read on every autosave.
            set((state) => ({
              notes: state.notes.map((n) => (n.id === updated.id ? updated : n)),
            }));
          }
          set({ saveStatus: 'saved', saveError: null });
          return updated;
        } catch (error) {
          const message =
            error instanceof Error
              ? error.message
              : 'Failed to save note to IndexedDB.';
          set({ saveStatus: 'error', saveError: message });
          throw error;
        }
      },

      renameNote: async (noteId, newTitle, expectedTitle) => {
        const updated = await repoRenameNote(noteId, newTitle, expectedTitle);
        await get().refreshVault();
        return updated;
      },

      updateNoteLanguage: async (noteId, language) => {
        const updated = await repoUpdateNoteLanguage(noteId, language);
        await get().refreshVault();
        return updated;
      },

      moveNote: async (noteId, folderId) => {
        const updated = await repoMoveNote(noteId, folderId);
        if (folderId) {
          get().expandFolder(folderId);
        }
        await get().refreshVault();
        return updated;
      },

      toggleFavorite: async (noteId) => {
        const updated = await repoToggleFavoriteNote(noteId);
        await get().refreshVault();
        return updated;
      },

      duplicateNote: async (noteId) => {
        const source = get().notes.find((note) => note.id === noteId);
        if (!source) {
          throw new Error('Note not found.');
        }
        const baseTitle = source.title.trim() || 'Untitled Note';
        return get().createNote({
          title: `${baseTitle} (Copy)`,
          content: source.content,
          folderId: source.folderId,
          type: source.type,
          ...(source.language ? { language: source.language } : {}),
        });
      },

      deleteNote: async (noteId) => {
        await repoDeleteNote(noteId);
        if (get().activeNoteId === noteId) {
          set({ activeNoteId: null, backlinks: [] });
        }
        await get().refreshVault();
      },

      createFolder: async (name, parentId = null) => {
        const created = await repoCreateFolder(name, parentId);
        if (parentId) {
          get().expandFolder(parentId);
        }
        get().expandFolder(created.id);
        await get().refreshVault();
        return created;
      },

      renameFolder: async (folderId, newName) => {
        const updated = await repoRenameFolder(folderId, newName);
        await get().refreshVault();
        return updated;
      },

      deleteFolder: async (folderId, mode) => {
        await repoDeleteFolder(folderId, mode);
        await get().refreshVault();
      },

      openDailyNote: async (dateStr) => {
        const note = await repoGetOrCreateDailyNote(dateStr);
        if (note.folderId) {
          get().expandFolder(note.folderId);
        }
        await get().refreshVault();
        const backlinks = await getBacklinks(note.id);
        set({
          activeNoteId: note.id,
          backlinks,
          mobileExplorerOpen: false,
        });
        return note;
      },

      disambiguateLink: async (sourceNoteId, oldTargetText, targetNoteId) => {
        const updated = await repoDisambiguateWikiLink(
          sourceNoteId,
          oldTargetText,
          targetNoteId,
        );
        await get().refreshVault();
        return updated;
      },

      importFiles: async (files) => {
        const result = await importMarkdownFiles(files);
        await get().refreshVault();
        const firstImported = result.importedNotes[0];
        if (firstImported) {
          if (firstImported.folderId) {
            get().expandFolder(firstImported.folderId);
          }
          await get().setActiveNoteId(firstImported.id);
        }
        return result;
      },

      resolveWikiLinkTargets: (targetText) => {
        const { notes, folders } = get();
        const normalized = targetText.trim().toLowerCase();
        if (!normalized) {
          return { exactMatch: null, ambiguousMatches: [] };
        }

        const folderPathMap = buildFolderPathMap(folders);

        if (normalized.includes('/')) {
          const qualifiedMatches = notes.filter((note) => {
            const folderPath = note.folderId
              ? folderPathMap.get(note.folderId) ?? ''
              : '';
            const qualified = folderPath
              ? `${folderPath}/${note.title}`.toLowerCase()
              : note.title.toLowerCase();
            return qualified === normalized;
          });

          if (qualifiedMatches.length === 1 && qualifiedMatches[0]) {
            return { exactMatch: qualifiedMatches[0], ambiguousMatches: [] };
          }
          if (qualifiedMatches.length > 1) {
            return { exactMatch: null, ambiguousMatches: qualifiedMatches };
          }
        }

        const titleMatches = notes.filter(
          (note) => note.title.trim().toLowerCase() === normalized,
        );
        if (titleMatches.length === 1 && titleMatches[0]) {
          return { exactMatch: titleMatches[0], ambiguousMatches: [] };
        }
        if (titleMatches.length > 1) {
          return { exactMatch: null, ambiguousMatches: titleMatches };
        }

        return { exactMatch: null, ambiguousMatches: [] };
      },
    }),
    {
      name: NOTES_UI_STORAGE_KEY,
      partialize: (state) => ({
        explorerCollapsed: state.explorerCollapsed,
        metadataPanelCollapsed: state.metadataPanelCollapsed,
        expandedFolderIds: state.expandedFolderIds,
        defaultQuickNoteFolderId: state.defaultQuickNoteFolderId,
        lastQuickNoteFolderId: state.lastQuickNoteFolderId,
        folderExplorerViewMode: state.folderExplorerViewMode,
        folderExplorerSortBy: state.folderExplorerSortBy,
        folderExplorerSortDir: state.folderExplorerSortDir,
      }),
    },
  ),
);

async function readVault() {
  if (isLocalWorkspaceActive()) {
    const [notes, folders, tagData] = await Promise.all([
      listNotes(),
      listFolders(),
      listTagsAndMappings(),
    ]);
    return { notes, folders, ...tagData };
  }
  return db.transaction('r', [db.notes, db.folders, db.tags, db.note_tags], async () => {
    const [notes, folders, tagData] = await Promise.all([
      listNotes(), listFolders(), listTagsAndMappings(),
    ]);
    return { notes, folders, ...tagData };
  });
}

let backlinksRequest = 0;

async function refreshBacklinks() {
  const request = ++backlinksRequest;
  const noteId = useNotesStore.getState().activeNoteId;
  if (!noteId) return;
  const backlinks = await getBacklinks(noteId);
  if (request === backlinksRequest && noteId === useNotesStore.getState().activeNoteId) {
    useNotesStore.setState({ backlinks });
  }
}

function applyVault(snapshot: Awaited<ReturnType<typeof readVault>>) {
  const state = useNotesStore.getState();
  const { notes, folders } = snapshot;
  const isolated = state.isolatedFolderId;
  const isolatedExists = isolated !== null && folders.some((folder) => folder.id === isolated);
  if (isolated && !isolatedExists) {
    saveFolderSelection(ISOLATED_FOLDER_STORAGE_KEY, null);
  }
  const currentFolder = state.currentFolderId;
  const currentFolderExists =
    currentFolder !== null && folders.some((folder) => folder.id === currentFolder);
  if (currentFolder && !currentFolderExists) {
    saveFolderSelection(CURRENT_FOLDER_STORAGE_KEY, null);
  }
  const expanded = isolated && isolatedExists
    ? Array.from(new Set([...state.expandedFolderIds, ...collectFolderAndAncestors(folders, isolated)]))
    : state.expandedFolderIds;
  const secondaryWasRemoved = state.secondaryNoteId &&
    !notes.some((note) => note.id === state.secondaryNoteId);

  useNotesStore.setState({
    ...snapshot,
    expandedFolderIds: expanded,
    isolatedFolderId: !isolatedExists ? null : isolated,
    currentFolderId: !currentFolderExists ? null : currentFolder,
    ...(secondaryWasRemoved ? {
      secondaryNoteId: null,
      splitViewOpen: false,
      activePane: 'left',
    } : {}),
  });
  // A vault update refreshes data while the route continues to own selection.
  void refreshBacklinks().catch(reportVaultError);
}

function reportVaultError(error: unknown) {
  console.error('Could not observe the notes vault.', error);
}

export function observeNotesVault() {
  const subscription = liveQuery(readVault).subscribe({
    next: applyVault,
    error: reportVaultError,
  });
  return () => subscription.unsubscribe();
}
