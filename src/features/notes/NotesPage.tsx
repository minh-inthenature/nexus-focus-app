import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  CalendarPlus,
  FileText,
  Menu,
  PanelLeftOpen,
} from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import { Button } from '@/components/ui/button';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { cn } from '@/utils/cn';
import { NewNoteMenu } from './components/NewNoteMenu';
import { NoteEditorWorkspace } from './components/NoteEditorWorkspace';
import { NotesExplorer } from './components/NotesExplorer';
import { useNotesStore } from './stores/useNotesStore';

const DEFAULT_VAULT_WIDTH = 260;
const MIN_VAULT_WIDTH = 200;
const MAX_VAULT_WIDTH = 480;
const VAULT_WIDTH_STORAGE_KEY = 'nexus_vault_width';

function clampVaultWidth(width: number): number {
  return Math.min(MAX_VAULT_WIDTH, Math.max(MIN_VAULT_WIDTH, Math.round(width)));
}

function loadVaultWidth(): number {
  try {
    const raw = window.localStorage.getItem(VAULT_WIDTH_STORAGE_KEY);
    if (!raw) return DEFAULT_VAULT_WIDTH;
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      return clampVaultWidth(parsed);
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_VAULT_WIDTH;
}

function saveVaultWidth(width: number): void {
  try {
    window.localStorage.setItem(VAULT_WIDTH_STORAGE_KEY, String(width));
  } catch {
    // ignore storage errors
  }
}

/**
 * Obsidian-inspired Notes & Markdown Knowledge Management workspace.
 * Integrates a collapsible, resizable Vault explorer with a CodeMirror 6
 * editor and live Markdown preview backed by IndexedDB.
 */
export function NotesPage() {
  const { noteId: routeNoteId } = useParams<{ noteId?: string }>();
  const navigate = useNavigate();
  const compact = useMediaQuery('(width < 1024px)');

  const {
    notes,
    activeNoteId,
    splitViewOpen,
    secondaryNoteId,
    activePane,
    explorerCollapsed,
    mobileExplorerOpen,
    isFullscreen,
    initialized,
    loading,
    initialize,
    setActiveNoteId,
    setActivePane,
    toggleSplitView,
    closePane,
    toggleExplorer,
    toggleMobileExplorer,
    setMobileExplorerOpen,
    createNote,
    openDailyNote,
  } = useNotesStore(useShallow((state) => ({
    notes: state.notes,
    activeNoteId: state.activeNoteId,
    splitViewOpen: state.splitViewOpen,
    secondaryNoteId: state.secondaryNoteId,
    activePane: state.activePane,
    explorerCollapsed: state.explorerCollapsed,
    mobileExplorerOpen: state.mobileExplorerOpen,
    isFullscreen: state.isFullscreen,
    initialized: state.initialized,
    loading: state.loading,
    initialize: state.initialize,
    setActiveNoteId: state.setActiveNoteId,
    setActivePane: state.setActivePane,
    toggleSplitView: state.toggleSplitView,
    closePane: state.closePane,
    toggleExplorer: state.toggleExplorer,
    toggleMobileExplorer: state.toggleMobileExplorer,
    setMobileExplorerOpen: state.setMobileExplorerOpen,
    createNote: state.createNote,
    openDailyNote: state.openDailyNote,
  })));

  const [vaultWidth, setVaultWidth] = useState<number>(loadVaultWidth);
  const [isResizingVault, setIsResizingVault] = useState(false);
  const [splitRatio, setSplitRatio] = useState<number>(50);
  const [isResizingSplit, setIsResizingSplit] = useState(false);

  const flushSignalRef = useRef<(() => Promise<void>) | null>(null);
  const secondaryFlushSignalRef = useRef<(() => Promise<void>) | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const splitResizeCleanupRef = useRef<(() => void) | null>(null);
  const previousRoute = useRef<string | null | undefined>(undefined);
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
      splitResizeCleanupRef.current?.();
    };
  }, []);

  const handleVaultResizeMouseDown = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = vaultWidth;
      let latestWidth = startWidth;

      const prevUserSelect = document.body.style.userSelect;
      const prevCursor = document.body.style.cursor;
      document.body.style.userSelect = 'none';
      document.body.style.cursor = 'col-resize';
      setIsResizingVault(true);

      const handleMouseMove = (moveEvent: MouseEvent) => {
        latestWidth = clampVaultWidth(startWidth + (moveEvent.clientX - startX));
        setVaultWidth(latestWidth);
      };

      const cleanup = () => {
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', handleMouseUp);
        document.body.style.userSelect = prevUserSelect;
        document.body.style.cursor = prevCursor;
        setIsResizingVault(false);
        resizeCleanupRef.current = null;
      };

      const handleMouseUp = () => {
        cleanup();
        saveVaultWidth(latestWidth);
      };

      resizeCleanupRef.current = cleanup;
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    },
    [vaultWidth],
  );

  const handleVaultResizeDoubleClick = useCallback(() => {
    setVaultWidth(DEFAULT_VAULT_WIDTH);
    saveVaultWidth(DEFAULT_VAULT_WIDTH);
  }, []);

  const handleSplitResizeMouseDown = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.stopPropagation();
      const container = splitContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;

      const prevUserSelect = document.body.style.userSelect;
      const prevCursor = document.body.style.cursor;
      document.body.style.userSelect = 'none';
      document.body.style.cursor = 'col-resize';
      setIsResizingSplit(true);

      const handleMouseMove = (moveEvent: MouseEvent) => {
        const pct = ((moveEvent.clientX - rect.left) / rect.width) * 100;
        setSplitRatio(Math.min(75, Math.max(25, Math.round(pct * 10) / 10)));
      };

      const cleanup = () => {
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', cleanup);
        document.body.style.userSelect = prevUserSelect;
        document.body.style.cursor = prevCursor;
        setIsResizingSplit(false);
        splitResizeCleanupRef.current = null;
      };

      splitResizeCleanupRef.current = cleanup;
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', cleanup);
    },
    [],
  );

  const flushActiveSave = useCallback(async () => {
    await Promise.all([
      flushSignalRef.current?.() ?? Promise.resolve(),
      secondaryFlushSignalRef.current?.() ?? Promise.resolve(),
    ]);
  }, []);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  useEffect(() => {
    if (!mobileExplorerOpen) return;
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileExplorerOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileExplorerOpen, setMobileExplorerOpen]);

  useEffect(() => {
    setMobileExplorerOpen(false);
    if (compact) setActivePane('left');
  }, [compact, setActivePane, setMobileExplorerOpen]);

  // The URL owns the primary editor. Existing vault commands select via the store.
  useLayoutEffect(() => {
    const routeId = routeNoteId ?? null;
    if (previousRoute.current !== routeId) {
      previousRoute.current = routeId;
      if (useNotesStore.getState().activeNoteId !== routeId) {
        void setActiveNoteId(routeId);
      }
      return;
    }

    if (activeNoteId === useNotesStore.getState().activeNoteId && activeNoteId !== routeId) {
      navigate(activeNoteId ? `/notes/${encodeURIComponent(activeNoteId)}` : '/notes');
    }
  }, [activeNoteId, navigate, routeNoteId, setActiveNoteId]);

  if (!initialized && (loading || routeNoteId)) {
    return <LoadingState label="Loading notes vault…" className="h-full" />;
  }

  const activeNote = notes.find((note) => note.id === routeNoteId);
  const secondaryNote =
    splitViewOpen && secondaryNoteId
      ? notes.find((n) => n.id === secondaryNoteId) ?? null
      : null;
  const showDualPane = Boolean(!compact && activeNote && secondaryNote && splitViewOpen);

  return (
    <div
      className={cn(
        'relative flex h-full w-full overflow-hidden bg-background',
        isFullscreen && 'fixed inset-0 z-50',
      )}
    >
      {/* Desktop persistent collapsible & resizable Vault sidebar */}
      {!compact && !explorerCollapsed && !isFullscreen ? (
        <>
          <div
            className="flex h-full shrink-0"
            style={{ width: `${vaultWidth}px` }}
          >
            <NotesExplorer
              onBeforeSelectNote={flushActiveSave}
              className="w-full border-r-0"
            />
          </div>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize vault sidebar"
            aria-valuemin={MIN_VAULT_WIDTH}
            aria-valuemax={MAX_VAULT_WIDTH}
            aria-valuenow={vaultWidth}
            data-testid="vault-resize-handle"
            title="Drag to resize · Double-click to reset"
            onMouseDown={handleVaultResizeMouseDown}
            onDoubleClick={handleVaultResizeDoubleClick}
            className={cn(
              'h-full w-1 shrink-0 cursor-col-resize border-r border-border transition-colors hover:bg-[#6E9E88]/50 [.forest_&]:border-[#1E2623]',
              isResizingVault && 'bg-[#6E9E88]/50',
            )}
          />
        </>
      ) : null}

      {compact && mobileExplorerOpen && !isFullscreen ? (
        <div className="absolute inset-0 z-40 flex" role="dialog" aria-label="Notes explorer">
          <div
            role="presentation"
            onClick={() => setMobileExplorerOpen(false)}
            className="absolute inset-0 bg-black/60 backdrop-blur-[1px]"
          />
          <div
            data-testid="mobile-vault-drawer"
            className="relative z-10 h-full w-72 max-w-[85%] bg-background shadow-2xl"
          >
            <NotesExplorer
              onBeforeSelectNote={flushActiveSave}
              onCloseMobile={() => setMobileExplorerOpen(false)}
              className="w-full"
            />
          </div>
        </div>
      ) : null}

      <div ref={splitContainerRef} className="flex min-w-0 flex-1 flex-row overflow-hidden">
        {activeNote ? (
          <>
            <div
              onMouseDown={() => setActivePane('left')}
              style={showDualPane ? { width: `${splitRatio}%` } : undefined}
              data-testid="split-pane-left"
              className={cn(
                'flex h-full min-w-0 flex-col',
                showDualPane ? 'shrink-0 border-t-2' : 'flex-1',
                showDualPane && (activePane === 'left' ? 'border-t-[#6E9E88]/70' : 'border-t-transparent'),
              )}
            >
              <NoteEditorWorkspace
                key={activeNote.id}
                note={activeNote}
                flushSignalRef={flushSignalRef}
                pane="left"
                splitViewOpen={showDualPane}
                onToggleSplitView={compact ? undefined : toggleSplitView}
                onClosePane={showDualPane ? () => closePane('left') : undefined}
              />
            </div>

            {showDualPane && secondaryNote ? (
              <>
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Resize split view panes"
                  aria-valuemin={25}
                  aria-valuemax={75}
                  aria-valuenow={Math.round(splitRatio)}
                  data-testid="split-view-resize-handle"
                  title="Drag to resize · Double-click to reset 50/50"
                  onMouseDown={handleSplitResizeMouseDown}
                  onDoubleClick={() => setSplitRatio(50)}
                  className={cn(
                    'h-full w-1 shrink-0 cursor-col-resize border-x border-border transition-colors hover:bg-[#6E9E88]/50 [.forest_&]:border-[#1E2623]',
                    isResizingSplit && 'bg-[#6E9E88]/50',
                  )}
                />

                <div
                  onMouseDown={() => setActivePane('right')}
                  data-testid="split-pane-right"
                  className={cn(
                    'flex h-full min-w-0 flex-1 flex-col border-t-2 transition-colors',
                    activePane === 'right'
                      ? 'border-t-[#6E9E88]/70'
                      : 'border-t-transparent',
                  )}
                >
                  <NoteEditorWorkspace
                    key={`right-${secondaryNote.id}`}
                    note={secondaryNote}
                    flushSignalRef={secondaryFlushSignalRef}
                    pane="right"
                    initialEditorMode={
                      secondaryNote.id === activeNote.id ? 'preview' : 'edit'
                    }
                    splitViewOpen
                    onClosePane={() => closePane('right')}
                  />
                </div>
              </>
            ) : null}
          </>
        ) : routeNoteId ? (
          <div className="flex flex-1 items-center justify-center p-6">
            <EmptyState
              icon={FileText}
              title="This note is unavailable"
              description="It may have been deleted or moved out of this vault."
              action={<Button onClick={() => navigate('/notes')}>Back to notes</Button>}
            />
          </div>
        ) : (
          <div className="flex h-full w-full min-w-0 flex-1 flex-col">
            <div
              className={cn(
                'border-b border-border px-3 py-2',
                compact || explorerCollapsed ? 'block' : 'hidden',
              )}
            >
              <button
                type="button"
                onClick={toggleMobileExplorer}
                aria-label="Open vault sidebar"
                className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer lg:hidden"
              >
                <Menu className="h-4 w-4" aria-hidden="true" />
                <span>Vault files</span>
              </button>
              {explorerCollapsed ? (
                <button
                  type="button"
                  onClick={toggleExplorer}
                  aria-label="Show notes explorer"
                  className="hidden items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer lg:inline-flex"
                >
                  <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
                  <span>Show explorer</span>
                </button>
              ) : null}
            </div>

            <div className="flex w-full flex-1 items-center justify-center p-6">
              <EmptyState
                icon={FileText}
                title={
                  notes.length === 0
                    ? 'Your knowledge vault is empty'
                    : 'Select a note to start writing'
                }
                description="Create a Markdown note, Code File (.cpp, .py, .c, .ts, .js), or Canvas drawing, open today's daily note, or import files from your computer."
                action={
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <NewNoteMenu
                      variant="button"
                      label="New Note"
                      onCreateNote={(input) => createNote(input)}
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void openDailyNote()}
                    >
                      <CalendarPlus
                        className="h-3.5 w-3.5"
                        aria-hidden="true"
                      />
                      <span>Today&apos;s Daily Note</span>
                    </Button>
                  </div>
                }
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
