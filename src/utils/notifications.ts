export const NOTIFICATIONS_ENABLED_KEY = 'nexus:notifications-enabled';
export const NOTIFICATIONS_PROMPT_DISMISSED_KEY = 'nexus:notifications-prompt-dismissed';
export const NOTIFIED_ITEMS_KEY = 'nexus:notified-items';
export const NOTIFICATIONS_PREF_EVENT = 'nexus:notifications-pref-changed';

const NOTIFIED_TTL_MS = 7 * 24 * 60 * 60 * 1000;

let navigateHandler: ((route: string) => void) | null = null;

/**
 * Registers the app-level router navigation callback used when a user clicks
 * a browser notification.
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

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isNotificationSupported()) return 'unsupported';
  return window.Notification.permission;
}

export function isNotificationsEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(NOTIFICATIONS_ENABLED_KEY) !== 'false';
  } catch {
    return true;
  }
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
  if (!isNotificationSupported()) return 'unsupported';
  try {
    const permission = await window.Notification.requestPermission();
    if (permission === 'granted') {
      setNotificationsEnabled(true);
    } else {
      dispatchPrefChanged();
    }
    return permission;
  } catch {
    return getNotificationPermission();
  }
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
 * Triggers a native Web Notification when permission is granted and
 * notifications are enabled. Clicking focuses the window and navigates to
 * `onClickRoute` if provided.
 */
export function notify(
  title: string,
  body: string,
  onClickRoute?: string,
): Notification | null {
  if (
    !isNotificationSupported() ||
    window.Notification.permission !== 'granted' ||
    !isNotificationsEnabled()
  ) {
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
    return null;
  }
}
