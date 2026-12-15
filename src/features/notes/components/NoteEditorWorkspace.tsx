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
  isCompiledRunnableLanguage,
  runCompiledCode,
  type CodeExecutionResult,
} from '@/features/notes/utils/codeRunner';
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
import { useAuthStore } from '@/stores/useAuthStore';
import { useDriveStore } from '@/stores/useDriveStore';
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
}: NoteEditorWorkspaceProps) {
  const {
    notes,
    folders,
    backlinks,
    saveStatus,
    saveError,
    editorMode: storeEditorMode,
    isFullscreen,
    explorerCollapsed,
    mobileExplorerOpen,
    metadataPanelCollapsed,
    setSaveStatus,
    setEditorMode: setStoreEditorMode,
    toggleEditorMode: toggleStoreEditorMode,
    toggleFullscreen,
    toggleExplorer,
    toggleMobileExplorer,
    toggleMetadataPanel,
    saveNoteContent,
    renameNote,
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
  } = useNotesStore();

  const [draftContent, setDraftContent] = useState(note.content);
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
  const debounceTimerRef = useRef<number | null>(null);
  const diagramFlushTimerRef = useRef<number | null>(null);
  const draftRef = useRef<{
    noteId: string;
    content: string;
    dirty: boolean;
  }>({
    noteId: note.id,
    content: note.content,
    dirty: false,
  });

  // Sync content when the same note is updated from the other split pane
  useEffect(() => {
    if (!draftRef.current.dirty && note.content !== draftRef.current.content) {
      draftRef.current = {
        noteId: note.id,
        content: note.content,
        dirty: false,
      };
      setDraftContent(note.content);
    }
  }, [note.id, note.content]);

  const flushPendingSave = useCallback(async () => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    const current = draftRef.current;
    if (!current.dirty) return;

    const noteIdToSave = current.noteId;
    const contentToSave = current.content;
    try {
      await saveNoteContent(noteIdToSave, contentToSave);
      if (
        draftRef.current.noteId === noteIdToSave &&
        draftRef.current.content === contentToSave
      ) {
        draftRef.current.dirty = false;
      }
    } catch {
      // Save status & error already updated in store; retain dirty flag so user does not lose data
    }
  }, [saveNoteContent]);

  flushSignalRef.current = flushPendingSave;

  // Flush previous note when switching notes and reset local draft cleanly
  useEffect(() => {
    if (draftRef.current.noteId !== note.id) {
      if (draftRef.current.dirty) {
        void saveNoteContent(
          draftRef.current.noteId,
          draftRef.current.content,
        );
      }
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      draftRef.current = {
        noteId: note.id,
        content: note.content,
        dirty: false,
      };
      setDraftContent(note.content);
      setMarkdownHistoryState({ canUndo: false, canRedo: false });
      setSaveStatus('saved', null);
    } else if (!draftRef.current.dirty && note.content !== draftRef.current.content) {
      // Sync external rewrites (e.g., incoming link rewrite on rename)
      draftRef.current.content = note.content;
      setDraftContent(note.content);
    }
  }, [note.id, note.content, saveNoteContent, setSaveStatus]);

  // Flush on page unload and component unmount
  useEffect(() => {
    const handleBeforeUnload = () => {
      if (draftRef.current.dirty) {
        void saveNoteContent(
          draftRef.current.noteId,
          draftRef.current.content,
        );
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      if (diagramFlushTimerRef.current !== null) {
        window.clearTimeout(diagramFlushTimerRef.current);
      }
      if (draftRef.current.dirty) {
        void saveNoteContent(
          draftRef.current.noteId,
          draftRef.current.content,
        );
      }
    };
  }, [saveNoteContent]);

  // Load owned attachments for unused-attachment cleanup guard
  const refreshAttachments = useCallback(async () => {
    const list = await attachmentService.listAttachmentsForNote(note.id);
    setNoteAttachments(list);
  }, [note.id]);

  useEffect(() => {
    void refreshAttachments();
  }, [refreshAttachments]);

  const canvasMode = isCanvasNote(note);
  const codeMode = !canvasMode && isCodeNote(note);
  const textMode = !canvasMode && !codeMode && isTextNote(note);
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
  }, [codeLanguage, draftContent, sqlRunning, codeRunning, codeStdin, note.title]);

  const handleEditorChange = useCallback(
    (nextValue: string) => {
      setDraftContent(nextValue);
      draftRef.current = {
        noteId: note.id,
        content: nextValue,
        dirty: true,
      };
      setSaveStatus('unsaved', null);

      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      if (diagramFlushTimerRef.current !== null) {
        window.clearTimeout(diagramFlushTimerRef.current);
      }
      const delay = canvasMode
        ? CANVAS_AUTOSAVE_DEBOUNCE_MS
        : AUTOSAVE_DEBOUNCE_MS;
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        void flushPendingSave();
      }, delay);
    },
    [note.id, canvasMode, setSaveStatus, flushPendingSave],
  );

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
        splitViewOpen={splitViewOpen}
        onToggleSplitView={pane === 'left' ? onToggleSplitView : undefined}
        onClosePane={onClosePane}
        onToggleExplorer={toggleExplorer}
        onToggleMobileExplorer={toggleMobileExplorer}
        onToggleMetadataPanel={toggleMetadataPanel}
        onRenameNote={async (newTitle) => {
          await flushPendingSave();
          await renameNote(note.id, newTitle);
        }}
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
          if (debounceTimerRef.current !== null) {
            window.clearTimeout(debounceTimerRef.current);
          }
          draftRef.current.dirty = false;
          await deleteNote(note.id);
        }}
        onOpenDailyDate={async (dateStr) => {
          await flushPendingSave();
          await openDailyNote(dateStr);
        }}
      />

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
          onRunCode={
            codeLanguage === 'sql' || isCompiledRunnableLanguage(codeLanguage)
              ? () => void handleRunCode()
              : undefined
          }
          codeRunning={sqlRunning || codeRunning}
        />
      ) : textMode ? null : editorMode === 'edit' ? (
        <EditorToolbar
          onFormat={(action) => editorRef.current?.applyFormat(action)}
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
        <div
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
                    className="inline-flex items-center gap-0.5 rounded bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                  >
                    <Hash className="h-2.5 w-2.5" aria-hidden="true" />
                    <span>{tag}</span>
                  </button>
                ))}
              </div>
            ) : null}

            {textMode ? (
              <TextNoteEditor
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
                  ref={codeEditorRef}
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
              ) : isCompiledRunnableLanguage(codeLanguage) ? (
                <CodeOutputPanel
                  language={codeLanguage}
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
                ref={editorRef}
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
              />
            ) : (
              <MarkdownPreview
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
