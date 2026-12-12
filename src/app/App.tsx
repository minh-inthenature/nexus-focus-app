import { RouterProvider } from 'react-router-dom';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/router';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useNotificationScheduler } from '@/hooks/useNotificationScheduler';

export function App() {
  useDocumentTitle();
  useNotificationScheduler();

  return (
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>
  );
}
