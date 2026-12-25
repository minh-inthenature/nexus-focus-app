import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CalendarDays,
  CheckSquare,
  FileText,
  GraduationCap,
  Plus,
  RefreshCw,
  Repeat,
  Settings,
  Timer,
  X,
} from 'lucide-react';
import { Outlet, useLocation, useMatch, useNavigate } from 'react-router-dom';
import {
  getSyncBadge,
  SYNC_BADGE_DOT_CLASS,
} from '@/components/navigation/syncBadge';
import { FloatingFocusMiniBar } from '@/features/focus/components/FloatingFocusMiniBar';
import { QuickAiChatWidget } from '@/features/ai-chat/components/QuickAiChatWidget';
import { FocusPage } from '@/features/focus/FocusPage';
import {
  isFocusLockInActive,
  useFocusStore,
} from '@/features/focus/stores/useFocusStore';
import { useNotesStore } from '@/features/notes/stores/useNotesStore';
import { withNoteSearch } from '@/features/notes/utils/noteSearchJump';
import { MobileSkillDetailView } from '@/features/skills/mobile/MobileSkillDetailView';
import { MobileSkillsView } from '@/features/skills/mobile/MobileSkillsView';
import { useAuthStore } from '@/stores/useAuthStore';
import { useSyncStore } from '@/stores/useSyncStore';
import { LoadingState } from '@/components/common/LoadingState';
import { cn } from '@/utils/cn';
import { MobileHabitsView } from './MobileHabitsView';
import { MobileNoteEditor } from './MobileNoteEditor';
import { MobileNotesView } from './MobileNotesView';
import { MobileQuickCaptureSheet } from './MobileQuickCaptureSheet';
import { MobileTasksView } from './MobileTasksView';
import { MobileTodayView } from './MobileTodayView';

type MobileTab = 'today' | 'notes' | 'tasks' | 'habits' | 'skills';

function resolveTabFromPath(pathname: string): MobileTab {
  if (pathname.startsWith('/notes')) return 'notes';
  if (pathname.startsWith('/tasks')) return 'tasks';
  if (pathname.startsWith('/habits')) return 'habits';
  if (pathname.startsWith('/skills')) return 'skills';
  return 'today';
}

/**
 * Isolated, thumb-friendly mobile shell below the sm breakpoint.
 * Renders a 3-tab bottom bar (Today, Notes, Tasks), floating `+` quick capture,
 * and a full-screen note editor without altering any desktop layout components.
 */
export function MobileAppShell() {
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const setSearchQuery = useNotesStore((s) => s.setSearchQuery);
  const syncStatus = useSyncStore((s) => s.status);
  const syncNow = useSyncStore((s) => s.syncNow);
  const setConflictsDialogOpen = useSyncStore((s) => s.setConflictsDialogOpen);
  const isConnected = useAuthStore((s) => s.status === 'authenticated');
  const syncBadge = getSyncBadge(syncStatus, isConnected);

  const editingNoteId = useMatch('/notes/:noteId')?.params.noteId;
  const editingNote = useNotesStore((s) => s.notes.find((note) => note.id === editingNoteId));
  const initializeNotes = useNotesStore((s) => s.initialize);
  const notesInitialized = useNotesStore((s) => s.initialized);
  const setActiveNoteId = useNotesStore((s) => s.setActiveNoteId);
  const [noteListOpen, setNoteListOpen] = useState(false);
  const openNote = (noteId: string, query = '') =>
    navigate(withNoteSearch(`/notes/${encodeURIComponent(noteId)}`, query));
  const [captureOpen, setCaptureOpen] = useState(false);
  const [createHabitOpen, setCreateHabitOpen] = useState(false);
  const [createSkillOpen, setCreateSkillOpen] = useState(false);
  const [dismissedError, setDismissedError] = useState<string | null>(null);

  useEffect(() => {
    if (syncStatus.state !== 'error') {
      setDismissedError(null);
    }
  }, [syncStatus.state]);

  const activeSyncError =
    syncStatus.state === 'error' &&
    syncStatus.lastError &&
    syncStatus.lastError !== dismissedError
      ? syncStatus.lastError
      : null;

  const isSettingsRoute = pathname.startsWith('/settings');
  const isFocusRoute = pathname.startsWith('/focus');
  const isCalendarRoute = pathname.startsWith('/calendar');
  const skillDetailMatch = pathname.match(/^\/skills\/([^/]+)/);
  const activeSkillId = skillDetailMatch?.[1]
    ? decodeURIComponent(skillDetailMatch[1])
    : null;
  const focusActive = useFocusStore(
    (s) => s.status === 'running' || s.status === 'paused',
  );
  const focusLockedIn = useFocusStore(isFocusLockInActive);
  const hideChromeForLockIn = isFocusRoute && focusLockedIn;
  const activeTab = resolveTabFromPath(pathname);

  useEffect(() => {
    if (editingNoteId) void initializeNotes();
    void setActiveNoteId(editingNoteId ?? null);
    setNoteListOpen(false);
  }, [editingNoteId, initializeNotes, setActiveNoteId]);

  useEffect(() => {
    if (!noteListOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNoteListOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [noteListOpen]);

  return (
    <div
      className="flex h-dvh w-full flex-col overflow-hidden bg-background text-foreground [.forest_&]:bg-[#0D1210] [.forest_&]:text-[#E4E8E6]"
      data-testid="mobile-app-shell"
    >
      {/* Safe-Area Mobile Top Header */}
      <header hidden={Boolean(editingNote) || hideChromeForLockIn} className="shrink-0 border-b border-border bg-background/95 pt-[env(safe-area-inset-top)] [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0A0E0C]">
        <div className="flex h-14 items-center justify-between px-4">
          {isSettingsRoute || isFocusRoute || isCalendarRoute || activeSkillId ? (
            <button
              type="button"
              onClick={() =>
                activeSkillId ? navigate('/skills') : navigate(-1)
              }
              className="flex items-center gap-1.5 text-sm font-medium text-[#8AB8A3]"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>{activeSkillId ? 'Skills' : 'Back'}</span>
            </button>
          ) : (
            <span className="font-['Plus_Jakarta_Sans',sans-serif] text-lg font-semibold tracking-[-0.035em] leading-none text-foreground lowercase [.forest_&]:text-[#E4E8E6]">
              nexus
            </span>
          )}

          <div className="flex items-center gap-1">
            {syncStatus.conflictCount > 0 ? (
              <button
                type="button"
                onClick={() => setConflictsDialogOpen(true)}
                aria-label={`Resolve ${syncStatus.conflictCount} sync conflict${syncStatus.conflictCount === 1 ? '' : 's'}`}
                data-testid="mobile-sync-conflicts-button"
                className="mr-1 inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-500 tabular-nums"
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    SYNC_BADGE_DOT_CLASS[syncBadge.tone],
                  )}
                  aria-hidden="true"
                />
                <span>{syncStatus.conflictCount} conflict{syncStatus.conflictCount === 1 ? '' : 's'}</span>
              </button>
            ) : (
              <span
                role="status"
                aria-label={`Sync status: ${syncBadge.label}`}
                className="mr-1 inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground tabular-nums [.forest_&]:text-[#7E8B85]"
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    SYNC_BADGE_DOT_CLASS[syncBadge.tone],
                  )}
                  aria-hidden="true"
                />
                <span>{syncBadge.label}</span>
              </span>
            )}
            <button
              type="button"
              onClick={() =>
                syncStatus.conflictCount > 0
                  ? setConflictsDialogOpen(true)
                  : void syncNow('manual')
              }
              aria-label={syncStatus.conflictCount > 0 ? 'Resolve sync conflicts' : 'Sync now'}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground active:bg-accent [.forest_&]:text-[#7E8B85] [.forest_&]:active:bg-[#18221E]"
            >
              <RefreshCw
                className={cn(
                  'h-4 w-4',
                  syncStatus.state === 'syncing' && 'animate-spin text-[#8AB8A3]',
                )}
              />
            </button>
            {!isCalendarRoute && (
              <button
                type="button"
                onClick={() => navigate('/calendar')}
                aria-label="Calendar"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground active:bg-accent [.forest_&]:text-[#7E8B85] [.forest_&]:active:bg-[#18221E]"
              >
                <CalendarDays className="h-4 w-4" />
              </button>
            )}
            {!isFocusRoute && (
              <button
                type="button"
                onClick={() => navigate('/focus')}
                aria-label="Focus timer"
                className={cn(
                  'flex h-9 w-9 items-center justify-center rounded-lg active:bg-[#18221E]',
                  focusActive ? 'text-[#6E9E88]' : 'text-[#7E8B85]',
                )}
              >
                <Timer className="h-4 w-4" />
              </button>
            )}
            {!isSettingsRoute && (
              <button
                type="button"
                onClick={() => navigate('/settings')}
                aria-label="Settings"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[#7E8B85] active:bg-[#18221E]"
              >
                <Settings className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Scrollable Tab Body */}
      <main className={cn('flex-1 min-h-0', !editingNote && !hideChromeForLockIn && 'overflow-y-auto pb-28')}>
        {editingNote ? (
          <>
            <MobileNoteEditor
              key={editingNote.id}
              note={editingNote}
              onBack={() => navigate('/notes')}
              onSelectNote={openNote}
              noteListOpen={noteListOpen}
              onToggleNoteList={() => setNoteListOpen((open) => !open)}
              onFilterByTag={(tagName) => {
                setSearchQuery(`#${tagName}`);
                setNoteListOpen(true);
              }}
            />
            {noteListOpen ? (
              <div className="fixed inset-x-0 top-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-40 flex">
                <div aria-hidden="true" className="absolute inset-0 bg-black/60" onClick={() => setNoteListOpen(false)} />
                <section aria-label="Notes list" className="relative w-80 max-w-[85vw] overflow-y-auto bg-background pt-[env(safe-area-inset-top)] shadow-xl">
                  <div className="flex justify-end px-3 pt-2">
                    <button type="button" aria-label="Close notes list" className="grid size-8 place-items-center rounded-md hover:bg-accent" onClick={() => setNoteListOpen(false)}>
                      <X className="size-4" aria-hidden="true" />
                    </button>
                  </div>
                  <MobileNotesView
                    variant="list"
                    onOpenNote={(id, query) => {
                      setNoteListOpen(false);
                      openNote(id, query);
                    }}
                  />
                </section>
              </div>
            ) : null}
          </>
        ) : editingNoteId && !notesInitialized ? (
          <LoadingState label="Loading note…" className="h-full" />
        ) : editingNoteId ? (
          <div className="p-4">
            <p>This note is unavailable.</p>
            <button className="mt-2 underline" onClick={() => navigate('/notes')}>Back to notes</button>
          </div>
        ) : isSettingsRoute ? (
          <div className="px-4 py-4">
            <Outlet />
          </div>
        ) : isCalendarRoute ? (
          <div className="px-2 py-2">
            <Outlet />
          </div>
        ) : isFocusRoute ? (
          <FocusPage />
        ) : activeTab === 'notes' ? (
          <MobileNotesView onOpenNote={openNote} />
        ) : activeTab === 'tasks' ? (
          <MobileTasksView />
        ) : activeTab === 'habits' ? (
          <MobileHabitsView
            externalCreateOpen={createHabitOpen}
            onCloseExternalCreate={() => setCreateHabitOpen(false)}
          />
        ) : activeTab === 'skills' ? (
          activeSkillId ? (
            <MobileSkillDetailView skillId={activeSkillId} />
          ) : (
            <MobileSkillsView
              externalCreateOpen={createSkillOpen}
              onCloseExternalCreate={() => setCreateSkillOpen(false)}
            />
          )
        ) : (
          <MobileTodayView
            onOpenNote={openNote}
          />
        )}
      </main>

      {activeSyncError ? (
        <div
          role="alert"
          data-testid="mobile-sync-error-toast"
          className="fixed inset-x-4 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-50 flex items-center gap-2.5 rounded-xl border border-red-500/40 bg-[#1A1212]/95 px-3.5 py-2.5 text-xs text-red-200 shadow-xl backdrop-blur-md"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
          <p className="min-w-0 flex-1 truncate font-medium">
            Sync error: {activeSyncError}
          </p>
          <button
            type="button"
            onClick={() => void syncNow('manual')}
            className="shrink-0 rounded-lg border border-red-400/40 bg-red-500/15 px-2.5 py-1 text-[11px] font-semibold text-red-100 active:bg-red-500/25"
          >
            Retry
          </button>
          <button
            type="button"
            onClick={() => setDismissedError(activeSyncError)}
            aria-label="Dismiss sync error"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-red-300/80 active:bg-red-500/20"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      {!editingNote && !hideChromeForLockIn ? (
        <>
          <FloatingFocusMiniBar variant="mobile" />
          <QuickAiChatWidget variant="mobile" />
        </>
      ) : null}

      {/* Floating Quick-Capture Button (+) */}
      {!editingNote && !isSettingsRoute && !isFocusRoute && !isCalendarRoute && !activeSkillId && (
        <button
          type="button"
          onClick={() => {
            if (activeTab === 'habits') {
              setCreateHabitOpen(true);
            } else if (activeTab === 'skills') {
              setCreateSkillOpen(true);
            } else {
              setCaptureOpen(true);
            }
          }}
          aria-label={
            activeTab === 'habits'
              ? 'New habit'
              : activeTab === 'skills'
                ? 'New skill'
                : 'Quick capture'
          }
          className="fixed right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 flex h-12 w-12 items-center justify-center rounded-full bg-[#d97757] text-[#0A0E0C] shadow-lg active:scale-95 transition-transform"
        >
          <Plus className="h-6 w-6 stroke-[2.25]" />
        </button>
      )}

      {/* Translucent Dark Bottom Tab Bar */}
      <nav
        hidden={hideChromeForLockIn}
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/92 backdrop-blur-md pb-[env(safe-area-inset-bottom)] sm:hidden [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0A0E0C]/92"
      >
        <div className="grid grid-cols-5 h-14">
          <button
            type="button"
            onClick={() => navigate('/')}
            aria-current={!isSettingsRoute && activeTab === 'today' ? 'page' : undefined}
            className={cn(
              'flex min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 text-[10px] font-medium transition-colors',
              !isSettingsRoute && activeTab === 'today'
                ? 'text-[#d97757]'
                : 'text-[#7E8B85]',
            )}
          >
            <CalendarDays className="h-[18px] w-[18px] shrink-0" />
            <span className="truncate">Today</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('/notes')}
            aria-current={!isSettingsRoute && activeTab === 'notes' ? 'page' : undefined}
            className={cn(
              'flex min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 text-[10px] font-medium transition-colors',
              !isSettingsRoute && activeTab === 'notes'
                ? 'text-[#8AB8A3]'
                : 'text-[#7E8B85]',
            )}
          >
            <FileText className="h-[18px] w-[18px] shrink-0" />
            <span className="truncate">Notes</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('/tasks')}
            aria-current={!isSettingsRoute && activeTab === 'tasks' ? 'page' : undefined}
            className={cn(
              'flex min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 text-[10px] font-medium transition-colors',
              !isSettingsRoute && activeTab === 'tasks'
                ? 'text-[#d97757]'
                : 'text-[#7E8B85]',
            )}
          >
            <CheckSquare className="h-[18px] w-[18px] shrink-0" />
            <span className="truncate">Tasks</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('/habits')}
            aria-current={!isSettingsRoute && activeTab === 'habits' ? 'page' : undefined}
            className={cn(
              'flex min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 text-[10px] font-medium transition-colors',
              !isSettingsRoute && activeTab === 'habits'
                ? 'text-[#8AB8A3]'
                : 'text-[#7E8B85]',
            )}
          >
            <Repeat className="h-[18px] w-[18px] shrink-0" />
            <span className="truncate">Habits</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('/skills')}
            aria-current={!isSettingsRoute && activeTab === 'skills' ? 'page' : undefined}
            className={cn(
              'flex min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 text-[10px] font-medium transition-colors',
              !isSettingsRoute && activeTab === 'skills'
                ? 'text-[#8AB8A3]'
                : 'text-[#7E8B85]',
            )}
          >
            <GraduationCap className="h-[18px] w-[18px] shrink-0" />
            <span className="truncate">Skills</span>
          </button>
        </div>
      </nav>

      <MobileQuickCaptureSheet
        open={captureOpen}
        onClose={() => setCaptureOpen(false)}
        onOpenNote={(noteId) => {
          setCaptureOpen(false);
          openNote(noteId);
        }}
      />
    </div>
  );
}
