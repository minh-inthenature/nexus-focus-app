import { useEffect, useState, type ReactNode } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useCalendarStore } from '@/features/calendar/stores/useCalendarStore';
import { useFocusStore } from '@/features/focus/stores/useFocusStore';
import { useHabitsStore } from '@/features/habits/stores/useHabitsStore';
import { observeNotesVault, useNotesStore } from '@/features/notes/stores/useNotesStore';
import { useSkillStore } from '@/features/skills/useSkillStore';
import { observeTasks, useTasksStore } from '@/features/tasks/stores/useTasksStore';
import { syncEngine } from '@/services';
import {
  isAutoBackupDue,
  runLocalAutoBackupNow,
} from '@/services/storage/localBackup.service';
import { getPlatform } from '@/platform';
import { ensureAccountIsolation } from '@/services/storage/accountIsolation.service';
import { useAuthStore } from '@/stores/useAuthStore';
import { useAppStore } from '@/stores/useAppStore';
import { useDesktopSettingsStore } from '@/stores/useDesktopSettingsStore';
import { useDriveStore } from '@/stores/useDriveStore';
import { useGoogleCalendarStore } from '@/stores/useGoogleCalendarStore';
import { useSyncStore } from '@/stores/useSyncStore';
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
  const [isolatedUserId, setIsolatedUserId] = useState<string | null>(null);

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
    syncEngine.configure({
      getContext: () => ({
        userId: useAuthStore.getState().session?.user.id ?? null,
        isDriveConnected:
          useDriveStore.getState().connection.status === 'connected',
        notesFolderId:
          useDriveStore.getState().connection.notesFolderId ?? null,
      }),
      onRemoteChangesApplied: async () => {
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
      syncEngine.flushBeforeClose(2000),
    );
    void syncEngine.start();

    return () => {
      unsubClose();
      unsubStore();
      syncEngine.stop();
    };
  }, [initializeSyncStore]);

  useEffect(() => {
    const platform = getPlatform();
    if (!platform.runtime.isDesktop || !platform.desktop) {
      return;
    }

    const desktop = platform.desktop;
    void useDesktopSettingsStore.getState().hydrateNativePreferences();

    const formatTraySyncLabel = (): string => {
      const snap = useSyncStore.getState().status;
      if (snap.state === 'syncing') return 'Syncing…';
      if (snap.state === 'offline') return 'Offline';
      if (snap.state === 'error') return 'Attention Needed';
      if (snap.state === 'local_only') return 'Local Mode';
      if (snap.pendingCount > 0) return `${snap.pendingCount} pending`;
      return 'Synced';
    };

    const pushTrayState = () => {
      const focusRunning = useFocusStore.getState().status === 'running';
      void desktop
        .updateTrayState({
          syncLabel: formatTraySyncLabel(),
          focusRunning,
        })
        .catch(() => undefined);
    };

    pushTrayState();
    const unsubSync = useSyncStore.subscribe(pushTrayState);
    const unsubFocus = useFocusStore.subscribe(pushTrayState);

    const unsubActions = desktop.listenDesktopActions(async (action) => {
      if (action === 'toggle_focus') {
        useFocusStore.getState().toggleRunning();
      } else if (action === 'open_search') {
        useAppStore.getState().setCommandPaletteOpen(true);
      } else if (action === 'quick_note_saved') {
        await useNotesStore.getState().refreshVault();
        syncEngine.scheduleDebouncedSync('local_edit');
      } else if (action === 'request_quit') {
        await syncEngine.flushBeforeClose(2000);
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
            syncEngine.scheduleDebouncedSync('local_edit');
          }
        };
      } catch {
        bc = null;
      }
    }

    const maybeRunAutoBackup = () => {
      const cfg = useDesktopSettingsStore.getState();
      if (!cfg.autoBackupEnabled || !cfg.autoBackupDirectory) return;
      if (!isAutoBackupDue(cfg.autoBackupSchedule, cfg.lastAutoBackupAt)) return;
      void runLocalAutoBackupNow().catch(() => undefined);
    };

    maybeRunAutoBackup();
    const backupTimer = window.setInterval(maybeRunAutoBackup, 60 * 60 * 1000);

    return () => {
      window.clearInterval(backupTimer);
      unsubSync();
      unsubFocus();
      unsubActions();
      bc?.close();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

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
      .catch(() => {
        if (!cancelled) {
          setIsolatedUserId(userId);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    userId,
    refreshDriveStatus,
    resetDrive,
    refreshCalendarStatus,
    resetCalendar,
  ]);

  useEffect(() => {
    if (userId && isolatedUserId === userId && calendarStatus === 'connected') {
      void syncGoogleCalendar();
    }
  }, [userId, isolatedUserId, calendarStatus, syncGoogleCalendar]);

  useEffect(() => {
    if (userId && isolatedUserId === userId) {
      void syncEngine.triggerSync('app_start');
    } else if (!userId) {
      void syncEngine.refreshStatusOnly();
    }
  }, [userId, isolatedUserId, driveStatus, notesFolderId]);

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
