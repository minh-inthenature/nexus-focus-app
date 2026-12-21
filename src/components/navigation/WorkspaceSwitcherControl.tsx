import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Cloud,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Loader2,
  Trash2,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { getPlatform } from '@/platform';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { cn } from '@/utils/cn';

export interface WorkspaceSwitcherControlProps {
  readonly collapsed: boolean;
}

/**
 * Desktop-only workspace mode & recent folder switcher rendered inside the sidebar.
 * Returns null on Web and Android where Cloud Workspace is the only runtime mode.
 */
export function WorkspaceSwitcherControl({
  collapsed,
}: WorkspaceSwitcherControlProps) {
  const platform = getPlatform();
  const navigate = useNavigate();

  const mode = useWorkspaceStore((s) => s.mode);
  const activeLocalWorkspace = useWorkspaceStore((s) => s.activeLocalWorkspace);
  const recentWorkspaces = useWorkspaceStore((s) => s.recentWorkspaces);
  const isSwitching = useWorkspaceStore((s) => s.isSwitching);
  const error = useWorkspaceStore((s) => s.error);
  const openLocalWorkspace = useWorkspaceStore((s) => s.openLocalWorkspace);
  const createLocalWorkspace = useWorkspaceStore((s) => s.createLocalWorkspace);
  const switchToCloudWorkspace = useWorkspaceStore(
    (s) => s.switchToCloudWorkspace,
  );
  const removeRecentWorkspace = useWorkspaceStore(
    (s) => s.removeRecentWorkspace,
  );
  const clearError = useWorkspaceStore((s) => s.clearError);

  const [menuOpen, setMenuOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  if (!platform.runtime.isDesktop) {
    return null;
  }

  const isLocal = mode === 'local' && activeLocalWorkspace !== null;
  const activeLabel = isLocal ? activeLocalWorkspace.name : 'Cloud Workspace';

  const handleOpenFolder = async () => {
    clearError();
    const dir = await platform.filesystem.pickDirectoryPath(
      'Open Local Workspace Folder',
    );
    if (!dir) return;
    await openLocalWorkspace(dir);
    setMenuOpen(false);
    navigate('/', { replace: true });
  };

  const handleCreateFolder = async () => {
    clearError();
    const dir = await platform.filesystem.pickDirectoryPath(
      'Choose Directory for New Local Workspace',
    );
    if (!dir) return;
    await createLocalWorkspace(dir);
    setMenuOpen(false);
    navigate('/', { replace: true });
  };

  const handleSwitchCloud = async () => {
    clearError();
    await switchToCloudWorkspace();
    setMenuOpen(false);
  };

  const renderMenuContent = (floating: boolean) => (
    <div
      role="dialog"
      aria-label="Switch workspace"
      className={cn(
        'space-y-2 rounded-xl border border-border bg-popover p-2.5 text-xs shadow-lg',
        floating
          ? 'absolute left-full top-2 z-50 ml-2 w-60'
          : 'mt-1.5',
      )}
    >
      {error ? (
        <p className="rounded border border-destructive/40 bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
          {error}
        </p>
      ) : null}

      <div className="space-y-1">
        <Button
          type="button"
          variant={isLocal ? 'outline' : 'subtle'}
          size="sm"
          disabled={isSwitching || !isLocal}
          onClick={() => void handleSwitchCloud()}
          className="h-7 w-full justify-start gap-2 px-2 text-xs"
        >
          <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Cloud Workspace</span>
        </Button>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isSwitching}
          onClick={() => void handleOpenFolder()}
          className="h-7 w-full justify-start gap-2 px-2 text-xs"
        >
          <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Open Local Folder…</span>
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={isSwitching}
          onClick={() => void handleCreateFolder()}
          className="h-7 w-full justify-start gap-2 px-2 text-xs"
        >
          <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Create Local Workspace…</span>
        </Button>
      </div>

      {recentWorkspaces.length > 0 ? (
        <div className="border-t border-border pt-2">
          <p className="mb-1 px-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Recent Local Folders
          </p>
          <div className="max-h-36 space-y-0.5 overflow-y-auto">
            {recentWorkspaces.map((item) => {
              const isCurrent =
                isLocal &&
                activeLocalWorkspace.rootPath.toLowerCase() ===
                  item.rootPath.toLowerCase();
              return (
                <div
                  key={item.rootPath}
                  className="group flex items-center gap-1 rounded-md hover:bg-muted/60"
                >
                  <button
                    type="button"
                    disabled={isSwitching || isCurrent}
                    onClick={() => {
                      void openLocalWorkspace(item.rootPath).then(() => {
                        setMenuOpen(false);
                        navigate('/', { replace: true });
                      });
                    }}
                    title={item.rootPath}
                    className={cn(
                      'min-w-0 flex-1 px-1.5 py-1 text-left cursor-pointer',
                      isCurrent && 'text-primary font-medium',
                    )}
                  >
                    <span className="block truncate">{item.name}</span>
                    <span className="block truncate text-[10px] text-muted-foreground">
                      {item.rootPath}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => removeRecentWorkspace(item.rootPath)}
                    aria-label={`Remove ${item.name} from recent workspaces`}
                    className="mr-1 rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );

  if (collapsed) {
    return (
      <div ref={containerRef} className="relative px-2 pt-2">
        <button
          type="button"
          onClick={() => setMenuOpen((prev) => !prev)}
          aria-expanded={menuOpen}
          data-testid="workspace-switcher-collapsed-trigger"
          title={
            isLocal
              ? `Local Workspace: ${activeLabel} (${activeLocalWorkspace.rootPath})`
              : 'Cloud Workspace'
          }
          aria-label={`Current workspace: ${activeLabel}`}
          className={cn(
            'flex h-8 w-full items-center justify-center rounded-xl border border-sidebar-border text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground cursor-pointer',
            isLocal && 'border-primary/40 bg-primary/10 text-primary',
          )}
        >
          {isSwitching ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : isLocal ? (
            <HardDrive className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
        {menuOpen ? renderMenuContent(true) : null}
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative px-2 pt-2.5">
      <button
        type="button"
        disabled={isSwitching}
        onClick={() => setMenuOpen((prev) => !prev)}
        aria-expanded={menuOpen}
        data-testid="workspace-switcher-trigger"
        className={cn(
          'flex w-full items-center justify-between gap-2 rounded-xl border border-sidebar-border bg-card/65 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-sidebar-accent cursor-pointer',
          isLocal && 'border-primary/35 bg-primary/10',
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          {isSwitching ? (
            <Loader2
              className="h-3.5 w-3.5 shrink-0 animate-spin text-primary"
              aria-hidden="true"
            />
          ) : isLocal ? (
            <HardDrive
              className="h-3.5 w-3.5 shrink-0 text-primary"
              aria-hidden="true"
            />
          ) : (
            <Cloud
              className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium text-foreground">
              {activeLabel}
            </span>
            <span className="block truncate text-[10px] text-muted-foreground">
              {isLocal ? 'Local Folder' : 'Cloud & Offline Sync'}
            </span>
          </span>
        </span>
        <ChevronDown
          className={cn(
            'h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform',
            menuOpen && 'rotate-180',
          )}
          aria-hidden="true"
        />
      </button>

      {menuOpen ? renderMenuContent(false) : null}
    </div>
  );
}
