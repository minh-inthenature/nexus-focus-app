import { getPlatform } from '@/platform';
import {
  useDesktopSettingsStore,
  type NotificationCategory,
} from '@/stores/useDesktopSettingsStore';

export const NOTIFICATIONS_ENABLED_KEY = 'nexus:notifications-enabled';
export const NOTIFICATIONS_PROMPT_DISMISSED_KEY = 'nexus:notifications-prompt-dismissed';
export const NOTIFIED_ITEMS_KEY = 'nexus:notified-items';
export const NOTIFICATIONS_PREF_EVENT = 'nexus:notifications-pref-changed';
export const IN_APP_NOTIFICATION_EVENT = 'nexus:in-app-notification';

export type NotifyCategory = NotificationCategory | 'system';

export interface InAppNotificationToast {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly route?: string;
  readonly category?: NotifyCategory;
  readonly createdAt: number;
}

export interface NotifyOptions {
  readonly fallbackToInApp?: boolean;
}

export const FOCUS_COMPLETION_NOTIFICATION_ID = 90421;

const NOTIFIED_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_TIMEOUT_MS = 2_147_483_647;

let navigateHandler: ((route: string) => void) | null = null;
const scheduledTimers = new Map<number, ReturnType<typeof setTimeout>>();

/**
 * Cancels a previously scheduled local notification (native OS or timer fallback).
 */
export function cancelScheduledLocalNotification(id: number): void {
  const timer = scheduledTimers.get(id);
  if (timer !== undefined) {
    globalThis.clearTimeout(timer);
    scheduledTimers.delete(id);
  }
  const platform = getPlatform();
  if (typeof platform.notifications.cancelScheduledNotification === 'function') {
    void platform.notifications
      .cancelScheduledNotification(id)
      .catch(() => undefined);
  }
}

/**
 * Schedules a cancellable local completion notification at `atMs`.
 * Uses native Android Capacitor scheduling when available, or a cancellable
 * in-memory timer fallback on Web/Desktop.
 */
export function scheduleLocalNotification(payload: {
  readonly id: number;
  readonly title: string;
  readonly body: string;
  readonly atMs: number;
  readonly routeOnClick?: string;
  readonly category?: NotifyCategory;
}): void {
  cancelScheduledLocalNotification(payload.id);

  if (!isNotificationCategoryEnabled(payload.category)) {
    return;
  }

  const delayMs = payload.atMs - Date.now();
  if (!Number.isFinite(delayMs) || delayMs <= 0) {
    return;
  }

  const platform = getPlatform();
  if (typeof platform.notifications.scheduleNotification === 'function') {
    if (!isNotificationsEnabled()) {
      return;
    }
    void platform.notifications
      .scheduleNotification({
        id: payload.id,
        title: payload.title,
        body: payload.body,
        atMs: payload.atMs,
        ...(payload.routeOnClick ? { routeOnClick: payload.routeOnClick } : {}),
      })
      .catch(() => undefined);
    return;
  }

  const clampedDelay = Math.min(delayMs, MAX_TIMEOUT_MS);
  const timer = globalThis.setTimeout(() => {
    scheduledTimers.delete(payload.id);
    notify(
      payload.title,
      payload.body,
      payload.routeOnClick,
      payload.category,
      { fallbackToInApp: true },
    );
  }, clampedDelay);
  scheduledTimers.set(payload.id, timer);
}

/**
 * Registers the app-level router navigation callback used when a user clicks
 * a notification.
 */
export function registerNotificationNavigator(
  handler: (route: string) => void,
): void {
  navigateHandler = handler;
}

function dispatchPrefChanged(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(NOTIFICATIONS_PREF_EVENT));
  } catch {
    // Ignore event dispatch errors
  }
}

export function emitInAppNotification(input: {
  readonly title: string;
  readonly body: string;
  readonly route?: string;
  readonly category?: NotifyCategory;
}): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') {
    return;
  }
  const detail: InAppNotificationToast = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title: input.title,
    body: input.body,
    ...(input.route ? { route: input.route } : {}),
    ...(input.category ? { category: input.category } : {}),
    createdAt: Date.now(),
  };
  try {
    window.dispatchEvent(
      new CustomEvent<InAppNotificationToast>(IN_APP_NOTIFICATION_EVENT, {
        detail,
      }),
    );
  } catch {
    // Ignore event dispatch errors
  }
}

export function subscribeInAppNotifications(
  listener: (toast: InAppNotificationToast) => void,
): () => void {
  if (
    typeof window === 'undefined' ||
    typeof window.addEventListener !== 'function'
  ) {
    return () => {};
  }
  const handleEvent = (event: Event) => {
    const custom = event as CustomEvent<InAppNotificationToast>;
    if (custom.detail) {
      listener(custom.detail);
    }
  };
  window.addEventListener(IN_APP_NOTIFICATION_EVENT, handleEvent);
  return () => {
    window.removeEventListener(IN_APP_NOTIFICATION_EVENT, handleEvent);
  };
}

export function isNotificationSupported(): boolean {
  return getPlatform().notifications.isSupported();
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  const runtime = getPlatform().runtime;
  if (runtime.isDesktop || runtime.isAndroid) {
    // Native OS permission is resolved asynchronously via getNotificationPermissionAsync
    return 'default';
  }
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return window.Notification.permission;
}

export async function getNotificationPermissionAsync(): Promise<
  NotificationPermission | 'unsupported'
> {
  return getPlatform().notifications.getPermission();
}

export function isNotificationsEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(NOTIFICATIONS_ENABLED_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function isNotificationCategoryEnabled(category?: NotifyCategory): boolean {
  if (!category || category === 'system') return true;
  const prefs = useDesktopSettingsStore.getState().notificationCategories;
  return prefs[category] !== false;
}

export function setNotificationsEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(NOTIFICATIONS_ENABLED_KEY, String(enabled));
  } catch {
    // Ignore storage errors
  }
  dispatchPrefChanged();
}

export function isNotificationPromptDismissed(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(NOTIFICATIONS_PROMPT_DISMISSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function dismissNotificationPrompt(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(NOTIFICATIONS_PROMPT_DISMISSED_KEY, 'true');
  } catch {
    // Ignore storage errors
  }
  dispatchPrefChanged();
}

export async function requestNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  const permission = await getPlatform().notifications.requestPermission();
  if (permission === 'granted') {
    setNotificationsEnabled(true);
  } else {
    dispatchPrefChanged();
  }
  return permission;
}

function readNotifiedMap(nowMs: number): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(NOTIFIED_ITEMS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};

    const pruned: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        typeof value === 'number' &&
        Number.isFinite(value) &&
        nowMs - value <= NOTIFIED_TTL_MS
      ) {
        pruned[key] = value;
      }
    }
    return pruned;
  } catch {
    return {};
  }
}

function writeNotifiedMap(map: Record<string, number>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(NOTIFIED_ITEMS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

export function hasBeenNotified(key: string, nowMs = Date.now()): boolean {
  const map = readNotifiedMap(nowMs);
  return key in map;
}

export function markAsNotified(key: string, nowMs = Date.now()): void {
  const map = readNotifiedMap(nowMs);
  map[key] = nowMs;
  writeNotifiedMap(map);
}

/**
 * Triggers a platform notification (native OS toast on Desktop via Tauri,
 * local notification on Android via Capacitor, Web Notification / SW in browsers)
 * when enabled and category preferences allow.
 */
export function notify(
  title: string,
  body: string,
  onClickRoute?: string,
  category?: NotifyCategory,
  options?: NotifyOptions,
): Notification | null {
  const fallbackToInApp = Boolean(options?.fallbackToInApp);
  const categoryAllowed = isNotificationCategoryEnabled(category);

  if (!categoryAllowed) {
    return null;
  }

  if (!isNotificationsEnabled()) {
    if (fallbackToInApp) {
      emitInAppNotification({ title, body, route: onClickRoute, category });
    }
    return null;
  }

  const platform = getPlatform();
  if (platform.runtime.isDesktop || platform.runtime.isAndroid) {
    void Promise.resolve(
      platform.notifications.showNotification({
        title,
        body,
        ...(onClickRoute ? { routeOnClick: onClickRoute } : {}),
      }),
    )
      .then((shown) => {
        if (!shown && fallbackToInApp) {
          emitInAppNotification({ title, body, route: onClickRoute, category });
        }
      })
      .catch(() => {
        if (fallbackToInApp) {
          emitInAppNotification({ title, body, route: onClickRoute, category });
        }
      });
    return null;
  }

  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    window.Notification.permission !== 'granted'
  ) {
    if (fallbackToInApp) {
      emitInAppNotification({ title, body, route: onClickRoute, category });
    }
    return null;
  }

  try {
    const notification = new window.Notification(title, {
      body,
      icon: '/favicon.svg',
      badge: '/favicon.svg',
    });

    notification.onclick = () => {
      try {
        window.focus();
        if (onClickRoute) {
          if (navigateHandler) {
            navigateHandler(onClickRoute);
          } else {
            window.location.assign(onClickRoute);
          }
        }
      } finally {
        notification.close();
      }
    };

    return notification;
  } catch {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.ready
        .then((registration) =>
          registration.showNotification(title, {
            body,
            icon: '/favicon.svg',
            badge: '/favicon.svg',
            data: { route: onClickRoute },
          }),
        )
        .catch(() => {
          if (fallbackToInApp) {
            emitInAppNotification({ title, body, route: onClickRoute, category });
          }
        });
      return null;
    }
    if (fallbackToInApp) {
      emitInAppNotification({ title, body, route: onClickRoute, category });
    }
    return null;
  }
}
