import {
  closeExternalAuthBrowser,
  configureNativeStatusBar,
  openExternalAuthUrl,
  registerNativeOAuthListener,
} from '@/services/native/capacitor.service';
import { getPlatformRuntimeInfo, isAllowedExternalUrl } from './runtime';
import type {
  PlatformAdapter,
  PlatformNotificationPermission,
} from './types';
import { triggerBrowserBlobDownload } from './web';

function hasWebNotificationApi(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

function mapCapacitorPermission(
  display: string | undefined,
): PlatformNotificationPermission {
  if (display === 'granted') return 'granted';
  if (display === 'denied') return 'denied';
  if (display === 'prompt' || display === 'prompt-with-rationale') {
    return 'default';
  }
  return 'default';
}

/**
 * Capacitor Android platform adapter delegating to `capacitor.service.ts`.
 */
export function createAndroidPlatformAdapter(): PlatformAdapter {
  const runtime = getPlatformRuntimeInfo('android');

  return {
    kind: 'android',
    runtime,
    auth: {
      async openExternalAuthUrl(url: string): Promise<void> {
        if (!isAllowedExternalUrl(url)) {
          throw new Error('Blocked unsupported external authentication URL.');
        }
        await openExternalAuthUrl(url);
      },
      async closeExternalAuthBrowser(): Promise<void> {
        await closeExternalAuthBrowser();
      },
      registerNativeOAuthListener(onCallbackUrl) {
        return registerNativeOAuthListener(onCallbackUrl);
      },
    },
    lifecycle: {
      async configureNativeChrome(): Promise<void> {
        await configureNativeStatusBar();
      },
      async registerServiceWorkerIfSupported(): Promise<void> {
        // Native Capacitor builds bundle dist/ directly and do not use sw.js
      },
      async openExternalUrl(url: string): Promise<void> {
        if (!isAllowedExternalUrl(url)) return;
        await openExternalAuthUrl(url);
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
        return true;
      },
      async getPermission(): Promise<PlatformNotificationPermission> {
        try {
          const { LocalNotifications } = await import(
            '@capacitor/local-notifications'
          );
          const status = await LocalNotifications.checkPermissions();
          return mapCapacitorPermission(status.display);
        } catch {
          if (!hasWebNotificationApi()) return 'unsupported';
          return window.Notification.permission;
        }
      },
      async requestPermission(): Promise<PlatformNotificationPermission> {
        try {
          const { LocalNotifications } = await import(
            '@capacitor/local-notifications'
          );
          const status = await LocalNotifications.requestPermissions();
          return mapCapacitorPermission(status.display);
        } catch {
          if (!hasWebNotificationApi()) return 'unsupported';
          try {
            return await window.Notification.requestPermission();
          } catch {
            return window.Notification.permission;
          }
        }
      },
      async showNotification(payload): Promise<boolean> {
        try {
          const { LocalNotifications } = await import(
            '@capacitor/local-notifications'
          );
          const status = await LocalNotifications.checkPermissions();
          if (status.display !== 'granted') {
            return false;
          }
          const id = Math.floor(Date.now() % 2_147_483_647) || 1;
          await LocalNotifications.schedule({
            notifications: [
              {
                id,
                title: payload.title,
                body: payload.body,
                ...(payload.routeOnClick
                  ? { extra: { routeOnClick: payload.routeOnClick } }
                  : {}),
              },
            ],
          });
          return true;
        } catch {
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
            return false;
          }
        }
      },
      async scheduleNotification(payload): Promise<boolean> {
        try {
          const { LocalNotifications } = await import(
            '@capacitor/local-notifications'
          );
          const status = await LocalNotifications.checkPermissions();
          if (status.display !== 'granted') {
            return false;
          }
          if (typeof LocalNotifications.cancel === 'function') {
            await LocalNotifications.cancel({
              notifications: [{ id: payload.id }],
            }).catch(() => undefined);
          }
          await LocalNotifications.schedule({
            notifications: [
              {
                id: payload.id,
                title: payload.title,
                body: payload.body,
                schedule: {
                  at: new Date(payload.atMs),
                  allowWhileIdle: true,
                },
                ...(payload.routeOnClick
                  ? { extra: { routeOnClick: payload.routeOnClick } }
                  : {}),
              },
            ],
          });
          return true;
        } catch {
          return false;
        }
      },
      async cancelScheduledNotification(id): Promise<void> {
        try {
          const { LocalNotifications } = await import(
            '@capacitor/local-notifications'
          );
          if (typeof LocalNotifications.cancel === 'function') {
            await LocalNotifications.cancel({
              notifications: [{ id }],
            });
          }
        } catch {
          // Non-fatal in unit-test environments or older plugin mocks
        }
      },
      registerClickListener(handler): () => void {
        let disposed = false;
        let removeFn: (() => void) | null = null;

        void import('@capacitor/local-notifications')
          .then(async ({ LocalNotifications }) => {
            if (disposed) return;
            const handle = await LocalNotifications.addListener(
              'localNotificationActionPerformed',
              (event) => {
                const extra = event.notification?.extra as
                  | { routeOnClick?: unknown }
                  | undefined;
                if (typeof extra?.routeOnClick === 'string' && extra.routeOnClick) {
                  handler(extra.routeOnClick);
                }
              },
            );
            if (disposed) {
              await handle.remove().catch(() => undefined);
            } else {
              removeFn = () => {
                void handle.remove().catch(() => undefined);
              };
            }
          })
          .catch(() => {
            // Non-fatal in unit-test environments without Capacitor plugin
          });

        return () => {
          disposed = true;
          removeFn?.();
          removeFn = null;
        };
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
