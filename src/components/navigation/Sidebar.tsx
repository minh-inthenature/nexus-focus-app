import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  AlignLeft,
  FileCode2,
  FileText,
  Folder,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Shapes,
  Star,
  Trees,
  X,
} from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Kbd } from '@/components/ui/kbd';
import { Separator } from '@/components/ui/separator';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  NoteContextMenu,
  type NoteContextMenuState,
} from '@/features/notes/components/NoteContextMenu';
import { useNotesStore } from '@/features/notes/stores/useNotesStore';
import { getSkillColorMeta } from '@/features/skills/skillVisuals';
import {
  computeSkillProgress,
  useSkillStore,
} from '@/features/skills/useSkillStore';
import { isCanvasNote } from '@/features/notes/utils/canvasNote';
import {
  getCodeLanguageMeta,
  getNoteLanguage,
  isCodeNote,
} from '@/features/notes/utils/codeNote';
import { isTextNote } from '@/features/notes/utils/textNote';
import { useTheme } from '@/hooks/useTheme';
import type { NoteRecord } from '@/services';
import { useAppStore } from '@/stores/useAppStore';
import { cn } from '@/utils/cn';
import { PRIMARY_NAV_ITEMS, SETTINGS_NAV_ITEM } from './nav-config';
import { SidebarNavItem } from './SidebarNavItem';
import { SidebarSection } from './SidebarSection';
import { SyncStatusWidget } from './SyncStatusWidget';

const SIDEBAR_WIDTH_STORAGE_KEY = 'nexus_sidebar_width';
const DEFAULT_SIDEBAR_WIDTH = 240;
const MIN_SIDEBAR_WIDTH = 190;
const MAX_SIDEBAR_WIDTH = 360;

function clampSidebarWidth(width: number): number {
  return Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, Math.round(width)));
}

function loadSidebarWidth(): number {
  if (typeof window === 'undefined') return DEFAULT_SIDEBAR_WIDTH;
  try {
    const raw = window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
    if (!raw) return DEFAULT_SIDEBAR_WIDTH;
    const parsed = Number(raw);
    return Number.isFinite(parsed)
      ? clampSidebarWidth(parsed)
      : DEFAULT_SIDEBAR_WIDTH;
  } catch {
    return DEFAULT_SIDEBAR_WIDTH;
  }
}

function saveSidebarWidth(width: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      SIDEBAR_WIDTH_STORAGE_KEY,
      String(clampSidebarWidth(width)),
    );
  } catch {
    // ignore storage errors
  }
}

/**
 * Persistent desktop sidebar and mobile slide-over navigation drawer.
 */
export function Sidebar() {
  const sidebarCollapsed = useAppStore((state) => state.sidebarCollapsed);
  const mobileSidebarOpen = useAppStore((state) => state.mobileSidebarOpen);
  const toggleSidebar = useAppStore((state) => state.toggleSidebar);
  const setMobileSidebarOpen = useAppStore(
    (state) => state.setMobileSidebarOpen,
  );
  const setCommandPaletteOpen = useAppStore(
    (state) => state.setCommandPaletteOpen,
  );
  const location = useLocation();
  const navigate = useNavigate();
  const { resolvedTheme, toggleTheme } = useTheme();
  const notes = useNotesStore((state) => state.notes);
  const folders = useNotesStore((state) => state.folders);
  const initializeNotes = useNotesStore((state) => state.initialize);
  const renameNote = useNotesStore((state) => state.renameNote);
  const toggleFavorite = useNotesStore((state) => state.toggleFavorite);
  const moveNote = useNotesStore((state) => state.moveNote);
  const duplicateNote = useNotesStore((state) => state.duplicateNote);
  const deleteNote = useNotesStore((state) => state.deleteNote);
  const setSelectedFolderFilterId = useNotesStore(
    (state) => state.setSelectedFolderFilterId,
  );
  const skills = useSkillStore((state) => state.skills);
  const skillTopics = useSkillStore((state) => state.topics);
  const loadSkills = useSkillStore((state) => state.loadSkills);

  const [contextMenu, setContextMenu] = useState<NoteContextMenuState | null>(
    null,
  );
  const [contextSection, setContextSection] = useState<'favorites' | 'recent'>(
    'recent',
  );
  const [renamingNote, setRenamingNote] = useState<{
    section: 'favorites' | 'recent';
    id: string;
    value: string;
  } | null>(null);

  useEffect(() => {
    void initializeNotes();
    void loadSkills();
  }, [initializeNotes, loadSkills]);

  const favoriteNotes = useMemo(
    () =>
      notes
        .filter((n) => n.isFavorite)
        .sort((a, b) => a.title.localeCompare(b.title))
        .slice(0, 5),
    [notes],
  );

  const recentNotes = useMemo(
    () =>
      [...notes]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 5),
    [notes],
  );

  const rootFolders = useMemo(
    () =>
      folders
        .filter((f) => f.parentId === null)
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 8),
    [folders],
  );

  const isMac =
    typeof navigator !== 'undefined' &&
    /mac/i.test(navigator.platform || navigator.userAgent);
  const shortcutLabel = isMac ? '⌘K' : 'Ctrl K';

  const [sidebarWidth, setSidebarWidth] = useState<number>(loadSidebarWidth);
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
    };
  }, []);

  const handleSidebarResizeMouseDown = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.stopPropagation();
      const startX = event.clientX;
      const startWidth = sidebarWidth;
      let latestWidth = startWidth;

      const prevUserSelect = document.body.style.userSelect;
      const prevCursor = document.body.style.cursor;
      document.body.style.userSelect = 'none';
      document.body.style.cursor = 'col-resize';
      setIsResizingSidebar(true);

      const handleMouseMove = (moveEvent: MouseEvent) => {
        latestWidth = clampSidebarWidth(startWidth + (moveEvent.clientX - startX));
        setSidebarWidth(latestWidth);
      };

      const cleanup = () => {
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', handleMouseUp);
        document.body.style.userSelect = prevUserSelect;
        document.body.style.cursor = prevCursor;
        setIsResizingSidebar(false);
        resizeCleanupRef.current = null;
      };

      const handleMouseUp = () => {
        cleanup();
        saveSidebarWidth(latestWidth);
      };

      resizeCleanupRef.current = cleanup;
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    },
    [sidebarWidth],
  );

  const handleSidebarResizeDoubleClick = useCallback(() => {
    setSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
    saveSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
  }, []);

  const closeMobile = () => {
    if (mobileSidebarOpen) {
      setMobileSidebarOpen(false);
    }
  };

  const commitSidebarRename = async () => {
    if (!renamingNote) return;
    const current = renamingNote;
    setRenamingNote(null);
    const trimmed = current.value.trim();
    if (!trimmed) return;
    await renameNote(current.id, trimmed);
  };

  const handleRenameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void commitSidebarRename();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setRenamingNote(null);
    }
  };

  const openNoteContextMenu = (
    note: NoteRecord,
    section: 'favorites' | 'recent',
    x: number,
    y: number,
  ) => {
    setContextSection(section);
    setContextMenu({ note, x, y });
  };

  const renderSidebarNoteItem = (
    note: NoteRecord,
    section: 'favorites' | 'recent',
  ) => {
    const isRenaming =
      renamingNote?.section === section && renamingNote.id === note.id;
    const isCanvas = isCanvasNote(note);
    const isText = isTextNote(note);
    const codeMeta = isCodeNote(note)
      ? getCodeLanguageMeta(getNoteLanguage(note))
      : null;

    if (isRenaming) {
      return (
        <div key={note.id} className="px-1 py-0.5">
          <input
            type="text"
            value={renamingNote.value}
            onChange={(e) =>
              setRenamingNote((prev) =>
                prev ? { ...prev, value: e.target.value } : null,
              )
            }
            onKeyDown={handleRenameKeyDown}
            onBlur={() => void commitSidebarRename()}
            autoFocus
            aria-label="Rename note"
            className="h-6 w-full rounded border border-ring bg-background px-1.5 text-xs text-foreground focus:outline-none"
          />
        </div>
      );
    }

    return (
      <div
        key={note.id}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openNoteContextMenu(note, section, e.clientX, e.clientY);
        }}
        className="group flex h-7 items-center gap-1 rounded-lg px-2 text-xs text-sidebar-foreground/80 transition-colors duration-150 ease-out hover:bg-sidebar-accent hover:text-sidebar-foreground"
      >
        <Link
          to={`/notes/${note.id}`}
          onClick={closeMobile}
          className="flex min-w-0 flex-1 items-center gap-2"
        >
          {section === 'favorites' ? (
            <Star
              className="h-3 w-3 shrink-0 fill-current text-primary"
              aria-hidden="true"
            />
          ) : isCanvas ? (
            <Shapes
              className="h-3 w-3 shrink-0 text-primary/80"
              aria-hidden="true"
            />
          ) : codeMeta ? (
            <FileCode2
              className="h-3 w-3 shrink-0 text-primary/80"
              aria-hidden="true"
            />
          ) : isText ? (
            <AlignLeft
              className="h-3 w-3 shrink-0 text-primary/80"
              aria-hidden="true"
            />
          ) : (
            <FileText
              className="h-3 w-3 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
          )}
          <span className="min-w-0 flex-1 truncate">{note.title}</span>
          {isCanvas ? (
            <span className="shrink-0 rounded border border-border/70 bg-muted/50 px-1 font-mono text-[9px] text-muted-foreground">
              CANVAS
            </span>
          ) : codeMeta ? (
            <span className="shrink-0 rounded border border-border/70 bg-muted/50 px-1 font-mono text-[9px] text-muted-foreground">
              {codeMeta.badge}
            </span>
          ) : isText ? (
            <span className="shrink-0 rounded border border-border/70 bg-muted/50 px-1 font-mono text-[9px] text-muted-foreground">
              TXT
            </span>
          ) : null}
        </Link>

        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            openNoteContextMenu(note, section, rect.left, rect.bottom + 4);
          }}
          aria-label={`More actions for ${note.title || 'Untitled note'}`}
          title="More actions"
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100 hover:bg-background/60 hover:text-foreground cursor-pointer"
        >
          <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    );
  };

  const renderSidebarBody = (collapsed: boolean, isMobileDrawer: boolean) => (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground select-none">
      {/* Header: Brand + Collapse Control */}
      <div
        className={cn(
          'flex h-13 shrink-0 items-center border-b border-sidebar-border px-2.5',
          collapsed ? 'justify-center px-2' : 'justify-between',
        )}
      >
        {!collapsed ? (
          <Link
            to="/"
            onClick={closeMobile}
            className="inline-flex items-center truncate rounded-lg py-0.5 font-['Plus_Jakarta_Sans',sans-serif] text-lg font-semibold tracking-[-0.035em] leading-none text-[#E4E8E6] lowercase transition-colors duration-150 hover:text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            nexus
          </Link>
        ) : null}

        {isMobileDrawer ? (
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(false)}
            aria-label="Close navigation menu"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-150 ease-out hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : (
          <Tooltip delayDuration={250}>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={toggleSidebar}
                aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                aria-expanded={!collapsed}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-150 ease-out hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer"
              >
                {collapsed ? (
                  <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">
              {collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            </TooltipContent>
          </Tooltip>
        )}
      </div>

      {/* Search / Command Palette Trigger */}
      <div className="px-2 pt-3 pb-2">
        {collapsed ? (
          <Tooltip delayDuration={250}>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => setCommandPaletteOpen(true)}
                aria-label={`Search (${shortcutLabel})`}
                className="flex h-8 w-full items-center justify-center rounded-xl border border-sidebar-border bg-card/75 text-muted-foreground transition-colors duration-150 ease-out hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer"
              >
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">
              Search ({shortcutLabel})
            </TooltipContent>
          </Tooltip>
        ) : (
          <button
            type="button"
            onClick={() => {
              closeMobile();
              setCommandPaletteOpen(true);
            }}
            aria-label="Open search and command palette"
            className="flex h-8 w-full items-center justify-between rounded-xl border border-sidebar-border bg-card/75 px-2.5 text-xs text-muted-foreground transition-colors duration-150 ease-out hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer"
          >
            <span className="flex min-w-0 items-center gap-2">
              <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">Search…</span>
            </span>
            {isMobileDrawer || sidebarWidth >= 210 ? (
              <Kbd>{shortcutLabel}</Kbd>
            ) : null}
          </button>
        )}
      </div>

      {/* Primary Modules Navigation */}
      <nav aria-label="Primary modules" className="space-y-0.5 px-2 py-1">
        {PRIMARY_NAV_ITEMS.map((item) => (
          <SidebarNavItem
            key={item.id}
            item={item}
            collapsed={collapsed}
            onNavigate={closeMobile}
          />
        ))}
      </nav>

      {/* Workspace Sections (Hidden when collapsed) */}
      {!collapsed ? (
        <div className="mt-2.5 flex-1 space-y-4 overflow-y-auto px-2 py-2">
          <Separator />
          {favoriteNotes.length > 0 ? (
            <SidebarSection title="Favorites" emptyLabel="No favorite items yet">
              <div className="space-y-0.5">
                {favoriteNotes.map((note) =>
                  renderSidebarNoteItem(note, 'favorites'),
                )}
              </div>
            </SidebarSection>
          ) : null}
          <SidebarSection
            title="Recent Notes"
            emptyLabel="No recent notes yet"
          >
            {recentNotes.length > 0 ? (
              <div className="space-y-0.5">
                {recentNotes.map((note) =>
                  renderSidebarNoteItem(note, 'recent'),
                )}
              </div>
            ) : undefined}
          </SidebarSection>
          <SidebarSection
            title="Folders"
            emptyLabel="No folders created yet"
          >
            {rootFolders.length > 0 ? (
              <div className="space-y-0.5">
                {rootFolders.map((folder) => (
                  <Link
                    key={folder.id}
                    to="/notes"
                    onClick={() => {
                      setSelectedFolderFilterId(folder.id);
                      closeMobile();
                    }}
                    className="flex h-7 items-center gap-2 rounded-lg px-2 text-xs text-sidebar-foreground/80 transition-colors duration-150 ease-out hover:bg-sidebar-accent hover:text-sidebar-foreground"
                  >
                    <Folder
                      className="h-3 w-3 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span className="truncate">{folder.name}</span>
                  </Link>
                ))}
              </div>
            ) : undefined}
          </SidebarSection>

          {skills.length > 0 ? (
            <SidebarSection title="Skills" emptyLabel="No skills created yet">
              <div className="space-y-1">
                {skills.slice(0, 6).map((skill) => {
                  const prog = computeSkillProgress(skillTopics, skill.id);
                  const colorMeta = getSkillColorMeta(skill.color);
                  return (
                    <Link
                      key={skill.id}
                      to={`/skills/${skill.id}`}
                      onClick={closeMobile}
                      className="block rounded-lg px-2 py-1.5 text-xs text-sidebar-foreground/80 transition-colors duration-150 ease-out hover:bg-sidebar-accent hover:text-sidebar-foreground"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className={cn(
                              'h-2 w-2 shrink-0 rounded-full',
                              colorMeta.dotClass,
                            )}
                            aria-hidden="true"
                          />
                          <span className="truncate">{skill.name}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
                          {prog.percentage}%
                        </span>
                      </div>
                      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-muted/50 [.forest_&]:bg-[#1A221F]">
                        <div
                          className={cn('h-full rounded-full', colorMeta.barClass)}
                          style={{ width: `${prog.percentage}%` }}
                        />
                      </div>
                    </Link>
                  );
                })}
              </div>
            </SidebarSection>
          ) : null}
        </div>
      ) : (
        <div className="flex-1" />
      )}

      {/* Footer: Row 1 Sync Status, Row 2 Settings + Icon-Only Theme Toggle */}
      <div className="mt-auto space-y-1 border-t border-sidebar-border px-2 py-2">
        <SyncStatusWidget collapsed={collapsed} />
        {collapsed ? (
          <>
            <Tooltip delayDuration={250}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={toggleTheme}
                  aria-label={
                    resolvedTheme === 'forest'
                      ? 'Switch to Warm Charcoal theme'
                      : 'Switch to Forest Focus theme'
                  }
                  className="flex h-8 w-full items-center justify-center rounded-lg text-sidebar-foreground/80 transition-colors duration-150 ease-out hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer"
                >
                  {resolvedTheme === 'forest' ? (
                    <Moon className="h-4 w-4 text-primary" aria-hidden="true" />
                  ) : (
                    <Trees className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">
                {resolvedTheme === 'forest'
                  ? 'Warm Charcoal mode'
                  : 'Forest Focus mode'}
              </TooltipContent>
            </Tooltip>

            <SidebarNavItem
              item={SETTINGS_NAV_ITEM}
              collapsed
              onNavigate={closeMobile}
            />
          </>
        ) : (
          <div className="flex items-center justify-between gap-1">
            <div className="min-w-0 flex-1">
              <SidebarNavItem
                item={SETTINGS_NAV_ITEM}
                collapsed={false}
                onNavigate={closeMobile}
              />
            </div>

            <Tooltip delayDuration={250}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={toggleTheme}
                  aria-label={
                    resolvedTheme === 'forest'
                      ? 'Switch to Warm Charcoal theme'
                      : 'Switch to Forest Focus theme'
                  }
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-sidebar-foreground/75 transition-colors duration-150 ease-out hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer"
                >
                  {resolvedTheme === 'forest' ? (
                    <Moon className="h-4 w-4 text-primary" aria-hidden="true" />
                  ) : (
                    <Trees className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">
                {resolvedTheme === 'forest'
                  ? 'Switch to Warm Charcoal mode'
                  : 'Switch to Forest Focus mode'}
              </TooltipContent>
            </Tooltip>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop persistent sidebar */}
      <aside
        aria-label="Workspace sidebar"
        style={sidebarCollapsed ? undefined : { width: `${sidebarWidth}px` }}
        className={cn(
          'relative hidden shrink-0 border-r border-sidebar-border md:flex md:flex-col',
          isResizingSidebar
            ? 'transition-none select-none'
            : 'transition-[width] duration-150 ease-out',
          sidebarCollapsed && 'w-14',
        )}
      >
        {renderSidebarBody(sidebarCollapsed, false)}
        {!sidebarCollapsed ? (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize navigation sidebar"
            aria-valuemin={MIN_SIDEBAR_WIDTH}
            aria-valuemax={MAX_SIDEBAR_WIDTH}
            aria-valuenow={sidebarWidth}
            data-testid="sidebar-resize-handle"
            title="Drag to resize · Double-click to reset"
            onMouseDown={handleSidebarResizeMouseDown}
            onDoubleClick={handleSidebarResizeDoubleClick}
            className={cn(
              'absolute top-0 right-0 z-20 h-full w-1 cursor-col-resize select-none transition-colors hover:bg-[#6E9E88]/50',
              isResizingSidebar && 'bg-[#6E9E88]/50',
            )}
          />
        ) : null}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileSidebarOpen ? (
        <div
          className="fixed inset-0 z-40 flex md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
        >
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => setMobileSidebarOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex h-full w-64 flex-col border-r border-sidebar-border">
            {renderSidebarBody(false, true)}
          </aside>
        </div>
      ) : null}

      <NoteContextMenu
        menu={contextMenu}
        folders={folders}
        onClose={() => setContextMenu(null)}
        onRename={(note) =>
          setRenamingNote({
            section: contextSection,
            id: note.id,
            value: note.title,
          })
        }
        onToggleFavorite={(note) => toggleFavorite(note.id)}
        onMoveToFolder={(note, folderId) => moveNote(note.id, folderId)}
        onDuplicate={async (note) => {
          const created = await duplicateNote(note.id);
          closeMobile();
          navigate(`/notes/${created.id}`);
        }}
        onDelete={async (note) => {
          await deleteNote(note.id);
          if (location.pathname === `/notes/${note.id}`) {
            navigate('/notes', { replace: true });
          }
        }}
      />
    </>
  );
}
