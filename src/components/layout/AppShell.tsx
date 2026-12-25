import { lazy, Suspense } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { LoadingState } from '@/components/common/LoadingState';
import { NotificationPromptBanner } from '@/components/common/NotificationPromptBanner';
import { CommandPalette } from '@/components/navigation/CommandPalette';
import { Sidebar } from '@/components/navigation/Sidebar';
import { SyncConflictsDialog } from '@/components/navigation/SyncConflictsDialog';
import { FloatingFocusMiniBar } from '@/features/focus/components/FloatingFocusMiniBar';
import {
  isFocusLockInActive,
  useFocusStore,
} from '@/features/focus/stores/useFocusStore';
import { QuickAiChatWidget } from '@/features/ai-chat/components/QuickAiChatWidget';
import { useFocusAudio } from '@/hooks/useFocusAudio';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useKeyboardShortcut } from '@/hooks/useKeyboardShortcut';
import { useAppStore } from '@/stores/useAppStore';
import { WorkspaceContainer } from './WorkspaceContainer';

const MobileAppShell = lazy(() =>
  import('@/features/mobile/MobileAppShell').then((m) => ({
    default: m.MobileAppShell,
  })),
);

/**
 * Persistent two-panel desktop application shell with global keyboard shortcuts,
 * isolated from the mobile shell rendered below the sm breakpoint.
 */
export function AppShell() {
  useFocusAudio({ manageLifecycle: true });
  const { pathname } = useLocation();
  const isMobileShell = useMediaQuery('(width < 640px)');
  const isLockedIn = useFocusStore(isFocusLockInActive);
  const hideChromeForLockIn = pathname.startsWith('/focus') && isLockedIn;
  const toggleCommandPalette = useAppStore(
    (state) => state.toggleCommandPalette,
  );
  const toggleSidebar = useAppStore((state) => state.toggleSidebar);
  useKeyboardShortcut(
    { key: 'k', ctrlOrMeta: true, allowInInput: true },
    () => toggleCommandPalette(),
  );

  useKeyboardShortcut({ key: '\\', ctrlOrMeta: true }, () => toggleSidebar());

  if (isMobileShell) {
    return (
      <>
        <Suspense fallback={<LoadingState label="Loading Nexus…" />}>
          <MobileAppShell />
        </Suspense>
        <SyncConflictsDialog />
      </>
    );
  }

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background text-foreground pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      {!hideChromeForLockIn ? <Sidebar /> : null}
      <WorkspaceContainer>
        <Outlet />
      </WorkspaceContainer>
      <CommandPalette />
      <SyncConflictsDialog />
      {!hideChromeForLockIn ? (
        <>
          <FloatingFocusMiniBar />
          <QuickAiChatWidget variant="desktop" />
          <NotificationPromptBanner />
        </>
      ) : null}
    </div>
  );
}
