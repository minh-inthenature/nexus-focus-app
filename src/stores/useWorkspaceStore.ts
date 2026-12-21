import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { getPlatform } from '@/platform';
import type { LocalWorkspaceInfo } from '@/platform/types';

export type WorkspaceMode = 'cloud' | 'local';

export interface RecentLocalWorkspace {
  readonly id: string;
  readonly name: string;
  readonly rootPath: string;
  readonly lastOpenedAt: string;
}

export type LastWorkspaceRef =
  | { readonly mode: 'cloud' }
  | { readonly mode: 'local'; readonly rootPath: string; readonly name: string };

export interface ExternalNoteConflict {
  readonly noteId: string;
  readonly localContent: string;
  readonly diskContent: string;
  readonly diskHash: string;
  readonly diskMtimeMs: number;
}

const WORKSPACE_STORAGE_KEY = 'nexus-workspace-v1';
const MAX_RECENT_WORKSPACES = 10;

type WorkspaceChangedHandler = (nextMode: WorkspaceMode) => Promise<void>;

let workspaceChangedHandler: WorkspaceChangedHandler | null = null;
let bootRestorePromise: Promise<void> | null = null;

/**
 * Registers an external refresh callback invoked after workspace switches so
 * domain Zustand stores reload without circular store imports.
 */
export function setWorkspaceChangedHandler(
  handler: WorkspaceChangedHandler | null,
): void {
  workspaceChangedHandler = handler;
}

interface WorkspaceStoreState {
  readonly mode: WorkspaceMode;
  readonly activeLocalWorkspace: LocalWorkspaceInfo | null;
  readonly recentWorkspaces: readonly RecentLocalWorkspace[];
  readonly lastWorkspace: LastWorkspaceRef | null;
  readonly isSwitching: boolean;
  readonly isRestoring: boolean;
  readonly pendingInitialRestore: boolean;
  readonly error: string | null;
  readonly externalConflict: ExternalNoteConflict | null;

  openLocalWorkspace: (rootPath: string) => Promise<LocalWorkspaceInfo>;
  createLocalWorkspace: (
    rootPath: string,
    name?: string,
  ) => Promise<LocalWorkspaceInfo>;
  switchToCloudWorkspace: () => Promise<void>;
  restoreLastWorkspace: () => Promise<void>;
  removeRecentWorkspace: (rootPath: string) => void;
  clearError: () => void;
  setExternalConflict: (conflict: ExternalNoteConflict | null) => void;
}

function getLocalWorkspaceAdapterOrThrow() {
  const platform = getPlatform();
  if (!platform.runtime.isDesktop || !platform.desktop?.localWorkspace) {
    throw new Error('Local workspaces are only supported in Nexus Desktop.');
  }
  return platform.desktop.localWorkspace;
}

function mergeRecentWorkspaces(
  existing: readonly RecentLocalWorkspace[],
  info: LocalWorkspaceInfo,
): RecentLocalWorkspace[] {
  const entry: RecentLocalWorkspace = {
    id: info.id,
    name: info.name,
    rootPath: info.rootPath,
    lastOpenedAt: new Date().toISOString(),
  };
  const filtered = existing.filter(
    (item) => item.rootPath.toLowerCase() !== info.rootPath.toLowerCase(),
  );
  return [entry, ...filtered].slice(0, MAX_RECENT_WORKSPACES);
}

export const useWorkspaceStore = create<WorkspaceStoreState>()(
  persist(
    (set, get) => ({
      mode: 'cloud',
      activeLocalWorkspace: null,
      recentWorkspaces: [],
      lastWorkspace: null,
      isSwitching: false,
      isRestoring: false,
      pendingInitialRestore: getPlatform().runtime.isDesktop,
      error: null,
      externalConflict: null,

      openLocalWorkspace: async (rootPath: string) => {
        const adapter = getLocalWorkspaceAdapterOrThrow();
        set({ isSwitching: true, error: null, externalConflict: null });
        try {
          const info = await adapter.open(rootPath);
          await adapter.startWatch().catch(() => undefined);
          set((state) => ({
            mode: 'local',
            activeLocalWorkspace: info,
            recentWorkspaces: mergeRecentWorkspaces(state.recentWorkspaces, info),
            lastWorkspace: {
              mode: 'local',
              rootPath: info.rootPath,
              name: info.name,
            },
            isSwitching: false,
            error: null,
          }));
          if (workspaceChangedHandler) {
            await workspaceChangedHandler('local');
          }
          return info;
        } catch (err) {
          const message =
            err instanceof Error
              ? err.message
              : 'Failed to open local workspace.';
          set({ isSwitching: false, error: message });
          throw err;
        }
      },

      createLocalWorkspace: async (rootPath: string, name?: string) => {
        const adapter = getLocalWorkspaceAdapterOrThrow();
        set({ isSwitching: true, error: null, externalConflict: null });
        try {
          const info = await adapter.create(rootPath, name);
          await adapter.startWatch().catch(() => undefined);
          set((state) => ({
            mode: 'local',
            activeLocalWorkspace: info,
            recentWorkspaces: mergeRecentWorkspaces(state.recentWorkspaces, info),
            lastWorkspace: {
              mode: 'local',
              rootPath: info.rootPath,
              name: info.name,
            },
            isSwitching: false,
            error: null,
          }));
          if (workspaceChangedHandler) {
            await workspaceChangedHandler('local');
          }
          return info;
        } catch (err) {
          const message =
            err instanceof Error
              ? err.message
              : 'Failed to create local workspace.';
          set({ isSwitching: false, error: message });
          throw err;
        }
      },

      switchToCloudWorkspace: async () => {
        const platform = getPlatform();
        const adapter = platform.desktop?.localWorkspace;
        set({ isSwitching: true, error: null, externalConflict: null });
        try {
          if (adapter) {
            await adapter.stopWatch().catch(() => undefined);
            await adapter.close().catch(() => undefined);
          }
          set({
            mode: 'cloud',
            activeLocalWorkspace: null,
            lastWorkspace: { mode: 'cloud' },
            isSwitching: false,
            error: null,
          });
          if (workspaceChangedHandler) {
            await workspaceChangedHandler('cloud');
          }
        } catch (err) {
          const message =
            err instanceof Error
              ? err.message
              : 'Failed to switch to Cloud Workspace.';
          set({ isSwitching: false, error: message });
          throw err;
        }
      },

      restoreLastWorkspace: async () => {
        const platform = getPlatform();
        if (!platform.runtime.isDesktop || !platform.desktop?.localWorkspace) {
          if (
            get().mode !== 'cloud' ||
            get().activeLocalWorkspace !== null ||
            get().pendingInitialRestore
          ) {
            set({
              mode: 'cloud',
              activeLocalWorkspace: null,
              isRestoring: false,
              pendingInitialRestore: false,
            });
          }
          return;
        }

        if (bootRestorePromise) {
          return bootRestorePromise;
        }

        const target = get().lastWorkspace;
        if (!target || target.mode !== 'local') {
          if (
            get().mode !== 'cloud' ||
            get().activeLocalWorkspace !== null ||
            get().pendingInitialRestore
          ) {
            set({
              mode: 'cloud',
              activeLocalWorkspace: null,
              isRestoring: false,
              pendingInitialRestore: false,
            });
          }
          return;
        }

        // Only restore once per active session if not already mounted in Rust
        if (get().activeLocalWorkspace?.rootPath === target.rootPath) {
          if (get().pendingInitialRestore) {
            set({ pendingInitialRestore: false });
          }
          return;
        }

        bootRestorePromise = (async () => {
          set({ isRestoring: true, error: null });
          try {
            await get().openLocalWorkspace(target.rootPath);
          } catch (err) {
            const message =
              err instanceof Error
                ? err.message
                : 'Previously opened local workspace could not be reopened.';
            set({
              mode: 'cloud',
              activeLocalWorkspace: null,
              error: message,
            });
          } finally {
            set({ isRestoring: false, pendingInitialRestore: false });
            bootRestorePromise = null;
          }
        })();

        return bootRestorePromise;
      },

      removeRecentWorkspace: (rootPath: string) =>
        set((state) => ({
          recentWorkspaces: state.recentWorkspaces.filter(
            (item) => item.rootPath.toLowerCase() !== rootPath.toLowerCase(),
          ),
        })),

      clearError: () => set({ error: null }),

      setExternalConflict: (conflict) => set({ externalConflict: conflict }),
    }),
    {
      name: WORKSPACE_STORAGE_KEY,
      partialize: (state) => ({
        recentWorkspaces: state.recentWorkspaces,
        lastWorkspace: state.lastWorkspace,
      }),
    },
  ),
);

/**
 * Returns `true` only on Desktop when an actual Local Workspace is mounted.
 * Web and Android always execute in Cloud Workspace mode.
 */
export function isLocalWorkspaceActive(): boolean {
  const platform = getPlatform();
  if (!platform.runtime.isDesktop) {
    return false;
  }
  const state = useWorkspaceStore.getState();
  return state.mode === 'local' && state.activeLocalWorkspace !== null;
}

export function resetWorkspaceRestoreForTests(): void {
  bootRestorePromise = null;
}
