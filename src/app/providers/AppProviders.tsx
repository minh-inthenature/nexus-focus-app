import { useEffect, useState, type ReactNode } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useCalendarStore } from '@/features/calendar/stores/useCalendarStore';
import { useFocusStore } from '@/features/focus/stores/useFocusStore';
import { useHabitsStore } from '@/features/habits/stores/useHabitsStore';
import { observeNotesVault, useNotesStore } from '@/features/notes/stores/useNotesStore';
import { useSkillStore } from '@/features/skills/useSkillStore';
import { observeTasks, useTasksStore } from '@/features/tasks/stores/useTasksStore';
import { syncEngine } from '@/services/sync/syncEngine';
import { getPlatform } from '@/platform';
import { ensureAccountIsolation } from '@/services/storage/accountIsolation.service';
import {
  clearLocalNoteHashCache,
  getLocalNoteHash,
} from '@/services/storage/localWorkspace.repository';
import { useAuthStore } from '@/stores/useAuthStore';
import { useAppStore } from '@/stores/useAppStore';
import { useDesktopSettingsStore } from '@/stores/useDesktopSettingsStore';
import { useDriveStore } from '@/stores/useDriveStore';
import { useGoogleCalendarStore } from '@/stores/useGoogleCalendarStore';
import { useLocalAssetsStore } from '@/stores/useLocalAssetsStore';
import { useSyncStore } from '@/stores/useSyncStore';
import {
  isLocalWorkspaceActive,
  setWorkspaceChangedHandler,
  useWorkspaceStore,
} from '@/stores/useWorkspaceStore';
import { ErrorBoundary } from './ErrorBoundary';
import { ThemeProvider } from './ThemeProvider';

export interface AppProvidersProps {
  children: ReactNode;
}

function AuthAndDriveBoot({ children }: { children: ReactNode }) {
  const initializeAuth = useAuthStore((state) => state.initialize);
  const completeNativeOAuthUrl = useAuthStore(
    (state) => state.completeNativeOAuthUrl,
  );
  const userId = useAuthStore((state) => state.session?.user.id);
  const driveStatus = useDriveStore((state) => state.connection.status);
  const notesFolderId = useDriveStore(
    (state) => state.connection.notesFolderId,
  );
  const refreshDriveStatus = useDriveStore((state) => state.refreshStatus);
  const resetDrive = useDriveStore((state) => state.reset);
  const calendarStatus = useGoogleCalendarStore(
    (state) => state.connection.status,
  );
  const refreshCalendarStatus = useGoogleCalendarStore(
    (state) => state.refreshStatus,
  );
  const syncGoogleCalendar = useGoogleCalendarStore((state) => state.syncNow);
  const resetCalendar = useGoogleCalendarStore((state) => state.reset);
  const initializeSyncStore = useSyncStore((state) => state.initialize);
  const workspaceMode = useWorkspaceStore((state) => state.mode);
  const pendingInitialRestore = useWorkspaceStore(
    (state) => state.pendingInitialRestore,
  );
  const activeLocalWorkspaceId = useWorkspaceStore(
    (state) => state.activeLocalWorkspace?.id ?? null,
  );
  const isQuickNoteWindow =
    typeof window !== 'undefined' && window.location.pathname === '/quick-note';
  const [isolatedUserId, setIsolatedUserId] = useState<string | null>(null);

  useEffect(() => {
    setWorkspaceChangedHandler(async () => {
      clearLocalNoteHashCache();
      useNotesStore.setState({
        activeNoteId: null,
        secondaryNoteId: null,
        splitViewOpen: false,
        activePane: 'left',
        selectedTag: null,
        selectedFolderFilterId: null,
        isolatedFolderId: null,
        backlinks: [],
      });
      await Promise.all([
        useNotesStore.getState().refreshVault(),
        useTasksStore.getState().refreshTasks(),
        useCalendarStore.getState().refreshEvents(),
        useHabitsStore.getState().refreshHabits(),
        useFocusStore.getState().refreshSessions(),
        useSkillStore.getState().loadSkills(true),
      ]);
      await syncEngine.refreshStatusOnly();
    });

    void useWorkspaceStore.getState().restoreLastWorkspace();

    return () => {
      setWorkspaceChangedHandler(null);
    };
  }, []);

  useEffect(observeNotesVault, []);
  useEffect(observeTasks, []);

  useEffect(() => {
    void initializeAuth();
  }, [initializeAuth]);

  useEffect(() => {
    void getPlatform().lifecycle.configureNativeChrome();
  }, []);

  useEffect(() => {
    return getPlatform().auth.registerNativeOAuthListener((url) =>
      completeNativeOAuthUrl(url),
    );
  }, [completeNativeOAuthUrl]);

  useEffect(() => {
    if (isQuickNoteWindow) {
      return;
    }

    syncEngine.configure({
      getContext: () => {
        if (isLocalWorkspaceActive()) {
          return {
            userId: null,
            isDriveConnected: false,
            notesFolderId: null,
          };
        }
        return {
          userId: useAuthStore.getState().session?.user.id ?? null,
          isDriveConnected:
            useDriveStore.getState().connection.status === 'connected',
          notesFolderId:
            useDriveStore.getState().connection.notesFolderId ?? null,
        };
      },
      onRemoteChangesApplied: async () => {
        if (isLocalWorkspaceActive()) return;
        await Promise.all([
          useNotesStore.getState().refreshVault(),
          useTasksStore.getState().refreshTasks(),
          useCalendarStore.getState().refreshEvents(),
          useHabitsStore.getState().refreshHabits(),
          useFocusStore.getState().refreshSessions(),
          useSkillStore.getState().loadSkills(true),
        ]);
      },
    });

    const unsubStore = initializeSyncStore();
    const unsubClose = getPlatform().lifecycle.installBeforeCloseHandler(() =>
      isLocalWorkspaceActive()
        ? Promise.resolve()
        : syncEngine.flushBeforeClose(2000),
    );
    void syncEngine.start();

    return () => {
      unsubClose();
      unsubStore();
      syncEngine.stop();
    };
  }, [initializeSyncStore, isQuickNoteWindow]);

  useEffect(() => {
    if (isQuickNoteWindow) {
      return;
    }

    const platform = getPlatform();
    if (!platform.runtime.isDesktop || !platform.desktop) {
      return;
    }

    const desktop = platform.desktop;
    void useDesktopSettingsStore.getState().hydrateNativePreferences();

    const formatTraySyncLabel = (): string => {
      if (isLocalWorkspaceActive()) {
        return 'Local Workspace';
      }
      const snap = useSyncStore.getState().status;
      if (snap.state === 'syncing') return 'Syncing…';
      if (snap.state === 'offline') return 'Offline';
      if (snap.state === 'error') return 'Attention Needed';
      if (snap.state === 'local_only') return 'Local Mode';
      if (snap.pendingCount > 0) return `${snap.pendingCount} pending`;
      return 'Synced';
    };

    let lastSyncLabel: string | null = null;
    let lastFocusRunning: boolean | null = null;

    const pushTrayState = () => {
      const syncLabel = formatTraySyncLabel();
      const focusRunning = useFocusStore.getState().status === 'running';
      if (syncLabel === lastSyncLabel && focusRunning === lastFocusRunning) {
        return;
      }
      lastSyncLabel = syncLabel;
      lastFocusRunning = focusRunning;
      void desktop
        .updateTrayState({
          syncLabel,
          focusRunning,
        })
        .catch(() => undefined);
    };

    pushTrayState();
    const unsubSync = useSyncStore.subscribe(pushTrayState);
    const unsubFocus = useFocusStore.subscribe(pushTrayState);
    const unsubWorkspace = useWorkspaceStore.subscribe(pushTrayState);

    const unsubLocalFs =
      desktop.localWorkspace?.listenFsEvents(async () => {
        if (!isLocalWorkspaceActive() || !desktop.localWorkspace) return;
        const activeId = useNotesStore.getState().activeNoteId;
        const prevHash = activeId ? getLocalNoteHash(activeId) : undefined;
        await desktop.localWorkspace.reconcile().catch(() => undefined);
        if (activeId && prevHash) {
          const diskNote = await desktop.localWorkspace
            .getNote(activeId)
            .catch(() => null);
          if (diskNote && diskNote.contentHash !== prevHash) {
            let unsavedLocalContent: string | null = null;
            try {
              const rawDraft = sessionStorage.getItem(
                `nexus:note-draft:${activeId}:left:content`,
              );
              if (rawDraft) {
                const parsed = JSON.parse(rawDraft) as {
                  base?: string;
                  content?: string;
                };
                if (
                  typeof parsed.content === 'string' &&
                  parsed.content !== parsed.base
                ) {
                  unsavedLocalContent = parsed.content;
                }
              }
            } catch {
              unsavedLocalContent = null;
            }
            if (unsavedLocalContent !== null) {
              useWorkspaceStore.getState().setExternalConflict({
                noteId: activeId,
                localContent: unsavedLocalContent,
                diskContent: diskNote.content,
                diskHash: diskNote.contentHash,
                diskMtimeMs: diskNote.mtimeMs,
              });
            }
          }
        }
        await useNotesStore.getState().refreshVault();
      }) ?? (() => {});

    const unsubActions = desktop.listenDesktopActions(async (action) => {
      if (action === 'toggle_focus') {
        useFocusStore.getState().toggleRunning();
      } else if (action === 'open_search') {
        useAppStore.getState().setCommandPaletteOpen(true);
      } else if (action === 'quick_note_saved') {
        await useNotesStore.getState().refreshVault();
        if (!isLocalWorkspaceActive()) {
          syncEngine.scheduleDebouncedSync('local_edit');
        }
      } else if (action === 'request_quit') {
        if (!isLocalWorkspaceActive()) {
          await syncEngine.flushBeforeClose(2000);
        }
        await desktop.quitApp().catch(() => undefined);
      }
    });

    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel('nexus-vault-updates');
        bc.onmessage = (msg) => {
          if (msg?.data?.type === 'quick_note_saved') {
            void useNotesStore.getState().refreshVault();
            if (!isLocalWorkspaceActive()) {
              syncEngine.scheduleDebouncedSync('local_edit');
            }
          }
        };
      } catch {
        bc = null;
      }
    }

    const maybeRunAutoBackup = () => {
      if (isLocalWorkspaceActive()) return;
      const cfg = useDesktopSettingsStore.getState();
      if (!cfg.autoBackupEnabled || !cfg.autoBackupDirectory) return;
      void import('@/services/storage/localBackup.service')
        .then(({ isAutoBackupDue, runLocalAutoBackupNow }) => {
          if (isLocalWorkspaceActive()) return;
          const latest = useDesktopSettingsStore.getState();
          if (!latest.autoBackupEnabled || !latest.autoBackupDirectory) return;
          if (!isAutoBackupDue(latest.autoBackupSchedule, latest.lastAutoBackupAt)) {
            return;
          }
          return runLocalAutoBackupNow();
        })
        .catch(() => undefined);
    };

    maybeRunAutoBackup();
    const backupTimer = window.setInterval(maybeRunAutoBackup, 60 * 60 * 1000);

    return () => {
      window.clearInterval(backupTimer);
      unsubSync();
      unsubFocus();
      unsubWorkspace();
      unsubLocalFs();
      unsubActions();
      bc?.close();
    };
  }, [isQuickNoteWindow]);

  useEffect(() => {
    if (isQuickNoteWindow || pendingInitialRestore) {
      return;
    }

    let cancelled = false;

    if (workspaceMode === 'local' && activeLocalWorkspaceId) {
      void syncEngine.refreshStatusOnly();
      return;
    }

    if (!userId) {
      setIsolatedUserId(null);
      resetDrive();
      resetCalendar();
      void syncEngine.refreshStatusOnly();
      return;
    }

    void ensureAccountIsolation(userId)
      .then(async (result) => {
        if (cancelled) return;
        if (result.switchedAccount) {
          useFocusStore.getState().stopRealtimeSync({ clearRemoteSession: true });
          await Promise.all([
            useNotesStore.getState().refreshVault(),
            useTasksStore.getState().refreshTasks(),
            useCalendarStore.getState().refreshEvents(),
            useHabitsStore.getState().refreshHabits(),
            useFocusStore.getState().refreshSessions(),
            useSkillStore.getState().loadSkills(true),
          ]);
        }
        if (cancelled) return;
        setIsolatedUserId(userId);
        void refreshDriveStatus(userId);
        void refreshCalendarStatus();
      })
      .catch((err) => {
        // AUD-006: Fail closed so sync cannot run against an unisolated DB.
        console.error('[Nexus] Account isolation failed; blocking sync.', err);
        if (!cancelled) {
          setIsolatedUserId(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    userId,
    workspaceMode,
    pendingInitialRestore,
    isQuickNoteWindow,
    activeLocalWorkspaceId,
    refreshDriveStatus,
    resetDrive,
    refreshCalendarStatus,
    resetCalendar,
  ]);

  useEffect(() => {
    if (isQuickNoteWindow || pendingInitialRestore || workspaceMode === 'local') return;
    if (userId && isolatedUserId === userId && calendarStatus === 'connected') {
      void syncGoogleCalendar();
    }
  }, [
    isQuickNoteWindow,
    pendingInitialRestore,
    workspaceMode,
    userId,
    isolatedUserId,
    calendarStatus,
    syncGoogleCalendar,
  ]);

  useEffect(() => {
    if (isQuickNoteWindow || pendingInitialRestore) {
      return;
    }
    if (workspaceMode === 'local' || !userId) {
      useFocusStore
        .getState()
        .stopRealtimeSync({ clearRemoteSession: !userId });
      return;
    }
    if (isolatedUserId === userId) {
      useFocusStore.getState().startRealtimeSync(userId);
    }
    return () => {
      useFocusStore.getState().stopRealtimeSync();
    };
  }, [
    isQuickNoteWindow,
    pendingInitialRestore,
    workspaceMode,
    userId,
    isolatedUserId,
  ]);

  useEffect(() => {
    const accountId = workspaceMode === 'local' ? activeLocalWorkspaceId : userId ?? null;
    useLocalAssetsStore.getState().setActiveScope(workspaceMode, accountId);
    if (getPlatform().desktop?.localAssets && useLocalAssetsStore.getState().rootDir) {
      void useLocalAssetsStore.getState().verifyAssets();
    }
  }, [workspaceMode, userId, activeLocalWorkspaceId]);

  useEffect(() => {
    if (isQuickNoteWindow || pendingInitialRestore) {
      return;
    }
    if (workspaceMode === 'local') {
      void syncEngine.refreshStatusOnly();
      return;
    }
    if (userId && isolatedUserId === userId) {
      void syncEngine.triggerSync('app_start');
    } else if (!userId) {
      void syncEngine.refreshStatusOnly();
    }
  }, [
    isQuickNoteWindow,
    pendingInitialRestore,
    workspaceMode,
    userId,
    isolatedUserId,
    driveStatus,
    notesFolderId,
  ]);

  return <>{children}</>;
}

/**
 * Composes application-wide context providers, error handling, auth/Drive
 * session hydration, and theme sync.
 */
export function AppProviders({ children }: AppProvidersProps) {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <AuthAndDriveBoot>
          <TooltipProvider>{children}</TooltipProvider>
        </AuthAndDriveBoot>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
