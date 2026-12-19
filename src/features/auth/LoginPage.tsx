import { useState } from 'react';
import {
  AlertCircle,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Loader2,
  Trash2,
} from 'lucide-react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { LoadingState } from '@/components/common/LoadingState';
import { Button } from '@/components/ui/button';
import { getPlatform } from '@/platform';
import { useAuthStore } from '@/stores/useAuthStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
      <path
        fill="currentColor"
        d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81Z"
      />
    </svg>
  );
}

function NexusBrandMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="h-5 w-5 text-foreground"
    >
      <rect
        x="3.5"
        y="3.5"
        width="17"
        height="17"
        rx="4"
        stroke="currentColor"
        strokeWidth="1.75"
      />
      <path
        d="M8.5 15.5V8.5L15.5 15.5V8.5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Minimalist authentication view consistent with Nexus's workspace design.
 */
export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const status = useAuthStore((state) => state.status);
  const error = useAuthStore((state) => state.error);
  const isSigningIn = useAuthStore((state) => state.isSigningIn);
  const localMode = useAuthStore((state) => state.localMode);
  const signInWithGoogle = useAuthStore((state) => state.signInWithGoogle);
  const enterLocalMode = useAuthStore((state) => state.enterLocalMode);

  const platform = getPlatform();
  const isDesktop = platform.runtime.isDesktop;
  const workspaceMode = useWorkspaceStore((state) => state.mode);
  const activeLocalWorkspace = useWorkspaceStore(
    (state) => state.activeLocalWorkspace,
  );
  const recentWorkspaces = useWorkspaceStore((state) => state.recentWorkspaces);
  const isSwitchingWorkspace = useWorkspaceStore((state) => state.isSwitching);
  const isRestoringWorkspace = useWorkspaceStore((state) => state.isRestoring);
  const workspaceError = useWorkspaceStore((state) => state.error);
  const openLocalWorkspace = useWorkspaceStore(
    (state) => state.openLocalWorkspace,
  );
  const createLocalWorkspace = useWorkspaceStore(
    (state) => state.createLocalWorkspace,
  );
  const removeRecentWorkspace = useWorkspaceStore(
    (state) => state.removeRecentWorkspace,
  );
  const [newWorkspaceName, setNewWorkspaceName] = useState('');

  const fromState = (location.state as { from?: string } | null)?.from;
  let storedRedirect: string | null = null;
  try {
    storedRedirect = sessionStorage.getItem('nexus_post_login_redirect');
  } catch {
    storedRedirect = null;
  }
  const safeStored =
    storedRedirect && storedRedirect.startsWith('/') && !storedRedirect.startsWith('//')
      ? storedRedirect
      : null;
  const destination =
    fromState && fromState !== '/login'
      ? fromState
      : safeStored && safeStored !== '/login'
        ? safeStored
        : '/';

  if (status === 'loading' || (isDesktop && isRestoringWorkspace)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <LoadingState label="Checking workspace…" />
      </div>
    );
  }

  if (
    isDesktop &&
    workspaceMode === 'local' &&
    activeLocalWorkspace !== null &&
    !destination.startsWith('/oauth/consent')
  ) {
    return <Navigate to={destination} replace />;
  }

  if (status === 'authenticated') {
    if (safeStored) {
      try {
        sessionStorage.removeItem('nexus_post_login_redirect');
      } catch {
        // Ignore storage errors
      }
    }
    return <Navigate to={destination} replace />;
  }

  if (localMode && !destination.startsWith('/oauth/consent')) {
    return <Navigate to={destination} replace />;
  }

  const isUnconfigured = status === 'unconfigured';

  const handleOpenLocalFolder = async () => {
    const dir = await platform.filesystem.pickDirectoryPath(
      'Open Local Workspace Folder',
    );
    if (!dir) return;
    await openLocalWorkspace(dir);
    navigate(destination, { replace: true });
  };

  const handleCreateLocalFolder = async () => {
    const dir = await platform.filesystem.pickDirectoryPath(
      'Select Directory for New Local Workspace',
    );
    if (!dir) return;
    await createLocalWorkspace(dir, newWorkspaceName.trim() || undefined);
    setNewWorkspaceName('');
    navigate(destination, { replace: true });
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6 py-12 text-foreground">
      <div className="w-full max-w-md space-y-6 rounded-lg border border-border bg-card p-7">
        <div className="space-y-2.5">
          <div className="flex items-center gap-2.5">
            <NexusBrandMark />
            <h1 className="text-lg font-semibold tracking-tight text-foreground">
              Nexus
            </h1>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {isDesktop
              ? 'Choose between your synchronized Cloud Workspace or a self-contained Local Folder workspace stored directly on disk.'
              : 'A calm, local-first workspace for Markdown notes, personal calendar events, and focused tasks.'}
          </p>
        </div>

        {error || workspaceError ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-foreground"
          >
            <AlertCircle
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive"
              aria-hidden="true"
            />
            <span>{workspaceError ?? error}</span>
          </div>
        ) : null}

        {isDesktop ? (
          <section
            aria-label="Local folder workspace"
            data-testid="desktop-local-workspace-picker"
            className="space-y-3 rounded-lg border border-border bg-muted/25 p-4"
          >
            <div className="space-y-0.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                Local Workspace
              </h2>
              <p className="text-[11px] text-muted-foreground">
                Notes live as real Markdown, code, and canvas files inside your
                folder. Works 100% offline with zero account required.
              </p>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                type="button"
                variant="default"
                disabled={isSwitchingWorkspace}
                onClick={() => void handleOpenLocalFolder()}
                className="h-9 flex-1 justify-center gap-2 text-xs"
              >
                <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Open Local Workspace</span>
              </Button>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <input
                type="text"
                value={newWorkspaceName}
                onChange={(e) => setNewWorkspaceName(e.target.value)}
                placeholder="New workspace name (optional)"
                aria-label="New local workspace name"
                className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              />
              <Button
                type="button"
                variant="outline"
                disabled={isSwitchingWorkspace}
                onClick={() => void handleCreateLocalFolder()}
                className="h-8 shrink-0 gap-1.5 px-3 text-xs"
              >
                <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Create</span>
              </Button>
            </div>

            {recentWorkspaces.length > 0 ? (
              <div className="space-y-1.5 border-t border-border pt-2.5">
                <p className="text-[11px] font-medium text-muted-foreground">
                  Recent Workspaces
                </p>
                <div className="max-h-32 space-y-1 overflow-y-auto">
                  {recentWorkspaces.map((item) => (
                    <div
                      key={item.rootPath}
                      className="flex items-center gap-1 rounded-md border border-border/70 bg-background/80 px-2.5 py-1.5"
                    >
                      <button
                        type="button"
                        disabled={isSwitchingWorkspace}
                        onClick={() => {
                          void openLocalWorkspace(item.rootPath).then(() => {
                            navigate(destination, { replace: true });
                          });
                        }}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <span className="block truncate text-xs font-medium text-foreground">
                          {item.name}
                        </span>
                        <span className="block truncate font-mono text-[10px] text-muted-foreground">
                          {item.rootPath}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => removeRecentWorkspace(item.rootPath)}
                        aria-label={`Remove ${item.name}`}
                        className="rounded p-1 text-muted-foreground hover:text-destructive cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </section>
        ) : null}

        {isUnconfigured ? (
          <div className="rounded-md border border-border bg-muted/40 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
            Supabase environment variables (<code className="font-mono">VITE_SUPABASE_URL</code>,{' '}
            <code className="font-mono">VITE_SUPABASE_ANON_KEY</code>) are not
            set. You can continue offline in Local Mode using IndexedDB.
          </div>
        ) : null}

        <div className="space-y-2.5">
          {isDesktop ? (
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Cloud Workspace
            </p>
          ) : null}
          <Button
            type="button"
            variant={isDesktop ? 'outline' : 'default'}
            disabled={isUnconfigured || isSigningIn}
            onClick={() => void signInWithGoogle()}
            className="h-9 w-full justify-center"
          >
            {isSigningIn ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Redirecting to Google…</span>
              </>
            ) : (
              <>
                <GoogleMark />
                <span>
                  {isDesktop
                    ? 'Sign in to Cloud Workspace'
                    : 'Continue with Google'}
                </span>
              </>
            )}
          </Button>

          <Button
            type="button"
            variant={isDesktop ? 'ghost' : 'outline'}
            onClick={() => {
              enterLocalMode();
              navigate(destination, { replace: true });
            }}
            className="h-9 w-full justify-center text-xs"
          >
            <HardDrive className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Continue offline in Cloud Local Mode</span>
          </Button>
        </div>

        <p className="text-[11px] leading-relaxed text-muted-foreground">
          {isDesktop
            ? 'Local folder workspaces never upload files or sync automatically to your Cloud Workspace.'
            : 'Signing in verifies your Nexus account only. Google Drive access is requested separately if you choose to connect your Drive folder.'}
        </p>
      </div>
    </main>
  );
}
