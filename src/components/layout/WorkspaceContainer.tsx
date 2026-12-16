import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';

export interface WorkspaceContainerProps {
  children: ReactNode;
}

/**
 * Main workspace panel occupying the remaining viewport beside the sidebar,
 * with a scrollable content region for module pages.
 */
export function WorkspaceContainer({ children }: WorkspaceContainerProps) {
  const { pathname } = useLocation();
  const isFullBleed =
    pathname.startsWith('/notes') || pathname.startsWith('/focus');
  const isHome = pathname === '/';
  const isTasks = pathname.startsWith('/tasks');
  const isSkills = pathname.startsWith('/skills');
  const isCalendar = pathname.startsWith('/calendar');
  return (
    <div className="flex min-w-0 flex-1 flex-col bg-background">
      {isFullBleed ? (
        <main className="flex-1 overflow-hidden">{children}</main>
      ) : (
        <main className="flex-1 overflow-y-auto">
          <div
            className={
              isCalendar
                ? 'mx-auto w-full max-w-6xl px-6 py-8 md:px-10 md:py-10'
                : isTasks || isHome || isSkills
                  ? 'mx-auto w-full max-w-5xl px-6 py-8 md:px-10 md:py-10'
                  : 'mx-auto w-full max-w-4xl px-6 py-8 md:px-10 md:py-10'
            }
          >
            {children}
          </div>
        </main>
      )}
    </div>
  );
}
