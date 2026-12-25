import { registerPlugin } from '@capacitor/core';
import { detectPlatformKind, type PlatformKind } from '@/platform';

export type FocusBlockerPermissionState =
  | 'granted'
  | 'denied'
  | 'prompt'
  | 'unsupported';

export interface FocusBlockerPermissionStatus {
  readonly granted: boolean;
  readonly status: FocusBlockerPermissionState;
  readonly reason?: string;
  readonly hostsWritable?: boolean;
  readonly usageAccessGranted?: boolean;
  readonly accessibilityGranted?: boolean;
}

export interface FocusBlockerSessionResult {
  readonly active: boolean;
  readonly mode:
    | 'web_lockin'
    | 'desktop_focus_window'
    | 'android_accessibility'
    | 'noop';
  readonly blockedCount: number;
  readonly message?: string;
}

export interface FocusBlockerRuntimeState {
  readonly active: boolean;
  readonly blockedEntries: readonly string[];
  readonly endTimeMs: number | null;
  readonly runtime: PlatformKind;
}

export interface FocusBlockerService {
  readonly runtime: PlatformKind;
  readonly supportsNativeBlocking: boolean;
  readonly capabilitiesSummary: string;
  hasPermissions(): Promise<FocusBlockerPermissionStatus>;
  requestPermissions(): Promise<FocusBlockerPermissionStatus>;
  startBlocking(
    blocklist: readonly string[],
    endTimeMs: number | null,
  ): Promise<FocusBlockerSessionResult>;
  stopBlocking(): Promise<void>;
  getStatus(): FocusBlockerRuntimeState;
}

interface NexusFocusBlockerPlugin {
  hasPermissions(): Promise<{
    granted: boolean;
    status?: string;
    usageAccessGranted?: boolean;
    accessibilityGranted?: boolean;
  }>;
  requestPermissions(): Promise<{
    granted: boolean;
    status?: string;
    usageAccessGranted?: boolean;
    accessibilityGranted?: boolean;
  }>;
  startBlocking(options: {
    blocklist: string[];
    endTimeMs: number | null;
  }): Promise<{
    active: boolean;
    blockedCount?: number;
    message?: string;
  }>;
  stopBlocking(): Promise<void>;
}

const WEB_UNSUPPORTED_REASON =
  'Browsers cannot block other OS apps directly. Using Strict Lock-In, Tab Title countdown, Leave-page warning, and Notifications.';

function mapPermissionState(raw: string | undefined, granted: boolean): FocusBlockerPermissionState {
  if (granted || raw === 'granted') return 'granted';
  if (raw === 'denied') return 'denied';
  if (raw === 'unsupported') return 'unsupported';
  return 'prompt';
}

function attachBeforeUnloadGuard(
  current: ((event: BeforeUnloadEvent) => void) | null,
): (event: BeforeUnloadEvent) => void {
  if (current) return current;
  const handler = (event: BeforeUnloadEvent) => {
    event.preventDefault();
    event.returnValue = '';
  };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('beforeunload', handler);
  }
  return handler;
}

function detachBeforeUnloadGuard(
  current: ((event: BeforeUnloadEvent) => void) | null,
): null {
  if (current && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
    window.removeEventListener('beforeunload', current);
  }
  return null;
}

function createWebFocusBlocker(): FocusBlockerService {
  let active = false;
  let blockedEntries: string[] = [];
  let endTimeMs: number | null = null;
  let unloadHandler: ((event: BeforeUnloadEvent) => void) | null = null;

  return {
    runtime: 'web',
    supportsNativeBlocking: false,
    capabilitiesSummary:
      'Strict Lock-In, Tab Title countdown, Leave-page warning & Notifications',
    async hasPermissions() {
      return {
        granted: false,
        status: 'unsupported',
        reason: WEB_UNSUPPORTED_REASON,
      };
    },
    async requestPermissions() {
      return {
        granted: false,
        status: 'unsupported',
        reason: WEB_UNSUPPORTED_REASON,
      };
    },
    async startBlocking(blocklist, nextEndTimeMs) {
      active = true;
      blockedEntries = [...blocklist];
      endTimeMs = nextEndTimeMs;
      unloadHandler = attachBeforeUnloadGuard(unloadHandler);
      return {
        active: true,
        mode: 'web_lockin',
        blockedCount: blockedEntries.length,
        message: 'Leave-page warning and Lock-In mode active.',
      };
    },
    async stopBlocking() {
      active = false;
      blockedEntries = [];
      endTimeMs = null;
      unloadHandler = detachBeforeUnloadGuard(unloadHandler);
    },
    getStatus() {
      return {
        active,
        blockedEntries,
        endTimeMs,
        runtime: 'web',
      };
    },
  };
}

function createAndroidFocusBlocker(): FocusBlockerService {
  const plugin = registerPlugin<NexusFocusBlockerPlugin>('NexusFocusBlocker');
  let active = false;
  let blockedEntries: string[] = [];
  let endTimeMs: number | null = null;

  return {
    runtime: 'android',
    supportsNativeBlocking: true,
    capabilitiesSummary:
      'Android Accessibility Services & Usage Access foreground blocker',
    async hasPermissions() {
      try {
        const res = await plugin.hasPermissions();
        const granted = Boolean(res?.granted);
        return {
          granted,
          status: mapPermissionState(res?.status, granted),
          usageAccessGranted: res?.usageAccessGranted,
          accessibilityGranted: res?.accessibilityGranted,
        };
      } catch {
        return {
          granted: false,
          status: 'prompt',
          reason:
            'Grant Accessibility Services or Usage Access to block distracting apps during Focus sessions.',
        };
      }
    },
    async requestPermissions() {
      try {
        const res = await plugin.requestPermissions();
        const granted = Boolean(res?.granted);
        return {
          granted,
          status: mapPermissionState(res?.status, granted),
          usageAccessGranted: res?.usageAccessGranted,
          accessibilityGranted: res?.accessibilityGranted,
        };
      } catch {
        return {
          granted: false,
          status: 'prompt',
          reason:
            'Open Android Accessibility or Usage Access settings to enable distraction blocking.',
        };
      }
    },
    async startBlocking(blocklist, nextEndTimeMs) {
      blockedEntries = [...blocklist];
      endTimeMs = nextEndTimeMs;
      try {
        const res = await plugin.startBlocking({
          blocklist: blockedEntries,
          endTimeMs,
        });
        active = Boolean(res?.active);
        return {
          active,
          mode: 'android_accessibility',
          blockedCount: res?.blockedCount ?? blockedEntries.length,
          ...(res?.message ? { message: res.message } : {}),
        };
      } catch {
        active = false;
        return {
          active: false,
          mode: 'noop',
          blockedCount: 0,
          message: 'Native Android blocker plugin unavailable in this runtime.',
        };
      }
    },
    async stopBlocking() {
      active = false;
      blockedEntries = [];
      endTimeMs = null;
      try {
        await plugin.stopBlocking();
      } catch {
        // Non-fatal if native plugin is unavailable
      }
    },
    getStatus() {
      return {
        active,
        blockedEntries,
        endTimeMs,
        runtime: 'android',
      };
    },
  };
}

interface TauriBlockerStatusDto {
  granted: boolean;
  status: string;
  hostsWritable?: boolean;
  focusWindowSupported?: boolean;
  active?: boolean;
  blockedDomains?: string[];
}

interface TauriBlockerStartDto {
  active: boolean;
  blockedCount: number;
  mode?: string;
}

function createDesktopFocusBlocker(): FocusBlockerService {
  let active = false;
  let blockedEntries: string[] = [];
  let endTimeMs: number | null = null;
  let unloadHandler: ((event: BeforeUnloadEvent) => void) | null = null;

  return {
    runtime: 'desktop',
    supportsNativeBlocking: true,
    capabilitiesSummary:
      'Desktop Focus Window Lock-In & local hosts-file hook (optional elevation)',
    async hasPermissions() {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const res = await invoke<TauriBlockerStatusDto>(
          'desktop_focus_blocker_status',
        );
        const granted = Boolean(res?.granted);
        return {
          granted,
          status: mapPermissionState(res?.status, granted),
          hostsWritable: res?.hostsWritable,
          reason: res?.hostsWritable
            ? 'Hosts-file and Focus Window hooks are available.'
            : 'Focus Window Lock-In is ready. OS hosts-file blocking requires elevated permissions.',
        };
      } catch {
        return {
          granted: false,
          status: 'prompt',
          reason: 'Enable Desktop Focus Window Lock-In permissions.',
        };
      }
    },
    async requestPermissions() {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const res = await invoke<TauriBlockerStatusDto>(
          'desktop_focus_blocker_request_permissions',
        );
        const granted = Boolean(res?.granted);
        return {
          granted,
          status: mapPermissionState(res?.status, granted),
          hostsWritable: res?.hostsWritable,
          reason: res?.hostsWritable
            ? 'Hosts-file and Focus Window hooks are active.'
            : 'Focus Window Lock-In enabled. Hosts-file blocking remains non-destructive without admin rights.',
        };
      } catch {
        return {
          granted: false,
          status: 'prompt',
          reason: 'Could not enable desktop blocking permissions.',
        };
      }
    },
    async startBlocking(blocklist, nextEndTimeMs) {
      blockedEntries = [...blocklist];
      endTimeMs = nextEndTimeMs;
      unloadHandler = attachBeforeUnloadGuard(unloadHandler);
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const res = await invoke<TauriBlockerStartDto>(
          'desktop_focus_blocker_start',
          {
            domains: blockedEntries,
            endTimeMs,
          },
        );
        active = Boolean(res?.active);
        return {
          active,
          mode: 'desktop_focus_window',
          blockedCount: res?.blockedCount ?? blockedEntries.length,
        };
      } catch {
        active = true;
        return {
          active: true,
          mode: 'web_lockin',
          blockedCount: blockedEntries.length,
          message: 'Falling back to in-app Lock-In guard.',
        };
      }
    },
    async stopBlocking() {
      active = false;
      blockedEntries = [];
      endTimeMs = null;
      unloadHandler = detachBeforeUnloadGuard(unloadHandler);
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('desktop_focus_blocker_stop');
      } catch {
        // Non-fatal in unit-test environments
      }
    },
    getStatus() {
      return {
        active,
        blockedEntries,
        endTimeMs,
        runtime: 'desktop',
      };
    },
  };
}

let cachedService: FocusBlockerService | null = null;
let cachedRuntime: PlatformKind | null = null;

/**
 * Returns the runtime-appropriate `FocusBlockerService` (Web/PWA, Tauri
 * Desktop, or Capacitor Android), automatically re-creating if runtime changes.
 */
export function getFocusBlockerService(): FocusBlockerService {
  const runtime = detectPlatformKind();
  if (cachedService && cachedRuntime === runtime) {
    return cachedService;
  }
  cachedRuntime = runtime;
  if (runtime === 'desktop') {
    cachedService = createDesktopFocusBlocker();
  } else if (runtime === 'android') {
    cachedService = createAndroidFocusBlocker();
  } else {
    cachedService = createWebFocusBlocker();
  }
  return cachedService;
}

export function resetFocusBlockerForTests(): void {
  if (cachedService) {
    void cachedService.stopBlocking();
  }
  cachedService = null;
  cachedRuntime = null;
}
