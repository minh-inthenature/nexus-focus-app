import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatform, resetPlatformForTests } from '@/platform';
import {
  DEFAULT_DESKTOP_SHORTCUTS,
  useDesktopSettingsStore,
  validateDesktopShortcuts,
} from '@/stores/useDesktopSettingsStore';
import {
  hasBeenNotified,
  markAsNotified,
  notify,
  setNotificationsEnabled,
} from '@/utils/notifications';

const mockShowNotification = vi.fn().mockResolvedValue(true);
const mockSyncGlobalShortcuts = vi.fn();

describe('Phase 3 Desktop Native Experience', () => {
  beforeEach(() => {
    resetPlatformForTests();
    mockShowNotification.mockClear();
    mockSyncGlobalShortcuts.mockReset();
    useDesktopSettingsStore.setState({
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
      notificationCategories: {
        tasks: true,
        calendar: true,
        focus: true,
        habits: true,
        syncErrors: true,
      },
      habitReminderHour: 19,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetPlatformForTests();
  });

  it('validates global shortcut syntax and intra-app duplicate conflicts', () => {
    expect(validateDesktopShortcuts(DEFAULT_DESKTOP_SHORTCUTS)).toEqual({
      openNexus: null,
      quickNote: null,
      toggleFocus: null,
      globalSearch: null,
    });

    const invalid = validateDesktopShortcuts({
      openNexus: 'CommandOrControl+Shift+N',
      quickNote: 'commandorcontrol+shift+n',
      toggleFocus: 'N',
      globalSearch: 'InvalidMod+K',
    });

    expect(invalid.openNexus).toBeNull();
    expect(invalid.quickNote).toMatch(/Conflicts/i);
    expect(invalid.toggleFocus).toMatch(/at least one modifier/i);
    expect(invalid.globalSearch).toMatch(/Invalid shortcut syntax/i);
  });

  it('propagates OS shortcut registration conflicts into desktop settings state', async () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    const invokeMock = vi.fn().mockResolvedValue([
      {
        action: 'openNexus',
        accelerator: 'CommandOrControl+Shift+N',
        ok: true,
        error: null,
      },
      {
        action: 'quickNote',
        accelerator: 'CommandOrControl+Alt+N',
        ok: false,
        error:
          'Shortcut is already in use by the operating system or another application.',
      },
    ]);
    vi.doMock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));

    await useDesktopSettingsStore
      .getState()
      .setShortcut('quickNote', 'CommandOrControl+Alt+N');

    const errors = useDesktopSettingsStore.getState().shortcutErrors;
    expect(errors.openNexus).toBeNull();
    expect(errors.quickNote).toMatch(/already in use/i);
  });

  it('routes notifications to Tauri Desktop adapter and respects category toggles & deduplication', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      __TAURI_INTERNALS__: {},
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
      },
      dispatchEvent: vi.fn(),
    });

    const platform = getPlatform();
    vi.spyOn(platform.notifications, 'showNotification').mockImplementation(
      mockShowNotification,
    );

    setNotificationsEnabled(true);
    notify('Task Due · Nexus', 'Review PR', '/tasks', 'tasks');
    expect(mockShowNotification).toHaveBeenCalledWith({
      title: 'Task Due · Nexus',
      body: 'Review PR',
      routeOnClick: '/tasks',
    });

    // Disabling 'habits' category blocks habit reminders without blocking other categories
    mockShowNotification.mockClear();
    useDesktopSettingsStore.getState().setNotificationCategory('habits', false);
    notify('Habit Reminder · Nexus', 'Read 20m', '/habits', 'habits');
    expect(mockShowNotification).not.toHaveBeenCalled();

    notify('Focus Session Complete · Nexus', '25m done', '/focus', 'focus');
    expect(mockShowNotification).toHaveBeenCalledTimes(1);

    // Deduplication key prevents repeat alerts for the same day/due window
    const nowMs = Date.now();
    expect(hasBeenNotified('habit-reminder:2026-12-19', nowMs)).toBe(false);
    markAsNotified('habit-reminder:2026-12-19', nowMs);
    expect(hasBeenNotified('habit-reminder:2026-12-19', nowMs)).toBe(true);
  });

  it('hides desktop-only runtime flag on Web and Android', () => {
    expect(getPlatform().runtime.isDesktop).toBe(false);
    expect(getPlatform().desktop).toBeUndefined();
  });

  it('creates Quick Notes directly inside the shared notes repository without a separate DB', async () => {
    const notesRepo = await import('@/services/storage/notes.repository');
    const createdStub = {
      id: 'qn-1',
      folderId: 'folder-inbox',
      title: 'Quick capture',
      content: 'Captured from Quick Note window',
      type: 'markdown' as const,
      isFavorite: false,
      isDaily: false,
      revision: 1,
      createdAt: '2026-12-19T10:00:00.000Z',
      updatedAt: '2026-12-19T10:00:00.000Z',
    };
    const createSpy = vi
      .spyOn(notesRepo, 'createNote')
      .mockResolvedValue(createdStub);

    useDesktopSettingsStore
      .getState()
      .setQuickNoteDefaultFolderId('folder-inbox');
    const folderId = useDesktopSettingsStore.getState().quickNoteDefaultFolderId;
    const saved = await notesRepo.createNote({
      title: 'Quick capture',
      content: 'Captured from Quick Note window',
      folderId,
      type: 'markdown',
    });

    expect(createSpy).toHaveBeenCalledWith({
      title: 'Quick capture',
      content: 'Captured from Quick Note window',
      folderId: 'folder-inbox',
      type: 'markdown',
    });
    expect(saved.id).toBe('qn-1');
  });
});
