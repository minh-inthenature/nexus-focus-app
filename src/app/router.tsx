import { lazy, Suspense, type ReactNode } from 'react';
import { AlertTriangle, Compass } from 'lucide-react';
import { createBrowserRouter, isRouteErrorResponse, Link, useRouteError } from 'react-router-dom';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import { AppShell } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/button';
import { ProtectedRoute } from '@/features/auth/ProtectedRoute';
import { HomePage } from '@/features/dashboard';

const LoginPage = lazy(() =>
  import('@/features/auth/LoginPage').then((m) => ({ default: m.LoginPage })),
);
const AuthCallbackPage = lazy(() =>
  import('@/features/auth/AuthCallbackPage').then((m) => ({
    default: m.AuthCallbackPage,
  })),
);
const DriveCallbackPage = lazy(() =>
  import('@/features/auth/DriveCallbackPage').then((m) => ({
    default: m.DriveCallbackPage,
  })),
);
const GoogleCalendarCallbackPage = lazy(() =>
  import('@/features/auth/GoogleCalendarCallbackPage').then((m) => ({
    default: m.GoogleCalendarCallbackPage,
  })),
);
const OAuthConsentPage = lazy(() =>
  import('@/features/auth/OAuthConsentPage').then((m) => ({
    default: m.OAuthConsentPage,
  })),
);
const QuickNoteWindowPage = lazy(() =>
  import('@/features/notes/QuickNoteWindowPage').then((m) => ({
    default: m.QuickNoteWindowPage,
  })),
);
const NotesPage = lazy(() =>
  import('@/features/notes/NotesPage').then((m) => ({ default: m.NotesPage })),
);
const CalendarPage = lazy(() =>
  import('@/features/calendar/CalendarPage').then((m) => ({
    default: m.CalendarPage,
  })),
);
const TasksPage = lazy(() =>
  import('@/features/tasks/TasksPage').then((m) => ({ default: m.TasksPage })),
);
const HabitsPage = lazy(() =>
  import('@/features/habits/HabitsPage').then((m) => ({
    default: m.HabitsPage,
  })),
);
const SkillsOverviewPage = lazy(() =>
  import('@/features/skills/SkillsOverviewPage').then((m) => ({
    default: m.SkillsOverviewPage,
  })),
);
const SkillDetailPage = lazy(() =>
  import('@/features/skills/SkillDetailPage').then((m) => ({
    default: m.SkillDetailPage,
  })),
);
const FocusPage = lazy(() =>
  import('@/features/focus/FocusPage').then((m) => ({
    default: m.FocusPage,
  })),
);
const SettingsPage = lazy(() =>
  import('@/features/settings/SettingsPage').then((m) => ({
    default: m.SettingsPage,
  })),
);

function LazyRoute({ children, label }: { children: ReactNode; label: string }) {
  return (
    <Suspense fallback={<LoadingState label={label} />}>{children}</Suspense>
  );
}

function NotFoundPage() {
  return (
    <div className="py-12">
      <EmptyState
        icon={Compass}
        title="Page not found"
        description="The workspace route you requested does not exist."
        action={
          <Button variant="outline" size="sm" asChild>
            <Link to="/">Return to Home</Link>
          </Button>
        }
      />
    </div>
  );
}

function RouteErrorFallback() {
  const error = useRouteError();
  const description = isRouteErrorResponse(error)
    ? error.statusText || `Route error (${error.status}).`
    : error instanceof Error
      ? error.message
      : 'An unexpected error occurred while loading this page.';

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6 text-foreground">
      <div className="w-full max-w-md space-y-4 rounded-lg border border-border bg-card p-6">
        <div className="flex items-start gap-2.5">
          <AlertTriangle
            className="mt-0.5 h-4 w-4 shrink-0 text-destructive"
            aria-hidden="true"
          />
          <div className="space-y-1">
            <h1 className="text-sm font-semibold">Unable to load view</h1>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {description}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => window.location.reload()}
          >
            Reload app
          </Button>
          <Button variant="ghost" size="sm" asChild>
            <Link to="/">Return to Home</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}

export const router = createBrowserRouter([
  {
    errorElement: <RouteErrorFallback />,
    children: [
      {
        path: '/login',
    element: (
      <LazyRoute label="Loading sign-in…">
        <LoginPage />
      </LazyRoute>
    ),
  },
  {
    path: '/auth/callback',
    element: (
      <LazyRoute label="Completing sign-in…">
        <AuthCallbackPage />
      </LazyRoute>
    ),
  },
  {
    path: '/auth/google-drive/callback',
    element: (
      <LazyRoute label="Connecting Google Drive…">
        <DriveCallbackPage />
      </LazyRoute>
    ),
  },
  {
    path: '/auth/google-calendar/callback',
    element: (
      <LazyRoute label="Connecting Google Calendar…">
        <GoogleCalendarCallbackPage />
      </LazyRoute>
    ),
  },
  {
    path: '/oauth/consent',
    element: (
      <LazyRoute label="Loading authorization…">
        <OAuthConsentPage />
      </LazyRoute>
    ),
  },
  {
    element: <ProtectedRoute />,
    children: [
      {
        path: '/quick-note',
        element: (
          <LazyRoute label="Loading Quick Note…">
            <QuickNoteWindowPage />
          </LazyRoute>
        ),
      },
      {
        path: '/',
        element: <AppShell />,
        children: [
          {
            index: true,
            element: <HomePage />,
          },
          {
            path: 'notes/:noteId?',
            element: (
              <LazyRoute label="Loading Notes…">
                <NotesPage />
              </LazyRoute>
            ),
          },
          {
            path: 'calendar',
            element: (
              <LazyRoute label="Loading Calendar…">
                <CalendarPage />
              </LazyRoute>
            ),
          },
          {
            path: 'tasks',
            element: (
              <LazyRoute label="Loading Tasks…">
                <TasksPage />
              </LazyRoute>
            ),
          },
          {
            path: 'habits',
            element: (
              <LazyRoute label="Loading Habits…">
                <HabitsPage />
              </LazyRoute>
            ),
          },
          {
            path: 'skills',
            element: (
              <LazyRoute label="Loading Skills…">
                <SkillsOverviewPage />
              </LazyRoute>
            ),
          },
          {
            path: 'skills/:skillId',
            element: (
              <LazyRoute label="Loading Skill…">
                <SkillDetailPage />
              </LazyRoute>
            ),
          },
          {
            path: 'focus',
            element: (
              <LazyRoute label="Loading Focus…">
                <FocusPage />
              </LazyRoute>
            ),
          },
          {
            path: 'settings',
            element: (
              <LazyRoute label="Loading Settings…">
                <SettingsPage />
              </LazyRoute>
            ),
          },
          {
            path: '*',
            element: <NotFoundPage />,
          },
        ],
      },
    ],
  },
    ],
  },
]);
