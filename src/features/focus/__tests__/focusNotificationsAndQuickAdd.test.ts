import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatform, resetPlatformForTests } from '@/platform';
import {
  IN_APP_NOTIFICATION_EVENT,
  notify,
  setNotificationsEnabled,
  type InAppNotificationToast,
} from '@/utils/notifications';
import { FOCUS_BLOCKLIST_PRESETS } from '@/services/storage/focusBlocklist.repository';
import { playCompletionChime } from '../utils/focusAudio';
import { isFocusLockInActive, useFocusStore } from '../stores/useFocusStore';

const mockCheckPermissions = vi.fn();
const mockRequestPermissions = vi.fn();
const mockSchedule = vi.fn();
const mockAddListener = vi.fn();

const mockTauriIsPermissionGranted = vi.fn();
const mockTauriSendNotification = vi.fn();
const mockTauriOnAction = vi.fn();
const mockTauriUnminimize = vi.fn().mockResolvedValue(undefined);
const mockTauriShow = vi.fn().mockResolvedValue(undefined);
const mockTauriSetFocus = vi.fn().mockResolvedValue(undefined);

vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    checkPermissions: (...args: unknown[]) => mockCheckPermissions(...args),
    requestPermissions: (...args: unknown[]) => mockRequestPermissions(...args),
    schedule: (...args: unknown[]) => mockSchedule(...args),
    addListener: (...args: unknown[]) => mockAddListener(...args),
  },
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => true,
    getPlatform: () => 'android',
  },
}));

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn().mockResolvedValue({ remove: vi.fn() }),
    getLaunchUrl: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('@capacitor/browser', () => ({
  Browser: {
    open: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('@capacitor/status-bar', () => ({
  StatusBar: {
    setStyle: vi.fn().mockResolvedValue(undefined),
    setOverlaysWebView: vi.fn().mockResolvedValue(undefined),
    setBackgroundColor: vi.fn().mockResolvedValue(undefined),
  },
  Style: { Dark: 'DARK' },
}));

vi.mock('@tauri-apps/plugin-notification', () => ({
  isPermissionGranted: (...args: unknown[]) => mockTauriIsPermissionGranted(...args),
  sendNotification: (...args: unknown[]) => mockTauriSendNotification(...args),
  onAction: (...args: unknown[]) => mockTauriOnAction(...args),
  requestPermission: vi.fn().mockResolvedValue('granted'),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    unminimize: mockTauriUnminimize,
    show: mockTauriShow,
    setFocus: mockTauriSetFocus,
  }),
}));

vi.mock('@/services', async () => {
  const actual = await vi.importActual<typeof import('@/services')>('@/services');
  return {
    ...actual,
    createFocusSession: vi.fn().mockResolvedValue({
      id: 'sess-1',
      userId: 'local',
      taskId: 'task-1',
      taskTitle: 'Write release notes',
      durationMinutes: 25,
      completedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }),
    listFocusSessions: vi.fn().mockResolvedValue([]),
  };
});

function createWindowStub(extra: Record<string, unknown> = {}) {
  const storage = new Map<string, string>();
  const target = new EventTarget();
  return {
    ...extra,
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storage.set(k, v);
      },
      removeItem: (k: string) => {
        storage.delete(k);
      },
    },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
  };
}

describe('Focus notifications & cross-platform adapters', () => {
  beforeEach(() => {
    resetPlatformForTests();
    mockCheckPermissions.mockReset();
    mockRequestPermissions.mockReset();
    mockSchedule.mockReset().mockResolvedValue(undefined);
    mockAddListener.mockReset().mockResolvedValue({ remove: vi.fn() });
    mockTauriIsPermissionGranted.mockReset().mockResolvedValue(true);
    mockTauriSendNotification.mockReset();
    mockTauriOnAction.mockReset();
    mockTauriUnminimize.mockClear();
    mockTauriShow.mockClear();
    mockTauriSetFocus.mockClear();
    useFocusStore.setState({
      phase: 'focus',
      mode: 'countdown',
      targetMinutes: 25,
      status: 'idle',
      startedAtMs: null,
      accumulatedMs: 0,
      elapsedMs: 0,
      linkedTaskId: null,
      linkedTaskTitle: null,
      lastCompletedSession: null,
      lastCompletedPhase: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetPlatformForTests();
  });

  it('maps Android Capacitor LocalNotifications permissions and schedules with extra route', async () => {
    vi.stubGlobal('window', createWindowStub());
    const platform = getPlatform();
    expect(platform.kind).toBe('android');
    expect(platform.notifications.isSupported()).toBe(true);

    mockCheckPermissions.mockResolvedValueOnce({ display: 'granted' });
    expect(await platform.notifications.getPermission()).toBe('granted');

    mockCheckPermissions.mockResolvedValueOnce({ display: 'denied' });
    expect(await platform.notifications.getPermission()).toBe('denied');

    mockCheckPermissions.mockResolvedValueOnce({ display: 'prompt' });
    expect(await platform.notifications.getPermission()).toBe('default');

    mockCheckPermissions.mockResolvedValueOnce({ display: 'prompt-with-rationale' });
    expect(await platform.notifications.getPermission()).toBe('default');

    mockRequestPermissions.mockResolvedValueOnce({ display: 'granted' });
    expect(await platform.notifications.requestPermission()).toBe('granted');

    mockCheckPermissions.mockResolvedValueOnce({ display: 'granted' });
    const sent = await platform.notifications.showNotification({
      title: 'Focus session complete (25m)',
      body: '"Write release notes" — Ready for a break?',
      routeOnClick: '/focus',
    });
    expect(sent).toBe(true);
    expect(mockSchedule).toHaveBeenCalledWith({
      notifications: [
        expect.objectContaining({
          title: 'Focus session complete (25m)',
          body: '"Write release notes" — Ready for a break?',
          extra: { routeOnClick: '/focus' },
        }),
      ],
    });
  });

  it('passes routeOnClick extra on Desktop Tauri notifications and focuses window on click', async () => {
    vi.stubGlobal('window', createWindowStub({ __TAURI_INTERNALS__: {} }));
    let actionCallback: ((event: unknown) => void) | null = null;
    mockTauriOnAction.mockImplementation(async (cb: (event: unknown) => void) => {
      actionCallback = cb;
      return { unregister: vi.fn().mockResolvedValue(undefined) };
    });

    const platform = getPlatform();
    expect(platform.kind).toBe('desktop');

    const sent = await platform.notifications.showNotification({
      title: 'Break over',
      body: 'Ready to focus again?',
      routeOnClick: '/focus',
    });
    expect(sent).toBe(true);
    expect(mockTauriSendNotification).toHaveBeenCalledWith({
      title: 'Break over',
      body: 'Ready to focus again?',
      extra: { routeOnClick: '/focus' },
    });

    const onRoute = vi.fn();
    const unsub = platform.notifications.registerClickListener?.(onRoute);
    await vi.waitFor(() => expect(actionCallback).not.toBeNull());

    actionCallback!({ notification: { extra: { routeOnClick: '/focus' } } });
    await vi.waitFor(() => {
      expect(mockTauriUnminimize).toHaveBeenCalled();
      expect(mockTauriShow).toHaveBeenCalled();
      expect(mockTauriSetFocus).toHaveBeenCalled();
      expect(onRoute).toHaveBeenCalledWith('/focus');
    });

    unsub?.();
  });

  it('emits in-app toast fallback when notifications are denied or disabled', async () => {
    const win = createWindowStub({
      __TAURI_INTERNALS__: {},
    });
    vi.stubGlobal('window', win);
    mockTauriIsPermissionGranted.mockResolvedValue(false);

    const received: InAppNotificationToast[] = [];
    win.addEventListener(IN_APP_NOTIFICATION_EVENT, (ev: Event) => {
      received.push((ev as CustomEvent<InAppNotificationToast>).detail);
    });

    setNotificationsEnabled(true);
    notify('Break over', 'Ready to focus again?', '/focus', 'focus', {
      fallbackToInApp: true,
    });

    await vi.waitFor(() => {
      expect(received).toHaveLength(1);
      expect(received[0]?.title).toBe('Break over');
      expect(received[0]?.body).toBe('Ready to focus again?');
      expect(received[0]?.category).toBe('focus');
    });
  });

  it('dispatches Focus and Break completion messages from useFocusStore.finishSession()', async () => {
    const win = createWindowStub({ __TAURI_INTERNALS__: {} });
    vi.stubGlobal('window', win);
    mockTauriIsPermissionGranted.mockResolvedValue(true);

    // 1. Focus session complete
    useFocusStore.setState({
      phase: 'focus',
      mode: 'countdown',
      targetMinutes: 25,
      status: 'running',
      startedAtMs: Date.now() - 25 * 60_000,
      accumulatedMs: 0,
      elapsedMs: 25 * 60_000,
      linkedTaskId: 'task-1',
      linkedTaskTitle: 'Write release notes',
    });
    await useFocusStore.getState().finishSession({ countFullTarget: true });

    await vi.waitFor(() => {
      expect(mockTauriSendNotification).toHaveBeenCalledWith({
        title: 'Focus session complete (25m)',
        body: '"Write release notes" — Ready for a break?',
        extra: { routeOnClick: '/focus' },
      });
    });

    // 2. Break session complete
    mockTauriSendNotification.mockClear();
    useFocusStore.setState({
      phase: 'break',
      mode: 'countdown',
      targetMinutes: 5,
      status: 'running',
      startedAtMs: Date.now() - 5 * 60_000,
      accumulatedMs: 0,
      elapsedMs: 5 * 60_000,
    });
    await useFocusStore.getState().finishSession({ countFullTarget: true });

    await vi.waitFor(() => {
      expect(mockTauriSendNotification).toHaveBeenCalledWith({
        title: 'Break over',
        body: 'Ready to focus again?',
        extra: { routeOnClick: '/focus' },
      });
    });
  });

  it('dispatches session-start notification, gates Lock-In mode selector, and manages strict/completion prefs', async () => {
    const win = createWindowStub({ __TAURI_INTERNALS__: {} });
    vi.stubGlobal('window', win);
    mockTauriIsPermissionGranted.mockResolvedValue(true);

    const store = useFocusStore.getState();
    store.setShieldPreset('strict');
    expect(useFocusStore.getState().strictLockIn).toBe(true);

    store.setCompletionSound('piano');
    expect(useFocusStore.getState().completionSound).toBe('piano');
    // Calling playCompletionChime with 'off' or 'piano' in Node without AudioContext is a safe no-op
    expect(() => playCompletionChime('off')).not.toThrow();
    expect(() => playCompletionChime('piano')).not.toThrow();

    expect(isFocusLockInActive(useFocusStore.getState())).toBe(false);

    useFocusStore.setState({
      phase: 'focus',
      mode: 'countdown',
      targetMinutes: 45,
      status: 'idle',
      linkedTaskId: 'task-1',
      linkedTaskTitle: 'Ship Phase 2',
    });
    useFocusStore.getState().start();

    expect(isFocusLockInActive(useFocusStore.getState())).toBe(true);
    await vi.waitFor(() => {
      expect(mockTauriSendNotification).toHaveBeenCalledWith({
        title: 'Focus session started',
        body: 'Locked in on "Ship Phase 2" (45m).',
        extra: { routeOnClick: '/focus' },
      });
    });

    // Disabling shield turns off fullscreen lock-in mode
    useFocusStore.getState().setShieldPreset('off');
    expect(isFocusLockInActive(useFocusStore.getState())).toBe(false);
    expect(useFocusStore.getState().strictLockIn).toBe(false);

    // Quick presets exist with expected labels
    expect(FOCUS_BLOCKLIST_PRESETS.map((p) => p.label)).toEqual([
      'Social Media',
      'Video & Entertainment',
      'All Distractions',
    ]);
    useFocusStore.getState().reset();
  });
});
