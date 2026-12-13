import { useEffect, useState } from 'react';
import {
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
} from 'lucide-react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  getSyncBadge,
  SYNC_BADGE_DOT_CLASS,
} from '@/components/navigation/syncBadge';
import { FloatingFocusMiniBar } from '@/features/focus/components/FloatingFocusMiniBar';
import { QuickAiChatWidget } from '@/features/ai-chat/components/QuickAiChatWidget';
import { FocusPage } from '@/features/focus/FocusPage';
import { useFocusStore } from '@/features/focus/stores/useFocusStore';
import { useNotesStore } from '@/features/notes/stores/useNotesStore';
import { MobileSkillDetailView } from '@/features/skills/mobile/MobileSkillDetailView';
import { MobileSkillsView } from '@/features/skills/mobile/MobileSkillsView';
import { useAuthStore } from '@/stores/useAuthStore';
import { useSyncStore } from '@/stores/useSyncStore';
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
 * Isolated, thumb-friendly mobile shell (`< 768px` or native Capacitor).
 * Renders a 3-tab bottom bar (Today, Notes, Tasks), floating `+` quick capture,
 * and a full-screen note editor without altering any desktop layout components.
 */
export function MobileAppShell() {
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const notes = useNotesStore((s) => s.notes);
  const setSearchQuery = useNotesStore((s) => s.setSearchQuery);
  const syncStatus = useSyncStore((s) => s.status);
  const syncNow = useSyncStore((s) => s.syncNow);
  const isConnected = useAuthStore((s) => s.status === 'authenticated');
  const syncBadge = getSyncBadge(syncStatus, isConnected);

  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [createHabitOpen, setCreateHabitOpen] = useState(false);
  const [createSkillOpen, setCreateSkillOpen] = useState(false);

  const isSettingsRoute = pathname.startsWith('/settings');
  const isFocusRoute = pathname.startsWith('/focus');
  const skillDetailMatch = pathname.match(/^\/skills\/([^/]+)/);
  const activeSkillId = skillDetailMatch?.[1]
    ? decodeURIComponent(skillDetailMatch[1])
    : null;
  const focusActive = useFocusStore(
    (s) => s.status === 'running' || s.status === 'paused',
  );
  const activeTab = resolveTabFromPath(pathname);

  useEffect(() => {
    if (!pathname.startsWith('/notes')) {
      setEditingNoteId(null);
    }
  }, [pathname]);

  const editingNote = editingNoteId
    ? notes.find((n) => n.id === editingNoteId) ?? null
    : null;

  if (editingNote) {
    return (
      <MobileNoteEditor
        note={editingNote}
        onBack={() => setEditingNoteId(null)}
        onSelectNote={(nextId) => setEditingNoteId(nextId)}
        onFilterByTag={(tagName) => {
          setSearchQuery(`#${tagName}`);
        }}
      />
    );
  }

  return (
    <div
      className="flex h-dvh w-full flex-col overflow-hidden bg-[#0D1210] text-[#E4E8E6]"
      data-testid="mobile-app-shell"
    >
      {/* Safe-Area Mobile Top Header */}
      <header className="shrink-0 border-b border-[#1E2623] bg-[#0A0E0C] pt-[env(safe-area-inset-top)]">
        <div className="flex h-14 items-center justify-between px-4">
          {isSettingsRoute || isFocusRoute || activeSkillId ? (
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
            <span className="font-['Plus_Jakarta_Sans',sans-serif] text-lg font-semibold tracking-[-0.035em] leading-none text-[#E4E8E6] lowercase">
              nexus
            </span>
          )}

          <div className="flex items-center gap-1">
            <span
              role="status"
              aria-label={`Sync status: ${syncBadge.label}`}
              className="mr-1 inline-flex items-center gap-1.5 text-[11px] font-medium text-[#7E8B85] tabular-nums"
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
            <button
              type="button"
              onClick={() => void syncNow('manual')}
              aria-label="Sync now"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-[#7E8B85] active:bg-[#18221E]"
            >
              <RefreshCw
                className={cn(
                  'h-4 w-4',
                  syncStatus.state === 'syncing' && 'animate-spin text-[#8AB8A3]',
                )}
              />
            </button>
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
      <main className="flex-1 min-h-0 overflow-y-auto pb-28">
        {isSettingsRoute ? (
          <div className="px-4 py-4">
            <Outlet />
          </div>
        ) : isFocusRoute ? (
          <FocusPage />
        ) : activeTab === 'notes' ? (
          <MobileNotesView onOpenNote={(noteId) => setEditingNoteId(noteId)} />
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
            onOpenNote={(noteId) => {
              navigate('/notes');
              setEditingNoteId(noteId);
            }}
          />
        )}
      </main>

      <FloatingFocusMiniBar variant="mobile" />
      <QuickAiChatWidget variant="mobile" />

      {/* Floating Quick-Capture Button (+) */}
      {!isSettingsRoute && !isFocusRoute && !activeSkillId && (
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
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-20 border-t border-[#1E2623] bg-[#0A0E0C]/92 backdrop-blur-md pb-[env(safe-area-inset-bottom)]"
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
          navigate('/notes');
          setEditingNoteId(noteId);
        }}
      />
    </div>
  );
}
