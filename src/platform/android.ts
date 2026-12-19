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
