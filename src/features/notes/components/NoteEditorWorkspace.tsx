import { useEditorScroll } from '../hooks/useEditorPosition';
import { useNoteSearchJump } from '../hooks/useNoteSearchJump';
import { NoteSearchPill } from './NoteSearchPill';
import { useShallow } from 'zustand/react/shallow';
import { useNoteDraft } from '../hooks/useNoteDraft';
import { NoteDraftConflict } from './NoteDraftConflict';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Check, ChevronUp, Hash, Trash2 } from 'lucide-react';
import { useCalendarStore } from '@/features/calendar/stores/useCalendarStore';
import type { CodeDiagnosticsSummary } from '@/features/notes/hooks/useCodeDiagnostics';
import { useNotesStore } from '@/features/notes/stores/useNotesStore';
import { useTasksStore } from '@/features/tasks/stores/useTasksStore';
import {
  getCanvasElementCount,
  isCanvasNote,
  replaceExcalidrawBlockAt,
} from '@/features/notes/utils/canvasNote';
import { isTextNote } from '@/features/notes/utils/textNote';
import {
  countLinesAndChars,
  extractCodeTags,
  getCodeLanguageMeta,
  getNoteLanguage,
  isCodeNote,
} from '@/features/notes/utils/codeNote';
import {
  runSqlInSandbox,
  type SqlExecutionResult,
} from '@/features/notes/utils/sqlRunner';
import {
  cancelLocalDesktopCode,
  isCompiledRunnableLanguage,
  isLocalRunnableLanguage,
  runCompiledCode,
  runLocalDesktopCode,
  type CodeExecutionResult,
} from '@/features/notes/utils/codeRunner';
import { getPlatform } from '@/platform';
import { useDesktopSettingsStore } from '@/stores/useDesktopSettingsStore';
import {
  countWordsAndChars,
  extractAttachmentIds,
  extractTags,
} from '@/features/notes/utils/markdown';
import {
  attachmentService,
  exportNoteAsMarkdown,
  type AttachmentRecord,
  type NoteRecord,
} from '@/services';
import { localForceSaveNoteContent } from '@/services/storage/localWorkspace.repository';
import { useAuthStore } from '@/stores/useAuthStore';
import { useDriveStore } from '@/stores/useDriveStore';
import { useLocalAssetsStore } from '@/stores/useLocalAssetsStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { cn } from '@/utils/cn';
import { BacklinksPanel } from './BacklinksPanel';
import { TextNoteEditor } from './TextNoteEditor';
import type { CodeNoteEditorHandle } from './CodeNoteEditor';
import { CodeToolbar } from './CodeToolbar';
import { DriveConflictDialog } from './DriveConflictDialog';
import { DrivePanelDialog } from './DrivePanelDialog';
import { DuplicateLinkDialog } from './DuplicateLinkDialog';
import { EditorToolbar } from './EditorToolbar';
import { LinkedEventsPanel } from './LinkedEventsPanel';
import { LinkedTasksPanel } from './LinkedTasksPanel';
import { MarkdownEditor, type MarkdownEditorHandle } from './MarkdownEditor';
import { MarkdownPreview } from './MarkdownPreview';
import { NoteTopBar } from './NoteTopBar';
import { SqlOutputPanel } from './SqlOutputPanel';
import { CodeOutputPanel } from './CodeOutputPanel';

const LazyCodeNoteEditor = lazy(() =>
  import('./CodeNoteEditor').then((m) => ({ default: m.CodeNoteEditor })),
);

const LazyCanvasNoteEditor = lazy(() =>
  import('./CanvasNoteEditor').then((m) => ({ default: m.CanvasNoteEditor })),
);

const LazyExcalidrawModal = lazy(() =>
  import('./ExcalidrawModal').then((m) => ({ default: m.ExcalidrawModal })),
);

const INITIAL_DIAGNOSTICS: CodeDiagnosticsSummary = {
  diagnostics: [],
  errorCount: 0,
  warningCount: 0,
  status: 'ok',
  source: 'local',
};

type EditingDiagramState =
  | {
      readonly mode: 'edit';
      readonly from: number;
      readonly to: number;
      readonly rawJson: string;
    }
  | {
      readonly mode: 'preview';
      readonly blockIndex: number;
      readonly rawJson: string;
    };

export interface NoteEditorWorkspaceProps {
  note: NoteRecord;
  flushSignalRef: React.MutableRefObject<(() => Promise<void>) | null>;
  pane?: 'left' | 'right';
  initialEditorMode?: 'edit' | 'preview';
  splitViewOpen?: boolean;
  onToggleSplitView?: () => void;
  onClosePane?: () => void;
  onBackToFolder?: () => void;
}

const AUTOSAVE_DEBOUNCE_MS = 450;
const CANVAS_AUTOSAVE_DEBOUNCE_MS = 800;

/**
 * Orchestrates the active note editor/preview experience, debounced IndexedDB
 * autosave, attachment management, tag strip, and backlinks traversal.
 */
export function NoteEditorWorkspace({
  note,
  flushSignalRef,
  pane = 'left',
  initialEditorMode,
  splitViewOpen = false,
  onToggleSplitView,
  onClosePane,
  onBackToFolder,
}: NoteEditorWorkspaceProps) {
  const {
    notes,
    folders,
    backlinks,
    editorMode: storeEditorMode,
    isFullscreen,
    explorerCollapsed,
    mobileExplorerOpen,
    metadataPanelCollapsed,
    setEditorMode: setStoreEditorMode,
    toggleEditorMode: toggleStoreEditorMode,
    toggleFullscreen,
    toggleExplorer,
    toggleMobileExplorer,
    toggleMetadataPanel,
    updateNoteLanguage,
    moveNote,
    toggleFavorite,
    deleteNote,
    createNote,
    setActiveNoteId,
    setSelectedTag,
    openDailyNote,
    disambiguateLink,
    resolveWikiLinkTargets,
  } = useNotesStore(useShallow((state) => ({
    notes: state.notes,
    folders: state.folders,
    backlinks: state.backlinks,
    editorMode: state.editorMode,
    isFullscreen: state.isFullscreen,
    explorerCollapsed: state.explorerCollapsed,
    mobileExplorerOpen: state.mobileExplorerOpen,
    metadataPanelCollapsed: state.metadataPanelCollapsed,
    setEditorMode: state.setEditorMode,
    toggleEditorMode: state.toggleEditorMode,
    toggleFullscreen: state.toggleFullscreen,
    toggleExplorer: state.toggleExplorer,
    toggleMobileExplorer: state.toggleMobileExplorer,
    toggleMetadataPanel: state.toggleMetadataPanel,
    updateNoteLanguage: state.updateNoteLanguage,
    moveNote: state.moveNote,
    toggleFavorite: state.toggleFavorite,
    deleteNote: state.deleteNote,
    createNote: state.createNote,
    setActiveNoteId: state.setActiveNoteId,
    setSelectedTag: state.setSelectedTag,
    openDailyNote: state.openDailyNote,
    disambiguateLink: state.disambiguateLink,
    resolveWikiLinkTargets: state.resolveWikiLinkTargets,
  })));

  const [noteAttachments, setNoteAttachments] = useState<AttachmentRecord[]>(
    [],
  );
  const [drivePanelOpen, setDrivePanelOpen] = useState(false);
  const [codeDiagnostics, setCodeDiagnostics] = useState<CodeDiagnosticsSummary>(
    INITIAL_DIAGNOSTICS,
  );
  const [sqlRunning, setSqlRunning] = useState(false);
  const [sqlResult, setSqlResult] = useState<SqlExecutionResult | null>(null);
  const [codeRunning, setCodeRunning] = useState(false);
  const [codeResult, setCodeResult] = useState<CodeExecutionResult | null>(null);
  const [codeStdin, setCodeStdin] = useState('');
  const [editingDiagram, setEditingDiagram] =
    useState<EditingDiagramState | null>(null);
  const [ambiguousLink, setAmbiguousLink] = useState<{
    targetTitle: string;
    candidates: readonly NoteRecord[];
  } | null>(null);
  const [markdownHistoryState, setMarkdownHistoryState] = useState<{
    canUndo: boolean;
    canRedo: boolean;
  }>({ canUndo: false, canRedo: false });

  const [localEditorMode, setLocalEditorMode] = useState<'edit' | 'preview'>(
    () => initialEditorMode ?? storeEditorMode,
  );
  const editorMode = splitViewOpen ? localEditorMode : storeEditorMode;
  const setEditorMode = useCallback(
    (mode: 'edit' | 'preview') => {
      setLocalEditorMode(mode);
      if (!splitViewOpen) {
        setStoreEditorMode(mode);
      }
    },
    [splitViewOpen, setStoreEditorMode],
  );
  const toggleEditorMode = useCallback(() => {
    if (splitViewOpen) {
      setLocalEditorMode((prev) => (prev === 'edit' ? 'preview' : 'edit'));
    } else {
      setLocalEditorMode(storeEditorMode === 'edit' ? 'preview' : 'edit');
      toggleStoreEditorMode();
    }
  }, [splitViewOpen, storeEditorMode, toggleStoreEditorMode]);

  const authSession = useAuthStore((state) => state.session);
  const externalConflict = useWorkspaceStore((state) => state.externalConflict);
  const setExternalConflict = useWorkspaceStore(
    (state) => state.setExternalConflict,
  );
  const activeExternalConflict =
    externalConflict && externalConflict.noteId === note.id
      ? externalConflict
      : null;
  const createTask = useTasksStore((state) => state.createTask);
  const [taskToast, setTaskToast] = useState<string | null>(null);
  const taskToastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (taskToastTimerRef.current !== null) {
        window.clearTimeout(taskToastTimerRef.current);
      }
    };
  }, []);

  const handleCreateTaskFromSelection = useCallback(
    async (selectedText: string) => {
      const normalized = selectedText.replace(/\s+/g, ' ').trim().slice(0, 180);
      if (!normalized) return;
      await createTask({
        title: normalized,
        linkedNoteIds: [note.id],
      });
      setTaskToast('Task created & linked to note');
      if (taskToastTimerRef.current !== null) {
        window.clearTimeout(taskToastTimerRef.current);
      }
      taskToastTimerRef.current = window.setTimeout(() => {
        taskToastTimerRef.current = null;
        setTaskToast(null);
      }, 2600);
    },
    [createTask, note.id],
  );
  const driveConnection = useDriveStore((state) => state.connection);
  const pendingConflict = useDriveStore((state) => state.pendingConflict);
  const driveBusy = useDriveStore((state) => state.busyAction);
  const clearDriveConflict = useDriveStore((state) => state.clearConflict);
  const uploadOrUpdateLocalNote = useDriveStore(
    (state) => state.uploadOrUpdateLocalNote,
  );

  const editorRef = useRef<MarkdownEditorHandle | null>(null);
  const codeEditorRef = useRef<CodeNoteEditorHandle | null>(null);
  const diagramFlushTimerRef = useRef<number | null>(null);
  const positionKey = `${note.id}:${pane}`;
  const scrollRef = useEditorScroll(positionKey);
  const canvasMode = isCanvasNote(note);
  const draft = useNoteDraft(note, pane, canvasMode ? CANVAS_AUTOSAVE_DEBOUNCE_MS : AUTOSAVE_DEBOUNCE_MS);
  const {
    content: draftContent,
    status: saveStatus,
    error: saveError,
    change: handleEditorChange,
    flush: flushPendingSave,
  } = draft;

  useEffect(() => {
    flushSignalRef.current = flushPendingSave;
    return () => {
      if (flushSignalRef.current === flushPendingSave) flushSignalRef.current = null;
      if (diagramFlushTimerRef.current !== null) {
        window.clearTimeout(diagramFlushTimerRef.current);
      }
    };
  }, [flushPendingSave, flushSignalRef]);

  // Load owned attachments for unused-attachment cleanup guard
  const refreshAttachments = useCallback(async () => {
    const list = await attachmentService.listAttachmentsForNote(note.id);
    setNoteAttachments(list);
  }, [note.id]);

  useEffect(() => {
    void refreshAttachments();
  }, [refreshAttachments]);

  const codeMode = !canvasMode && isCodeNote(note);
  const textMode = !canvasMode && !codeMode && isTextNote(note);
  const searchJump = useNoteSearchJump(
    pane === 'left' && !canvasMode,
    codeMode ? 'code' : textMode ? 'text' : editorMode,
  );
  const codeLanguage = getNoteLanguage(note);
  const codeLangMeta = useMemo(
    () => getCodeLanguageMeta(codeLanguage),
    [codeLanguage],
  );

  useEffect(() => {
    setSqlResult(null);
    setCodeResult(null);
  }, [note.id, codeLanguage]);

  useEffect(() => {
    setCodeStdin('');
  }, [note.id]);

  const localCodeExecutionEnabled = useDesktopSettingsStore(
    (s) => s.localCodeExecutionEnabled,
  );
  const activeRunIdRef = useRef<string | null>(null);
  const isDesktopRuntime = getPlatform().runtime.isDesktop;

  const canRunCurrentCode =
    codeLanguage === 'sql' ||
    (isDesktopRuntime && localCodeExecutionEnabled
      ? isLocalRunnableLanguage(codeLanguage)
      : isCompiledRunnableLanguage(codeLanguage));

  const handleRunCode = useCallback(async () => {
    if (codeLanguage === 'sql') {
      if (sqlRunning) return;
      setSqlRunning(true);
      try {
        const res = await runSqlInSandbox(draftContent);
        setSqlResult(res);
      } finally {
        setSqlRunning(false);
      }
      return;
    }

    if (
      isDesktopRuntime &&
      localCodeExecutionEnabled &&
      isLocalRunnableLanguage(codeLanguage)
    ) {
      if (codeRunning) return;
      const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      activeRunIdRef.current = runId;
      setCodeRunning(true);
      try {
        const res = await runLocalDesktopCode({
          runId,
          language: codeLanguage,
          code: draftContent,
          stdin: codeStdin,
        });
        setCodeResult(res);
      } finally {
        activeRunIdRef.current = null;
        setCodeRunning(false);
      }
      return;
    }

    if (isCompiledRunnableLanguage(codeLanguage)) {
      if (codeRunning) return;
      setCodeRunning(true);
      try {
        const res = await runCompiledCode({
          language: codeLanguage,
          code: draftContent,
          stdin: codeStdin,
          fileName: note.title,
        });
        setCodeResult(res);
      } finally {
        setCodeRunning(false);
      }
    }
  }, [
    codeLanguage,
    draftContent,
    sqlRunning,
    codeRunning,
    codeStdin,
    note.title,
    isDesktopRuntime,
    localCodeExecutionEnabled,
  ]);

  const handleCancelCode = useCallback(() => {
    const runId = activeRunIdRef.current;
    if (runId) {
      void cancelLocalDesktopCode(runId);
    }
  }, []);

  const handleAttachFiles = async (files: FileList) => {
    const snippets: string[] = [];
    for (const file of Array.from(files)) {
      const saved = await attachmentService.saveAttachment(file, note.id);
      const isImage = saved.mimeType.startsWith('image/');
      snippets.push(
        isImage
          ? `![${saved.fileName}](nexus-attachment://${saved.id})`
          : `[${saved.fileName}](nexus-attachment://${saved.id})`,
      );
    }
    if (snippets.length > 0) {
      editorRef.current?.insertText(`\n${snippets.join('\n')}\n`);
      await refreshAttachments();
    }
  };

  const handlePasteImage = async (file: File) => {
    const platform = getPlatform();
    const workspaceMode = useWorkspaceStore.getState().mode;
    if (workspaceMode === 'cloud' && platform.desktop?.localAssets) {
      const { markdown } = await useLocalAssetsStore
        .getState()
        .saveClipboardImage(file, note.folderId ?? null);
      editorRef.current?.insertText(`\n${markdown}\n`);
      return;
    }
    const saved = await attachmentService.saveAttachment(file, note.id);
    editorRef.current?.insertText(
      `\n![${saved.fileName}](nexus-attachment://${saved.id})\n`,
    );
    await refreshAttachments();
  };

  const handleOpenWikiLink = async (target: string) => {
    await flushPendingSave();
    const resolution = resolveWikiLinkTargets(target);
    if (resolution.exactMatch) {
      await setActiveNoteId(resolution.exactMatch.id);
      return;
    }

    if (resolution.ambiguousMatches.length > 1) {
      setAmbiguousLink({
        targetTitle: target,
        candidates: resolution.ambiguousMatches,
      });
      return;
    }

    // Create a new note from an unresolved [[link]]
    const cleanTitle = target.includes('/')
      ? target.split('/').pop()?.trim() || target
      : target;
    await createNote({
      title: cleanTitle,
      folderId: note.folderId,
      content: `# ${cleanTitle}\n\n`,
    });
  };

  const handleSwitchMode = async (mode: 'edit' | 'preview') => {
    await flushPendingSave();
    setEditorMode(mode);
  };

  const tasks = useTasksStore((state) => state.tasks);
  const initializeTasks = useTasksStore((state) => state.initialize);
  const events = useCalendarStore((state) => state.events);
  const initializeEvents = useCalendarStore((state) => state.initialize);

  useEffect(() => {
    if (metadataPanelCollapsed) {
      void initializeTasks();
      void initializeEvents();
    }
  }, [metadataPanelCollapsed, initializeTasks, initializeEvents]);

  const linkedTasksCount = useMemo(
    () => tasks.filter((t) => t.linkedNoteIds.includes(note.id)).length,
    [tasks, note.id],
  );
  const linkedEventsCount = useMemo(
    () => events.filter((ev) => ev.linkedNoteIds.includes(note.id)).length,
    [events, note.id],
  );

  const metrics = useMemo(() => countWordsAndChars(draftContent), [draftContent]);
  const lineMetrics = useMemo(
    () => (codeMode ? countLinesAndChars(draftContent) : null),
    [codeMode, draftContent],
  );
  const canvasElementCount = useMemo(
    () => (canvasMode ? getCanvasElementCount(draftContent) : 0),
    [canvasMode, draftContent],
  );
  const noteTags = useMemo(
    () =>
      canvasMode
        ? []
        : codeMode
          ? extractCodeTags(draftContent)
          : extractTags(draftContent),
    [canvasMode, codeMode, draftContent],
  );

  const unusedAttachments = useMemo(() => {
    if (canvasMode || codeMode || textMode || noteAttachments.length === 0) return [];
    const activeIds = new Set(extractAttachmentIds(draftContent));
    return noteAttachments.filter((att) => !activeIds.has(att.id));
  }, [canvasMode, codeMode, noteAttachments, draftContent]);

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-background">
      <NoteTopBar
        note={note}
        folders={folders}
        saveStatus={saveStatus}
        saveError={saveError}
        editorMode={editorMode}
        isFullscreen={isFullscreen}
        explorerCollapsed={explorerCollapsed}
        mobileExplorerOpen={mobileExplorerOpen}
        metadataPanelCollapsed={metadataPanelCollapsed}
        hideExplorerToggle={pane === 'right'}
        pane={pane}
        splitViewOpen={splitViewOpen}
        onToggleSplitView={pane === 'left' ? onToggleSplitView : undefined}
        onClosePane={onClosePane}
        onBackToFolder={pane === 'left' ? onBackToFolder : undefined}
        onToggleExplorer={toggleExplorer}
        onToggleMobileExplorer={toggleMobileExplorer}
        onToggleMetadataPanel={toggleMetadataPanel}
        onBeforeRename={flushPendingSave}
        onMoveNote={async (folderId) => {
          await flushPendingSave();
          await moveNote(note.id, folderId);
        }}
        onToggleFavorite={async () => {
          await toggleFavorite(note.id);
        }}
        onSetEditorMode={(mode) => void handleSwitchMode(mode)}
        onToggleFullscreen={toggleFullscreen}
        onExportMarkdown={() => {
          exportNoteAsMarkdown({ ...note, content: draftContent });
        }}
        onOpenDrivePanel={() => setDrivePanelOpen(true)}
        driveConnected={driveConnection.status === 'connected'}
        onDeleteNote={async () => {
          draft.reset();
          await deleteNote(note.id);
        }}
        onOpenDailyDate={async (dateStr) => {
          await flushPendingSave();
          await openDailyNote(dateStr);
        }}
      />

      {activeExternalConflict ? (
        <div
          role="alert"
          data-testid="local-external-conflict-banner"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-foreground"
        >
          <span>
            This file was modified externally on disk. Choose how to resolve your
            unsaved changes:
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                draft.reset();
                setExternalConflict(null);
                void useNotesStore.getState().refreshVault();
              }}
              className="rounded border border-border bg-background px-2.5 py-1 text-xs font-medium hover:bg-muted cursor-pointer"
            >
              Reload from disk
            </button>
            <button
              type="button"
              onClick={() => {
                void localForceSaveNoteContent(note.id, draftContent).then(
                  async () => {
                    await useNotesStore.getState().refreshVault();
                    draft.keepDraft();
                  },
                );
              }}
              className="rounded border border-primary/50 bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:opacity-90 cursor-pointer"
            >
              Keep my edits
            </button>
            <button
              type="button"
              onClick={() => {
                const stamp = new Date()
                  .toISOString()
                  .replace(/[:.]/g, '-')
                  .slice(0, 19);
                void createNote({
                  folderId: note.folderId,
                  title: `${note.title} (Conflict ${stamp})`,
                  content: draftContent,
                  ...(note.type ? { type: note.type } : {}),
                  ...(note.language ? { language: note.language } : {}),
                }).then(async () => {
                  draft.reset();
                  setExternalConflict(null);
                  await useNotesStore.getState().refreshVault();
                });
              }}
              className="rounded border border-border bg-background px-2.5 py-1 text-xs hover:bg-muted cursor-pointer"
            >
              Save conflict copy
            </button>
          </div>
        </div>
      ) : (
        <NoteDraftConflict draft={draft} />
      )}

      {canvasMode ? null : codeMode ? (
        <CodeToolbar
          language={codeLanguage}
          code={draftContent}
          diagnostics={codeDiagnostics}
          onChangeLanguage={(nextLang) => {
            void flushPendingSave().then(() =>
              updateNoteLanguage(note.id, nextLang),
            );
          }}
          onJumpToLocation={(line, column) =>
            codeEditorRef.current?.jumpToLocation(line, column)
          }
          canRun={canRunCurrentCode}
          onRunCode={canRunCurrentCode ? () => void handleRunCode() : undefined}
          onCancelCode={
            isDesktopRuntime && localCodeExecutionEnabled
              ? handleCancelCode
              : undefined
          }
          codeRunning={sqlRunning || codeRunning}
        />
      ) : textMode ? null : editorMode === 'edit' ? (
        <EditorToolbar
          onFormat={(action) => editorRef.current?.applyFormat(action)}
          onApplyTextColor={(color) => editorRef.current?.applyTextColor(color)}
          onApplyHighlight={(backgroundColor, textColor) =>
            editorRef.current?.applyHighlight(backgroundColor, textColor)
          }
          onClearColor={(kind) => editorRef.current?.clearColorFormatting(kind)}
          onAttachFiles={(files) => void handleAttachFiles(files)}
          canUndo={markdownHistoryState.canUndo}
          canRedo={markdownHistoryState.canRedo}
          onUndo={() => editorRef.current?.undo()}
          onRedo={() => editorRef.current?.redo()}
        />
      ) : null}

      {/* Main Editor / Preview / Canvas Surface */}
      {canvasMode ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background [.dark_&]:bg-[#141414] [.forest_&]:bg-[#111614]">
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center bg-[#111614] text-xs text-[#7E8B85]">
                Loading canvas editor…
              </div>
            }
          >
            <LazyCanvasNoteEditor
              noteId={note.id}
              value={draftContent}
              onChange={handleEditorChange}
            />
          </Suspense>
        </div>
      ) : (
        <div className="relative flex min-h-0 min-w-0 flex-1">
          <NoteSearchPill jump={searchJump} />
          <div
            ref={scrollRef}
            className={cn(
              'min-w-0 max-w-full flex-1 overflow-y-auto overflow-x-hidden',
              codeMode && '[.dark_&]:bg-[#141414] [.forest_&]:bg-[#111614]',
            )}
          >
            <div
              className={cn(
                'flex min-h-full w-full min-w-0 flex-col',
                codeMode
                  ? 'px-2 py-2 pb-24 md:px-4 md:pb-4'
                  : 'max-w-4xl px-4 py-4 pb-24 md:pb-6 md:pl-12 md:pr-16',
              )}
            >
              {noteTags.length > 0 ? (
                <div
                  aria-label="Note tags"
                  className={cn(
                    'mb-2 flex flex-wrap items-center gap-1.5',
                    codeMode && 'px-2 pt-1',
                  )}
                >
                  {noteTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setSelectedTag(tag)}
                      className="inline-flex max-w-full items-center gap-0.5 rounded bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                    >
                      <Hash className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{tag}</span>
                    </button>
                  ))}
                </div>
              ) : null}

              {textMode ? (
                <TextNoteEditor
                  searchJump={searchJump.request}
                  positionKey={positionKey}
                  noteId={note.id}
                  value={draftContent}
                  onChange={handleEditorChange}
                  onCreateTaskFromSelection={handleCreateTaskFromSelection}
                />
              ) : codeMode ? (
                <>
                <Suspense
                  fallback={
                    <div className="flex h-[460px] items-center justify-center rounded-lg border border-border/60 bg-[#111614] text-xs text-[#7E8B85]">
                      Loading code editor…
                    </div>
                  }
                >
                  <LazyCodeNoteEditor
                    searchJump={searchJump.request}
                    ref={codeEditorRef}
                    positionKey={positionKey}
                    noteId={note.id}
                    value={draftContent}
                    language={codeLanguage}
                    onChange={handleEditorChange}
                    onDiagnosticsChange={setCodeDiagnostics}
                  />
                </Suspense>
                {codeLanguage === 'sql' ? (
                  <SqlOutputPanel
                    running={sqlRunning}
                    result={sqlResult}
                    onClear={() => setSqlResult(null)}
                  />
                ) : (
                  isDesktopRuntime && localCodeExecutionEnabled
                    ? isLocalRunnableLanguage(codeLanguage)
                    : isCompiledRunnableLanguage(codeLanguage)
                ) ? (
                  <CodeOutputPanel
                    language={
                      isLocalRunnableLanguage(codeLanguage) ? codeLanguage : 'cpp'
                    }
                    stdin={codeStdin}
                    onChangeStdin={setCodeStdin}
                    running={codeRunning}
                    result={codeResult}
                    onClearOutput={() => setCodeResult(null)}
                  />
                ) : null}
              </>
              ) : editorMode === 'edit' ? (
                <MarkdownEditor
                  searchJump={searchJump.request}
                  ref={editorRef}
                  positionKey={positionKey}
                  noteId={note.id}
                  value={draftContent}
                  notes={notes}
                  folders={folders}
                  onChange={handleEditorChange}
                  onHistoryChange={setMarkdownHistoryState}
                  onTogglePreview={() => {
                    void flushPendingSave();
                    toggleEditorMode();
                  }}
                  onEditDiagram={(request) =>
                    setEditingDiagram({ mode: 'edit', ...request })
                  }
                  onCreateTaskFromSelection={handleCreateTaskFromSelection}
                  onPasteImage={handlePasteImage}
                />
              ) : (
                <MarkdownPreview
                  searchJump={searchJump.request}
                  content={draftContent}
                  resolveWikiLink={resolveWikiLinkTargets}
                  onOpenWikiLink={(target) => void handleOpenWikiLink(target)}
                  onClickTag={(tag) => setSelectedTag(tag)}
                  onEditDiagramBlock={(blockIndex, rawJson) =>
                    setEditingDiagram({ mode: 'preview', blockIndex, rawJson })
                  }
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Careful unused attachments notice */}
      {unusedAttachments.length > 0 ? (
        <div className="flex items-center justify-between border-t border-border bg-muted/30 px-4 py-1.5 text-xs text-muted-foreground md:px-10">
          <span>
            {unusedAttachments.length} unreferenced local attachment(s)
          </span>
          <button
            type="button"
            onClick={() => {
              const referenced = extractAttachmentIds(draftContent);
              void attachmentService
                .deleteUnusedAttachmentsForNote(note.id, referenced)
                .then(() => refreshAttachments());
            }}
            className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs text-foreground transition-colors hover:bg-accent cursor-pointer"
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
            <span>Remove unused</span>
          </button>
        </div>
      ) : null}

      {metadataPanelCollapsed ? (
        <div
          data-testid="collapsed-metadata-bar"
          className="shrink-0 border-t border-border bg-card/30 px-4 py-1.5 transition-all duration-200 md:px-10 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]"
        >
          <button
            type="button"
            onClick={toggleMetadataPanel}
            aria-label="Expand metadata panel"
            className="flex w-full items-center justify-between gap-2 text-left text-[11px] text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
          >
            <span className="flex min-w-0 items-center gap-2 overflow-x-auto no-scrollbar whitespace-nowrap font-mono">
              <span>Tasks ({linkedTasksCount})</span>
              <span aria-hidden="true">•</span>
              <span>Events ({linkedEventsCount})</span>
              <span aria-hidden="true">•</span>
              <span>Backlinks ({backlinks.length})</span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px]">
              <span className="hidden sm:inline">Expand</span>
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </button>
        </div>
      ) : (
        <div
          data-testid="expanded-metadata-panels"
          className="shrink-0 transition-all duration-200"
        >
          <LinkedTasksPanel noteId={note.id} />

          <LinkedEventsPanel noteId={note.id} />

          <BacklinksPanel
            backlinks={backlinks}
            folders={folders}
            onOpenNote={(targetId) => {
              void flushPendingSave().then(() => setActiveNoteId(targetId));
            }}
          />
        </div>
      )}

      {/* Footer Metrics */}
      <footer className="flex items-center justify-between border-t border-border bg-background px-4 py-1.5 text-[11px] text-muted-foreground md:px-10 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210] [.forest_&]:text-[#7E8B85]">
        <div className="flex items-center gap-4">
          {canvasMode ? (
            <>
              <span>
                {canvasElementCount}{' '}
                {canvasElementCount === 1 ? 'element' : 'elements'}
              </span>
              <span className="font-mono text-muted-foreground/80">Canvas</span>
            </>
          ) : codeMode && lineMetrics ? (
            <>
              <span>{lineMetrics.lines} lines</span>
              <span>{lineMetrics.chars} chars</span>
              <span className="font-mono text-muted-foreground/80">
                {codeLangMeta.label}
              </span>
            </>
          ) : textMode ? (
            <>
              <span>
                {draftContent ? draftContent.split(/\r\n|\r|\n/).length : 0}{' '}
                lines
              </span>
              <span>{metrics.words} words</span>
              <span>{metrics.chars} chars</span>
              <span className="font-mono text-muted-foreground/80">
                Plain Text
              </span>
            </>
          ) : (
            <>
              <span>{metrics.words} words</span>
              <span>{metrics.chars} chars</span>
            </>
          )}
        </div>
        <div className="flex items-center gap-4 font-mono">
          <span>rev {note.revision}</span>
          <span>
            {new Date(note.updatedAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </span>
        </div>
      </footer>

      {editingDiagram ? (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111614]/85 text-xs text-[#7E8B85] backdrop-blur-xs">
              Loading diagram editor…
            </div>
          }
        >
          <LazyExcalidrawModal
            open
            initialRawJson={editingDiagram.rawJson}
            onSave={(nextRawJson) => {
              if (editingDiagram.mode === 'edit') {
                const replacement = `\`\`\`excalidraw\n${nextRawJson}\n\`\`\``;
                editorRef.current?.replaceRange(
                  editingDiagram.from,
                  editingDiagram.to,
                  replacement,
                );
              } else {
                const nextDoc = replaceExcalidrawBlockAt(
                  draftContent,
                  editingDiagram.blockIndex,
                  nextRawJson,
                );
                handleEditorChange(nextDoc);
              }
              if (diagramFlushTimerRef.current !== null) {
                window.clearTimeout(diagramFlushTimerRef.current);
              }
              diagramFlushTimerRef.current = window.setTimeout(() => {
                diagramFlushTimerRef.current = null;
                void flushPendingSave();
              }, 20);
            }}
            onClose={() => setEditingDiagram(null)}
          />
        </Suspense>
      ) : null}

      <DuplicateLinkDialog
        open={Boolean(ambiguousLink)}
        targetTitle={ambiguousLink?.targetTitle ?? ''}
        candidates={ambiguousLink?.candidates ?? []}
        folders={folders}
        onSelect={(targetNote, qualifyLink) => {
          const oldTarget = ambiguousLink?.targetTitle ?? '';
          setAmbiguousLink(null);
          void (async () => {
            if (qualifyLink && oldTarget) {
              await disambiguateLink(note.id, oldTarget, targetNote.id);
            }
            await setActiveNoteId(targetNote.id);
          })();
        }}
        onClose={() => setAmbiguousLink(null)}
      />

      <DrivePanelDialog
        open={drivePanelOpen}
        activeNote={note}
        onBeforeExport={flushPendingSave}
        onClose={() => setDrivePanelOpen(false)}
      />

      <DriveConflictDialog
        conflictState={pendingConflict}
        busy={Boolean(driveBusy)}
        onCancel={clearDriveConflict}
        onSaveRemoteCopy={async () => {
          if (!pendingConflict?.conflict.remoteContent) return;
          const titleBase =
            pendingConflict.conflict.fileName.replace(/\.(md|markdown)$/i, '') ||
            pendingConflict.localNote.title;
          const remoteContent = pendingConflict.conflict.remoteContent;
          clearDriveConflict();
          await createNote({
            title: `${titleBase} (Drive Copy)`,
            folderId: pendingConflict.localNote.folderId,
            content: remoteContent,
          });
        }}
        onOverwriteDrive={async () => {
          if (!pendingConflict || !authSession?.user.id) return;
          await uploadOrUpdateLocalNote(
            pendingConflict.localNote,
            authSession.user.id,
            true,
          );
        }}
      />

      {taskToast ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="editor-task-toast"
          className="fixed right-5 bottom-5 z-[95] flex items-center gap-2 rounded-lg border border-[#1E2623] bg-[#0D1210] px-3.5 py-2 text-[13px] font-medium text-[#E4E8E6] shadow-[0_12px_32px_rgba(0,0,0,0.45)]"
        >
          <Check className="h-3.5 w-3.5 shrink-0 text-[#6FA38C]" aria-hidden="true" />
          <span>{taskToast}</span>
        </div>
      ) : null}
    </div>
  );
}
