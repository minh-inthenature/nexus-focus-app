import { create } from 'zustand';
import {
  listSyncConflicts,
  resolveSyncConflict,
} from '@/services/sync/conflictResolver';
import { syncEngine } from '@/services/sync/syncEngine';
import type {
  SyncConflictRecord,
  SyncConflictResolution,
  SyncStatusSnapshot,
  SyncTrigger,
} from '@/services/sync/syncTypes';
import { useCalendarStore } from '@/features/calendar/stores/useCalendarStore';
import { useNotesStore } from '@/features/notes/stores/useNotesStore';
import { useTasksStore } from '@/features/tasks/stores/useTasksStore';
import { useAuthStore } from './useAuthStore';
import { useDriveStore } from './useDriveStore';

interface SyncStoreState {
  status: SyncStatusSnapshot;
  isSyncing: boolean;
  conflicts: SyncConflictRecord[];
  conflictsDialogOpen: boolean;
  resolvingConflictId: string | null;

  initialize: () => () => void;
  refreshConflicts: () => Promise<void>;
  setConflictsDialogOpen: (open: boolean) => void;
  syncNow: (trigger?: SyncTrigger) => Promise<void>;
  retryFailed: () => Promise<void>;
  resolveConflict: (
    conflictId: string,
    resolution: SyncConflictResolution,
  ) => Promise<void>;
}

export const useSyncStore = create<SyncStoreState>((set, get) => ({
  status: syncEngine.getSnapshot(),
  isSyncing: syncEngine.getIsSyncing(),
  conflicts: [],
  conflictsDialogOpen: false,
  resolvingConflictId: null,

  initialize: () => {
    void get().refreshConflicts();
    return syncEngine.subscribeSnapshot((snapshot) => {
      set({
        status: snapshot,
        isSyncing: snapshot.state === 'syncing' || syncEngine.getIsSyncing(),
      });
      if (snapshot.conflictCount > 0 || get().conflicts.length > 0) {
        void get().refreshConflicts();
      }
    });
  },

  refreshConflicts: async () => {
    const conflicts = await listSyncConflicts();
    set({ conflicts });
  },

  setConflictsDialogOpen: (open) => set({ conflictsDialogOpen: open }),

  syncNow: async (trigger = 'manual') => {
    set({ isSyncing: true });
    try {
      await syncEngine.triggerSync(trigger);
      if (trigger === 'manual') {
        await useCalendarStore.getState().refreshEvents();
      }
      await get().refreshConflicts();
    } finally {
      set({
        status: syncEngine.getSnapshot(),
        isSyncing: syncEngine.getIsSyncing(),
      });
    }
  },

  retryFailed: async () => {
    set({ isSyncing: true });
    try {
      await syncEngine.retryFailed();
      await useCalendarStore.getState().refreshEvents();
      await get().refreshConflicts();
    } finally {
      set({
        status: syncEngine.getSnapshot(),
        isSyncing: syncEngine.getIsSyncing(),
      });
    }
  },

  resolveConflict: async (conflictId, resolution) => {
    const userId = useAuthStore.getState().session?.user.id;
    const notesFolderId =
      useDriveStore.getState().connection.notesFolderId ?? '';
    if (!userId) return;

    set({ resolvingConflictId: conflictId });
    try {
      await resolveSyncConflict(conflictId, resolution, userId, notesFolderId);
      await Promise.all([
        useNotesStore.getState().refreshVault(),
        useTasksStore.getState().refreshTasks(),
        useCalendarStore.getState().refreshEvents(),
      ]);
      await syncEngine.refreshStatusOnly();
      await get().refreshConflicts();
    } finally {
      set({ resolvingConflictId: null });
    }
  },
}));
