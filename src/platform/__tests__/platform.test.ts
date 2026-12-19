import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockOpenUrl = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
let mockIsNativeCapacitor = false;

vi.mock('@tauri-apps/plugin-opener', () => ({
  openUrl: mockOpenUrl,
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => mockIsNativeCapacitor,
    getPlatform: () => (mockIsNativeCapacitor ? 'android' : 'web'),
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

import {
  detectPlatformKind,
  getPlatform,
  getPlatformRuntimeInfo,
  isAllowedExternalUrl,
  isTauriDesktop,
  resetPlatformForTests,
} from '../index';
import { resolveExternalAnchorHref } from '../desktop';

describe('platform detection and adapter layer', () => {
  beforeEach(() => {
    resetPlatformForTests();
    mockIsNativeCapacitor = false;
    mockOpenUrl.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    resetPlatformForTests();
  });

  it('detects web by default when neither Tauri nor Capacitor is active', () => {
    expect(isTauriDesktop()).toBe(false);
    expect(detectPlatformKind()).toBe('web');
    expect(getPlatformRuntimeInfo()).toEqual({
      kind: 'web',
      isDesktop: false,
      isAndroid: false,
      isWeb: true,
      supportsServiceWorker: true,
    });
  });

  it('detects desktop when window.__TAURI_INTERNALS__ is present', () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });

    expect(isTauriDesktop()).toBe(true);
    expect(detectPlatformKind()).toBe('desktop');
    const platform = getPlatform();
    expect(platform.kind).toBe('desktop');
    expect(platform.runtime.supportsServiceWorker).toBe(false);
  });

  it('detects android when Capacitor native platform is active', () => {
    mockIsNativeCapacitor = true;

    expect(detectPlatformKind()).toBe('android');
    const platform = getPlatform();
    expect(platform.kind).toBe('android');
    expect(platform.runtime.supportsServiceWorker).toBe(false);
  });

  it('validates external URLs strictly against safe protocols', () => {
    expect(isAllowedExternalUrl('https://aistudio.google.com/apikey')).toBe(true);
    expect(isAllowedExternalUrl('http://127.0.0.1:5173/callback')).toBe(true);
    expect(isAllowedExternalUrl('mailto:user@example.com')).toBe(true);

    expect(isAllowedExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedExternalUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isAllowedExternalUrl('file:///C:/Windows/System32/calc.exe')).toBe(false);
    expect(isAllowedExternalUrl('')).toBe(false);
    expect(isAllowedExternalUrl('not-a-valid-url')).toBe(false);
  });

  it('routes safe external URLs through tauri-plugin-opener on desktop', async () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    const platform = getPlatform();

    await platform.lifecycle.openExternalUrl('https://example.com/docs');
    expect(mockOpenUrl).toHaveBeenCalledWith('https://example.com/docs');

    mockOpenUrl.mockClear();
    await platform.lifecycle.openExternalUrl('javascript:alert(1)');
    expect(mockOpenUrl).not.toHaveBeenCalled();
  });

  it('registers /sw.js only on web PROD and skips on desktop and android', async () => {
    const registerSpy = vi.fn().mockResolvedValue(undefined);
    vi.stubEnv('PROD', true);
    vi.stubGlobal('navigator', { serviceWorker: { register: registerSpy } });
    vi.stubGlobal('document', { readyState: 'complete' });
    vi.stubGlobal('window', {});

    await getPlatform().lifecycle.registerServiceWorkerIfSupported();
    expect(registerSpy).toHaveBeenCalledWith('/sw.js');

    registerSpy.mockClear();
    resetPlatformForTests();
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    await getPlatform().lifecycle.registerServiceWorkerIfSupported();
    expect(registerSpy).not.toHaveBeenCalled();

    resetPlatformForTests();
    vi.stubGlobal('window', {});
    mockIsNativeCapacitor = true;
    await getPlatform().lifecycle.registerServiceWorkerIfSupported();
    expect(registerSpy).not.toHaveBeenCalled();
  });

  it('classifies external anchors vs internal SPA routes and special schemes', () => {
    const origin = 'http://tauri.localhost';
    const current = 'http://tauri.localhost/notes/123';

    expect(
      resolveExternalAnchorHref(
        { rawHref: 'https://example.com', target: '_blank', hasDownload: false },
        current,
        origin,
      ),
    ).toBe('https://example.com/');

    expect(
      resolveExternalAnchorHref(
        { rawHref: 'https://example.com/page', target: null, hasDownload: false },
        current,
        origin,
      ),
    ).toBe('https://example.com/page');

    expect(
      resolveExternalAnchorHref(
        { rawHref: '/calendar', target: null, hasDownload: false },
        current,
        origin,
      ),
    ).toBeNull();

    expect(
      resolveExternalAnchorHref(
        { rawHref: '#section-1', target: null, hasDownload: false },
        current,
        origin,
      ),
    ).toBeNull();

    expect(
      resolveExternalAnchorHref(
        { rawHref: 'nexus-attachment://att-1', target: null, hasDownload: false },
        current,
        origin,
      ),
    ).toBeNull();

    expect(
      resolveExternalAnchorHref(
        { rawHref: 'blob:http://tauri.localhost/abc', target: null, hasDownload: true },
        current,
        origin,
      ),
    ).toBeNull();
  });
});
