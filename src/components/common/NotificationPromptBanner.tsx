import { useEffect, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getPlatform } from '@/platform';
import {
  NOTIFICATIONS_PREF_EVENT,
  dismissNotificationPrompt,
  getNotificationPermission,
  isNotificationPromptDismissed,
  isNotificationSupported,
  requestNotificationPermission,
} from '@/utils/notifications';

/**
 * Subtle, dismissible one-time prompt inviting Web/Android users to enable
 * browser notifications when permission is still in the default (unasked) state.
 * Suppressed on Desktop (Tauri), which uses native OS notifications managed in Settings.
 */
export function NotificationPromptBanner() {
  const isDesktop = getPlatform().runtime.isDesktop;

  const [visible, setVisible] = useState(() => {
    if (isDesktop) return false;
    return (
      isNotificationSupported() &&
      getNotificationPermission() === 'default' &&
      !isNotificationPromptDismissed()
    );
  });

  useEffect(() => {
    if (isDesktop) {
      setVisible(false);
      return;
    }
    const syncVisibility = () => {
      setVisible(
        isNotificationSupported() &&
          getNotificationPermission() === 'default' &&
          !isNotificationPromptDismissed(),
      );
    };
    window.addEventListener(NOTIFICATIONS_PREF_EVENT, syncVisibility);
    return () => {
      window.removeEventListener(NOTIFICATIONS_PREF_EVENT, syncVisibility);
    };
  }, [isDesktop]);

  if (!visible) return null;

  const handleEnable = async () => {
    await requestNotificationPermission();
    setVisible(false);
  };

  const handleDismiss = () => {
    dismissNotificationPrompt();
    setVisible(false);
  };

  return (
    <div
      role="status"
      aria-label="Enable browser notifications"
      data-testid="notification-prompt-banner"
      className="fixed bottom-4 left-4 z-40 flex max-w-sm items-center gap-3 rounded-xl border border-border bg-card/95 px-3.5 py-2.5 text-xs shadow-lg backdrop-blur-sm"
    >
      <Bell className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
      <p className="min-w-0 flex-1 text-muted-foreground">
        Enable browser notifications for Focus, Tasks &amp; Calendar.
      </p>
      <Button
        type="button"
        size="sm"
        variant="default"
        className="h-7 shrink-0 px-2.5 text-xs"
        onClick={() => void handleEnable()}
      >
        Enable
      </Button>
      <button
        type="button"
        onClick={handleDismiss}
        aria-label="Dismiss notification prompt"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
