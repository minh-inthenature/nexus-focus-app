import { create } from 'zustand';
import { persist } from 'zustand/middleware';

const APP_STORE_KEY = 'nexus-app-store';

export interface PendingAiPrompt {
  readonly id: number;
  readonly prompt: string;
}

interface AppState {
  sidebarCollapsed: boolean;
  mobileSidebarOpen: boolean;
  commandPaletteOpen: boolean;
  pendingAiPrompt: PendingAiPrompt | null;
  toggleSidebar: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setMobileSidebarOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  toggleCommandPalette: () => void;
  triggerAiPrompt: (prompt: string) => void;
  clearPendingAiPrompt: () => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      mobileSidebarOpen: false,
      commandPaletteOpen: false,
      pendingAiPrompt: null,
      toggleSidebar: () =>
        set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
      setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
      setMobileSidebarOpen: (open) => set({ mobileSidebarOpen: open }),
      setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
      toggleCommandPalette: () =>
        set((state) => ({ commandPaletteOpen: !state.commandPaletteOpen })),
      triggerAiPrompt: (prompt) =>
        set({
          pendingAiPrompt: { id: Date.now() + Math.random(), prompt },
        }),
      clearPendingAiPrompt: () => set({ pendingAiPrompt: null }),
    }),
    {
      name: APP_STORE_KEY,
      partialize: (state) => ({ sidebarCollapsed: state.sidebarCollapsed }),
    },
  ),
);
