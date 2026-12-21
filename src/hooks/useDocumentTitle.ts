import { useEffect } from 'react';
import { router } from '@/app/router';
import { useFocusStore } from '@/features/focus/stores/useFocusStore';
import { formatFocusClock } from '@/features/focus/utils/focusUtils';

export interface DocumentTitleFocusState {
  status: string;
  mode: string;
  phase: string;
  targetMinutes: number;
  elapsedMs: number;
}

/**
 * Maps a workspace route pathname to its human-readable section title.
 */
export function resolveSectionTitle(pathname: string): string | null {
  if (pathname === '/') return 'Home';
  if (pathname === '/focus' || pathname.startsWith('/focus/')) return 'Focus';
  if (pathname === '/tasks' || pathname.startsWith('/tasks/')) return 'Tasks';
  if (pathname === '/calendar' || pathname.startsWith('/calendar/')) return 'Calendar';
  if (pathname === '/notes' || pathname.startsWith('/notes/')) return 'Notes';
  if (pathname === '/habits' || pathname.startsWith('/habits/')) return 'Habits';
  if (pathname === '/skills' || pathname.startsWith('/skills/')) return 'Skills';
  if (pathname === '/settings' || pathname.startsWith('/settings/')) return 'Settings';
  if (pathname === '/login') return 'Sign In';
  return null;
}

/**
 * Pure helper computing the exact document title for a given route and focus timer state.
 */
export function computeDocumentTitle(
  pathname: string,
  focus: DocumentTitleFocusState,
): string {
  if (focus.status === 'running') {
    const clock =
      focus.mode === 'countdown'
        ? formatFocusClock(
            Math.max(0, focus.targetMinutes * 60_000 - focus.elapsedMs),
            'ceil',
          )
        : formatFocusClock(focus.elapsedMs, 'floor');
    return focus.phase === 'break'
      ? `${clock} · Nexus Break`
      : `${clock} · Nexus Focus`;
  }

  const section = resolveSectionTitle(pathname);
  return section ? `Nexus · ${section}` : 'Nexus';
}

/**
 * Keeps `document.title` synchronized imperatively with zero React state or
 * selector re-renders on the root `<App>` tree during 4Hz Focus ticks.
 */
export function useDocumentTitle(): void {
  useEffect(() => {
    let lastTitle = '';
    let currentPathname = router.state.location.pathname;

    const syncTitle = () => {
      const nextTitle = computeDocumentTitle(
        currentPathname,
        useFocusStore.getState(),
      );
      if (nextTitle !== lastTitle) {
        lastTitle = nextTitle;
        document.title = nextTitle;
      }
    };

    syncTitle();
    const unsubRouter = router.subscribe((state) => {
      currentPathname = state.location.pathname;
      syncTitle();
    });
    const unsubFocus = useFocusStore.subscribe(syncTitle);

    return () => {
      unsubRouter();
      unsubFocus();
    };
  }, []);
}
