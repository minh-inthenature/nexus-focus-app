import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  getPlatform,
  type DesktopShortcutAction,
  type DesktopShortcutBindingResult,
  type DesktopShortcutConfig,
} from '@/platform';

export const DESKTOP_SETTINGS_STORAGE_KEY = 'nexus-desktop-settings';

export type NotificationCategory =
  | 'tasks'
  | 'calendar'
  | 'focus'
  | 'habits'
  | 'syncErrors';

export type DesktopShortcutsMap = Record<DesktopShortcutAction, string>;

export const DEFAULT_DESKTOP_SHORTCUTS: DesktopShortcutsMap = {
  openNexus: 'CommandOrControl+Shift+N',
  quickNote: 'CommandOrControl+Alt+N',
  toggleFocus: 'CommandOrControl+Shift+F',
  globalSearch: 'CommandOrControl+Shift+K',
};

export type AutoBackupSchedule = 'daily' | 'weekly';

export interface NotificationCategoriesState {
  readonly tasks: boolean;
  readonly calendar: boolean;
  readonly focus: boolean;
  readonly habits: boolean;
  readonly syncErrors: boolean;
}

export const DEFAULT_NOTIFICATION_CATEGORIES: NotificationCategoriesState = {
  tasks: true,
  calendar: true,
  focus: true,
  habits: true,
  syncErrors: true,
};

const VALID_MODIFIERS = new Set([
  'commandorcontrol',
  'cmdorctrl',
  'control',
  'ctrl',
  'command',
  'cmd',
  'super',
  'alt',
  'option',
  'shift',
]);

/**
 * Performs deterministic client-side validation on global shortcut strings
 * (duplicate detection + modifier/key structure) prior to OS registration.
 */
export function validateDesktopShortcuts(
  shortcuts: DesktopShortcutsMap,
): Record<DesktopShortcutAction, string | null> {
  const errors: Record<DesktopShortcutAction, string | null> = {
    openNexus: null,
    quickNote: null,
    toggleFocus: null,
    globalSearch: null,
  };

  const seen = new Map<string, DesktopShortcutAction>();
  const actions: DesktopShortcutAction[] = [
    'openNexus',
    'quickNote',
    'toggleFocus',
    'globalSearch',
  ];

  for (const action of actions) {
    const raw = shortcuts[action].trim();
    if (!raw) continue;

    const parts = raw
      .split('+')
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length < 2) {
      errors[action] =
        'Shortcut must include at least one modifier and a key (e.g. CommandOrControl+Shift+N).';
      continue;
    }

    const modifiers = parts.slice(0, -1);
    const key = parts[parts.length - 1] ?? '';
    const hasValidModifiers = modifiers.every((m) =>
      VALID_MODIFIERS.has(m.toLowerCase()),
    );
    const hasValidKey = /^[A-Za-z0-9]$|^F([1-9]|1[0-2])$|^(Space|Enter|Tab|Escape|Backspace|Delete|Up|Down|Left|Right)$/i.test(
      key,
    );

    if (!hasValidModifiers || !hasValidKey) {
      errors[action] =
        'Invalid shortcut syntax. Use modifiers like CommandOrControl+Shift+K.';
      continue;
    }

    const normalizeModifier = (mod: string): string => {
      const lower = mod.toLowerCase();
      if (lower === 'ctrl') return 'control';
      if (lower === 'cmd' || lower === 'meta') return 'command';
      if (lower === 'option') return 'alt';
      if (lower === 'cmdorctrl') return 'commandorcontrol';
      return lower;
    };
    const canonicalModifiers = modifiers.map(normalizeModifier).sort();
    const canonical = [...canonicalModifiers, key.toLowerCase()].join('+');
    const existingAction = seen.get(canonical);
    if (existingAction) {
      errors[action] = `Conflicts with "${existingAction}" shortcut.`;
    } else {
      seen.set(canonical, action);
    }
  }

  return errors;
}

interface DesktopSettingsState {
  launchAtStartup: boolean;
  minimizeToTray: boolean;
  rememberWindowState: boolean;
  quickNoteDefaultFolderId: string | null;
  shortcuts: DesktopShortcutsMap;
  shortcutErrors: Record<DesktopShortcutAction, string | null>;
  notificationCategories: NotificationCategoriesState;
  habitReminderHour: number;
  autostartSyncing: boolean;
  autostartError: string | null;

  localCodeExecutionEnabled: boolean;
  cCompilerPath: string;
  cppCompilerPath: string;
  pythonPath: string;
  codeExecutionTimeoutMs: number;

  autoBackupEnabled: boolean;
  autoBackupDirectory: string | null;
  autoBackupSchedule: AutoBackupSchedule;
  autoBackupRetentionCount: number;
  lastAutoBackupAt: string | null;

  hydrateNativePreferences: () => Promise<void>;
  setLaunchAtStartup: (enabled: boolean) => Promise<void>;
  setMinimizeToTray: (enabled: boolean) => Promise<void>;
  setRememberWindowState: (enabled: boolean) => void;
  setQuickNoteDefaultFolderId: (folderId: string | null) => void;
  setShortcut: (
    action: DesktopShortcutAction,
    accelerator: string,
  ) => Promise<void>;
  resetShortcuts: () => Promise<void>;
  applyShortcutsToNative: (
    override?: DesktopShortcutsMap,
  ) => Promise<DesktopShortcutBindingResult[]>;
  setNotificationCategory: (
    category: NotificationCategory,
    enabled: boolean,
  ) => void;
  setHabitReminderHour: (hour: number) => void;

  setLocalCodeExecutionEnabled: (enabled: boolean) => void;
  setToolchainPath: (
    lang: 'c' | 'cpp' | 'python',
    value: string,
  ) => void;
  setCodeExecutionTimeoutMs: (timeoutMs: number) => void;

  setAutoBackupEnabled: (enabled: boolean) => void;
  setAutoBackupDirectory: (directory: string | null) => void;
  setAutoBackupSchedule: (schedule: AutoBackupSchedule) => void;
  setAutoBackupRetentionCount: (count: number) => void;
  setLastAutoBackupAt: (iso: string | null) => void;
}

export const useDesktopSettingsStore = create<DesktopSettingsState>()(
  persist(
    (set, get) => ({
      launchAtStartup: false,
      minimizeToTray: true,
      rememberWindowState: true,
      quickNoteDefaultFolderId: null,
      shortcuts: { ...DEFAULT_DESKTOP_SHORTCUTS },
      shortcutErrors: {
        openNexus: null,
        quickNote: null,
        toggleFocus: null,
        globalSearch: null,
      },
      notificationCategories: { ...DEFAULT_NOTIFICATION_CATEGORIES },
      habitReminderHour: 19,
      autostartSyncing: false,
      autostartError: null,

      localCodeExecutionEnabled: false,
      cCompilerPath: '',
      cppCompilerPath: '',
      pythonPath: '',
      codeExecutionTimeoutMs: 10_000,

      autoBackupEnabled: false,
      autoBackupDirectory: null,
      autoBackupSchedule: 'daily',
      autoBackupRetentionCount: 7,
      lastAutoBackupAt: null,

      hydrateNativePreferences: async () => {
        const platform = getPlatform();
        if (!platform.runtime.isDesktop || !platform.desktop) return;

        await platform.desktop
          .setWindowBehavior({ minimizeToTray: get().minimizeToTray })
          .catch(() => undefined);

        try {
          const enabled = await platform.desktop.getAutostartEnabled();
          set({ launchAtStartup: enabled, autostartError: null });
        } catch {
          // Autostart query may fail on unsupported Linux sandbox environments
        }

        await get().applyShortcutsToNative();
      },

      setLaunchAtStartup: async (enabled) => {
        const platform = getPlatform();
        set({ autostartSyncing: true, autostartError: null });
        try {
          if (platform.runtime.isDesktop && platform.desktop) {
            await platform.desktop.setAutostartEnabled(enabled);
          }
          set({ launchAtStartup: enabled, autostartSyncing: false });
        } catch (err) {
          set({
            autostartSyncing: false,
            autostartError:
              err instanceof Error
                ? err.message
                : 'Unable to update startup registration.',
          });
        }
      },

      setMinimizeToTray: async (enabled) => {
        set({ minimizeToTray: enabled });
        const platform = getPlatform();
        if (platform.runtime.isDesktop && platform.desktop) {
          await platform.desktop
            .setWindowBehavior({ minimizeToTray: enabled })
            .catch(() => undefined);
        }
      },

      setRememberWindowState: (enabled) => set({ rememberWindowState: enabled }),

      setQuickNoteDefaultFolderId: (folderId) =>
        set({ quickNoteDefaultFolderId: folderId }),

      setShortcut: async (action, accelerator) => {
        const nextShortcuts: DesktopShortcutsMap = {
          ...get().shortcuts,
          [action]: accelerator,
        };
        set({ shortcuts: nextShortcuts });
        await get().applyShortcutsToNative(nextShortcuts);
      },

      resetShortcuts: async () => {
        const defaults = { ...DEFAULT_DESKTOP_SHORTCUTS };
        set({ shortcuts: defaults });
        await get().applyShortcutsToNative(defaults);
      },

      applyShortcutsToNative: async (override) => {
        const shortcuts = override ?? get().shortcuts;
        const localErrors = validateDesktopShortcuts(shortcuts);
        const hasLocalError = Object.values(localErrors).some(Boolean);

        const nextErrors: Record<DesktopShortcutAction, string | null> = {
          ...localErrors,
        };

        const platform = getPlatform();
        if (!platform.runtime.isDesktop || !platform.desktop) {
          set({ shortcutErrors: nextErrors });
          return [];
        }

        const config: DesktopShortcutConfig = {
          openNexus: localErrors.openNexus ? null : shortcuts.openNexus.trim() || null,
          quickNote: localErrors.quickNote ? null : shortcuts.quickNote.trim() || null,
          toggleFocus: localErrors.toggleFocus ? null : shortcuts.toggleFocus.trim() || null,
          globalSearch: localErrors.globalSearch ? null : shortcuts.globalSearch.trim() || null,
        };

        try {
          const results = await platform.desktop.syncGlobalShortcuts(config);
          for (const res of results) {
            if (!res.ok) {
              nextErrors[res.action] =
                res.error ?? 'Failed to register global shortcut.';
            } else if (!hasLocalError || !nextErrors[res.action]) {
              nextErrors[res.action] = null;
            }
          }
          set({ shortcutErrors: nextErrors });
          return results;
        } catch (err) {
          const msg =
            err instanceof Error
              ? err.message
              : 'Global shortcuts unavailable on this desktop session.';
          if (!nextErrors.openNexus) nextErrors.openNexus = msg;
          set({ shortcutErrors: nextErrors });
          return [];
        }
      },

      setNotificationCategory: (category, enabled) =>
        set((state) => ({
          notificationCategories: {
            ...state.notificationCategories,
            [category]: enabled,
          },
        })),

      setHabitReminderHour: (hour) =>
        set({
          habitReminderHour: Math.max(0, Math.min(23, Math.floor(hour))),
        }),

      setLocalCodeExecutionEnabled: (enabled) =>
        set({ localCodeExecutionEnabled: enabled }),

      setToolchainPath: (lang, value) =>
        set(
          lang === 'c'
            ? { cCompilerPath: value }
            : lang === 'cpp'
              ? { cppCompilerPath: value }
              : { pythonPath: value },
        ),

      setCodeExecutionTimeoutMs: (timeoutMs) =>
        set({
          codeExecutionTimeoutMs: Math.max(
            1_000,
            Math.min(60_000, Math.floor(timeoutMs)),
          ),
        }),

      setAutoBackupEnabled: (enabled) => set({ autoBackupEnabled: enabled }),
      setAutoBackupDirectory: (directory) =>
        set({ autoBackupDirectory: directory }),
      setAutoBackupSchedule: (schedule) => set({ autoBackupSchedule: schedule }),
      setAutoBackupRetentionCount: (count) =>
        set({
          autoBackupRetentionCount: Math.max(1, Math.min(90, Math.floor(count))),
        }),
      setLastAutoBackupAt: (iso) => set({ lastAutoBackupAt: iso }),
    }),
    {
      name: DESKTOP_SETTINGS_STORAGE_KEY,
      partialize: (state) => ({
        launchAtStartup: state.launchAtStartup,
        minimizeToTray: state.minimizeToTray,
        rememberWindowState: state.rememberWindowState,
        quickNoteDefaultFolderId: state.quickNoteDefaultFolderId,
        shortcuts: state.shortcuts,
        notificationCategories: state.notificationCategories,
        habitReminderHour: state.habitReminderHour,
        localCodeExecutionEnabled: state.localCodeExecutionEnabled,
        cCompilerPath: state.cCompilerPath,
        cppCompilerPath: state.cppCompilerPath,
        pythonPath: state.pythonPath,
        codeExecutionTimeoutMs: state.codeExecutionTimeoutMs,
        autoBackupEnabled: state.autoBackupEnabled,
        autoBackupDirectory: state.autoBackupDirectory,
        autoBackupSchedule: state.autoBackupSchedule,
        autoBackupRetentionCount: state.autoBackupRetentionCount,
        lastAutoBackupAt: state.lastAutoBackupAt,
      }),
    },
  ),
);
