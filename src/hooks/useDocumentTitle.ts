import { useEffect, useState } from 'react';
import { router } from '@/app/router';
import { useFocusStore } from '@/features/focus/stores/useFocusStore';
import { formatFocusClock } from '@/features/focus/utils/focusUtils';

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
 * Keeps `document.title` synchronized with the active route (`Nexus · [Section]`)
 * or the live Focus countdown/stopwatch when a timer is actively running.
 */
export function useDocumentTitle(): void {
  const [pathname, setPathname] = useState(() => router.state.location.pathname);

  const status = useFocusStore((s) => s.status);
  const mode = useFocusStore((s) => s.mode);
  const phase = useFocusStore((s) => s.phase);
  const targetMinutes = useFocusStore((s) => s.targetMinutes);
  const elapsedMs = useFocusStore((s) => s.elapsedMs);

  useEffect(() => {
    setPathname(router.state.location.pathname);
    return router.subscribe((state) => {
      setPathname(state.location.pathname);
    });
  }, []);

  useEffect(() => {
    if (status === 'running') {
      const clock =
        mode === 'countdown'
          ? formatFocusClock(Math.max(0, targetMinutes * 60_000 - elapsedMs), 'ceil')
          : formatFocusClock(elapsedMs, 'floor');
      document.title =
        phase === 'break' ? `${clock} · Nexus Break` : `${clock} · Nexus Focus`;
      return;
    }

    const section = resolveSectionTitle(pathname);
    document.title = section ? `Nexus · ${section}` : 'Nexus';
  }, [pathname, status, mode, phase, targetMinutes, elapsedMs]);
}
