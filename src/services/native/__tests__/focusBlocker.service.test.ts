import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetPlatformForTests } from '@/platform';

const mockInvoke = vi.fn();
const mockPluginHasPermissions = vi.fn();
const mockPluginRequestPermissions = vi.fn();
const mockPluginStartBlocking = vi.fn();
const mockPluginStopBlocking = vi.fn();
let mockIsNativeCapacitor = false;

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => mockIsNativeCapacitor,
    getPlatform: () => (mockIsNativeCapacitor ? 'android' : 'web'),
  },
  registerPlugin: () => ({
    hasPermissions: (...args: unknown[]) => mockPluginHasPermissions(...args),
    requestPermissions: (...args: unknown[]) => mockPluginRequestPermissions(...args),
    startBlocking: (...args: unknown[]) => mockPluginStartBlocking(...args),
    stopBlocking: (...args: unknown[]) => mockPluginStopBlocking(...args),
  }),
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

import {
  getFocusBlockerService,
  resetFocusBlockerForTests,
} from '../focusBlocker.service';

function createWindowStub(extra: Record<string, unknown> = {}) {
  const target = new EventTarget();
  return {
    ...extra,
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  };
}

describe('focusBlockerService platform abstraction', () => {
  beforeEach(() => {
    mockIsNativeCapacitor = false;
    mockInvoke.mockReset();
    mockPluginHasPermissions.mockReset();
    mockPluginRequestPermissions.mockReset();
    mockPluginStartBlocking.mockReset();
    mockPluginStopBlocking.mockReset();
    resetPlatformForTests();
    resetFocusBlockerForTests();
  });

  afterEach(() => {
    resetFocusBlockerForTests();
    resetPlatformForTests();
    vi.unstubAllGlobals();
  });

  it('uses Web/PWA fallback with unsupported OS blocking and beforeunload guard', async () => {
    const win = createWindowStub();
    vi.stubGlobal('window', win);

    const service = getFocusBlockerService();
    expect(service.runtime).toBe('web');
    expect(service.supportsNativeBlocking).toBe(false);

    const perm = await service.hasPermissions();
    expect(perm.granted).toBe(false);
    expect(perm.status).toBe('unsupported');
    expect(perm.reason).toMatch(/Browsers cannot block/i);

    const res = await service.startBlocking(['x.com', 'youtube.com'], Date.now() + 60_000);
    expect(res.active).toBe(true);
    expect(res.mode).toBe('web_lockin');
    expect(res.blockedCount).toBe(2);

    const eventWhileActive = new Event('beforeunload', { cancelable: true });
    Object.defineProperty(eventWhileActive, 'returnValue', {
      writable: true,
      value: undefined,
    });
    win.dispatchEvent(eventWhileActive);
    expect(eventWhileActive.defaultPrevented).toBe(true);

    await service.stopBlocking();
    expect(service.getStatus().active).toBe(false);

    const eventAfterStop = new Event('beforeunload', { cancelable: true });
    win.dispatchEvent(eventAfterStop);
    expect(eventAfterStop.defaultPrevented).toBe(false);
  });

  it('routes Desktop calls through Tauri focus_blocker IPC commands', async () => {
    vi.stubGlobal('window', createWindowStub({ __TAURI_INTERNALS__: {} }));
    mockInvoke
      .mockResolvedValueOnce({
        granted: false,
        status: 'prompt',
        hostsWritable: false,
      })
      .mockResolvedValueOnce({
        granted: true,
        status: 'granted',
        hostsWritable: false,
      })
      .mockResolvedValueOnce({
        active: true,
        blockedCount: 2,
        mode: 'desktop_focus_window',
      })
      .mockResolvedValueOnce(undefined);

    const service = getFocusBlockerService();
    expect(service.runtime).toBe('desktop');
    expect(service.supportsNativeBlocking).toBe(true);

    const initial = await service.hasPermissions();
    expect(initial.granted).toBe(false);
    expect(initial.hostsWritable).toBe(false);
    expect(mockInvoke).toHaveBeenNthCalledWith(1, 'desktop_focus_blocker_status');

    const granted = await service.requestPermissions();
    expect(granted.granted).toBe(true);
    expect(mockInvoke).toHaveBeenNthCalledWith(
      2,
      'desktop_focus_blocker_request_permissions',
    );

    const started = await service.startBlocking(['reddit.com', 'x.com'], 123456);
    expect(started.active).toBe(true);
    expect(started.mode).toBe('desktop_focus_window');
    expect(mockInvoke).toHaveBeenNthCalledWith(3, 'desktop_focus_blocker_start', {
      domains: ['reddit.com', 'x.com'],
      endTimeMs: 123456,
    });

    await service.stopBlocking();
    expect(mockInvoke).toHaveBeenNthCalledWith(4, 'desktop_focus_blocker_stop');
  });

  it('routes Android calls through NexusFocusBlocker plugin and degrades gracefully', async () => {
    mockIsNativeCapacitor = true;
    vi.stubGlobal('window', createWindowStub());

    mockPluginHasPermissions.mockResolvedValueOnce({
      granted: false,
      status: 'prompt',
      usageAccessGranted: false,
      accessibilityGranted: false,
    });
    mockPluginRequestPermissions.mockResolvedValueOnce({
      granted: true,
      status: 'granted',
      usageAccessGranted: true,
      accessibilityGranted: false,
    });
    mockPluginStartBlocking.mockResolvedValueOnce({
      active: true,
      blockedCount: 1,
    });
    mockPluginStopBlocking.mockResolvedValueOnce(undefined);

    const service = getFocusBlockerService();
    expect(service.runtime).toBe('android');
    expect(service.supportsNativeBlocking).toBe(true);

    const perm = await service.hasPermissions();
    expect(perm.granted).toBe(false);
    expect(perm.status).toBe('prompt');

    const requested = await service.requestPermissions();
    expect(requested.granted).toBe(true);
    expect(requested.usageAccessGranted).toBe(true);

    const started = await service.startBlocking(['tiktok.com'], 999999);
    expect(started.active).toBe(true);
    expect(started.mode).toBe('android_accessibility');

    await service.stopBlocking();
    expect(mockPluginStopBlocking).toHaveBeenCalledTimes(1);

    // Graceful degradation if plugin throws
    mockPluginStartBlocking.mockRejectedValueOnce(new Error('not implemented'));
    const fallback = await service.startBlocking(['tiktok.com'], null);
    expect(fallback.active).toBe(false);
    expect(fallback.mode).toBe('noop');
  });
});
