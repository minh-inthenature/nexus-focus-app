import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { LoadingState } from '@/components/common/LoadingState';
import { useAuthStore } from '@/stores/useAuthStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';

/**
 * Guards workspace routes so unauthenticated visitors are redirected to `/login`
 * unless they explicitly entered offline Local Mode, signed in with Google, or
 * opened a desktop Local Workspace.
 */
export function ProtectedRoute() {
  const location = useLocation();
  const status = useAuthStore((state) => state.status);
  const localMode = useAuthStore((state) => state.localMode);
  const workspaceMode = useWorkspaceStore((state) => state.mode);
  const activeLocalWorkspace = useWorkspaceStore(
    (state) => state.activeLocalWorkspace,
  );
  const isRestoringWorkspace = useWorkspaceStore((state) => state.isRestoring);

  if (
    localMode ||
    status === 'authenticated' ||
    (workspaceMode === 'local' && activeLocalWorkspace !== null)
  ) {
    return <Outlet />;
  }

  if (status === 'loading' || isRestoringWorkspace) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <LoadingState label="Verifying workspace session…" />
      </div>
    );
  }

  return (
    <Navigate
      to="/login"
      state={{ from: location.pathname + location.search }}
      replace
    />
  );
}
