import { useEffect, useRef, useState } from 'react';
import {
  CalendarPlus,
  CheckSquare,
  ChevronDown,
  FilePlus2,
  NotebookPen,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/utils/cn';
import { EditorialGreeting } from './EditorialGreeting';

export interface DashboardHeaderProps {
  /** Clock captured once by the page so the greeting matches the dashboard day. */
  now: Date;
  name: string;
  /** Quiet single-line status summary under the greeting. */
  summary: string;
  customizeOpen: boolean;
  onToggleCustomize: () => void;
  onNewNote: () => void;
  onNewTask: () => void;
  onNewEvent: () => void;
  onOpenDailyNote: () => void;
}

const MENU_ITEM_CLASS =
  'flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium text-popover-foreground transition-colors duration-150 hover:bg-accent cursor-pointer';

/**
 * Editorial Home hero: serif EN/DE/FR greeting, quiet metadata summary, and
 * compact `+ New` / `Daily note` / `Customize` controls aligned to the right.
 */
export function DashboardHeader({
  now,
  name,
  summary,
  customizeOpen,
  onToggleCustomize,
  onNewNote,
  onNewTask,
  onNewEvent,
  onOpenDailyNote,
}: DashboardHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  const isMac =
    typeof navigator !== 'undefined' &&
    /mac/i.test(navigator.platform || navigator.userAgent);
  const taskShortcut = isMac ? '⌘⇧N' : 'Ctrl+Shift+N';
  const eventShortcut = isMac ? '⌘⇧E' : 'Ctrl+Shift+E';

  useEffect(() => {
    if (!menuOpen) return undefined;

    const handlePointerDown = (event: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(event.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  return (
    <header className="space-y-5">
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
        <EditorialGreeting
          now={now}
          name={name}
          summary={summary}
          className="flex-1 min-w-0"
        />

        <div className="flex flex-wrap items-center gap-2 lg:shrink-0 lg:justify-end lg:pt-1.5">
          <div ref={menuContainerRef} className="relative">
            <Button
              type="button"
              size="sm"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((previous) => !previous)}
              className="h-8 rounded-full bg-[#D4846A] px-3.5 text-[11.5px] font-medium text-[#0A0E0C] transition-colors duration-150 hover:bg-[#C57A60]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New</span>
              <ChevronDown
                className="h-3 w-3 opacity-70"
                aria-hidden="true"
              />
            </Button>

            {menuOpen ? (
              <div
                role="menu"
                aria-label="Create new item"
                className="absolute top-full right-0 z-30 mt-1.5 w-56 rounded-xl border border-border bg-popover p-1 shadow-xl shadow-black/30"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onNewNote();
                  }}
                  className={MENU_ITEM_CLASS}
                >
                  <span className="flex items-center gap-2">
                    <FilePlus2
                      className="h-3.5 w-3.5 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span>New note</span>
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onNewTask();
                  }}
                  className={MENU_ITEM_CLASS}
                >
                  <span className="flex items-center gap-2">
                    <CheckSquare
                      className="h-3.5 w-3.5 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span>New task</span>
                  </span>
                  <span className="text-[10px] font-normal text-subtle-foreground">
                    {taskShortcut}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onNewEvent();
                  }}
                  className={MENU_ITEM_CLASS}
                >
                  <span className="flex items-center gap-2">
                    <CalendarPlus
                      className="h-3.5 w-3.5 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span>New event</span>
                  </span>
                  <span className="text-[10px] font-normal text-subtle-foreground">
                    {eventShortcut}
                  </span>
                </button>
              </div>
            ) : null}
          </div>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onOpenDailyNote}
            className="h-8 rounded-full border-border bg-transparent px-3.5 text-[11.5px] font-medium text-foreground/85 transition-colors duration-150 hover:border-muted-foreground/25 hover:bg-accent hover:text-foreground"
          >
            <NotebookPen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Daily note</span>
          </Button>

          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-expanded={customizeOpen}
            onClick={onToggleCustomize}
            className={cn(
              'h-8 rounded-full px-2.5 text-[11.5px] font-medium text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground',
              customizeOpen && 'bg-accent text-foreground',
            )}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Customize</span>
          </Button>
        </div>
      </div>
    </header>
  );
}
