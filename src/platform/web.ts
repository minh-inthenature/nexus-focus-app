import { getPlatformRuntimeInfo, isAllowedExternalUrl } from './runtime';
import type {
  PlatformAdapter,
  PlatformNotificationPermission,
  SaveFileOptions,
  SaveFileResult,
} from './types';

function hasWebNotificationApi(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function triggerBrowserBlobDownload(
  options: SaveFileOptions,
): SaveFileResult {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return { saved: false };
  }
  const blob =
    options.data instanceof Blob
      ? options.data
      : new Blob(
          [
            typeof options.data === 'string'
              ? options.data
              : new Uint8Array(options.data),
          ],
          { type: options.mimeType ?? 'application/octet-stream' },
        );
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = options.defaultFileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { saved: true };
}

/**
 * Standard browser / PWA platform adapter.
 */
export function createWebPlatformAdapter(): PlatformAdapter {
  const runtime = getPlatformRuntimeInfo('web');

  return {
    kind: 'web',
    runtime,
    auth: {
      async openExternalAuthUrl(url: string): Promise<void> {
        if (!isAllowedExternalUrl(url)) {
          throw new Error('Blocked unsupported external authentication URL.');
        }
        window.location.assign(url);
      },
      async closeExternalAuthBrowser(): Promise<void> {
        // No-op on standard web browsers
      },
      registerNativeOAuthListener(): () => void {
        return () => {};
      },
    },
    lifecycle: {
      async configureNativeChrome(): Promise<void> {
        // Web chrome uses standard HTML/CSS theme-color meta tags
      },
      async registerServiceWorkerIfSupported(): Promise<void> {
        if (
          import.meta.env.PROD &&
          typeof navigator !== 'undefined' &&
          'serviceWorker' in navigator
        ) {
          const register = () => {
            navigator.serviceWorker.register('/sw.js').catch(() => {
              // Non-fatal: app functions cleanly without SW registration
            });
          };
          if (document.readyState === 'complete') {
            register();
          } else {
            window.addEventListener('load', register, { once: true });
          }
        }
      },
      async openExternalUrl(url: string): Promise<void> {
        if (!isAllowedExternalUrl(url)) return;
        window.open(url, '_blank', 'noopener,noreferrer');
      },
      installExternalLinkHandler(): () => void {
        return () => {};
      },
      installBeforeCloseHandler(): () => void {
        return () => {};
      },
    },
    notifications: {
      isSupported(): boolean {
        return hasWebNotificationApi();
      },
      async getPermission(): Promise<PlatformNotificationPermission> {
        if (!hasWebNotificationApi()) return 'unsupported';
        return window.Notification.permission;
      },
      async requestPermission(): Promise<PlatformNotificationPermission> {
        if (!hasWebNotificationApi()) return 'unsupported';
        try {
          return await window.Notification.requestPermission();
        } catch {
          return window.Notification.permission;
        }
      },
      async showNotification(payload): Promise<boolean> {
        if (
          !hasWebNotificationApi() ||
          window.Notification.permission !== 'granted'
        ) {
          return false;
        }
        try {
          new window.Notification(payload.title, {
            body: payload.body,
            icon: '/favicon.svg',
            badge: '/favicon.svg',
          });
          return true;
        } catch {
          // Android Chrome mobile web / PWA rejects `new Notification()` and requires SW registration
          if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
            try {
              const registration = await navigator.serviceWorker.ready;
              await registration.showNotification(payload.title, {
                body: payload.body,
                icon: '/favicon.svg',
                badge: '/favicon.svg',
                data: { route: payload.routeOnClick },
              });
              return true;
            } catch {
              return false;
            }
          }
          return false;
        }
      },
    },
    filesystem: {
      async saveFile(options) {
        return triggerBrowserBlobDownload(options);
      },
      async pickFiles() {
        return [];
      },
      async pickDirectoryFiles() {
        return null;
      },
      async pickDirectoryPath() {
        return null;
      },
    },
  };
}
