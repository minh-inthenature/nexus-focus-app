import { useEffect } from 'react';
import { router } from '@/app/router';
import { useCalendarStore } from '@/features/calendar/stores/useCalendarStore';
import { formatLocalDateKey } from '@/features/calendar/utils/calendarDateUtils';
import { expandRecurringEventsForWindow } from '@/features/calendar/utils/recurrence';
import { useHabitsStore } from '@/features/habits/stores/useHabitsStore';
import { isHabitScheduledOnDate } from '@/features/habits/utils/habitUtils';
import { useTasksStore } from '@/features/tasks/stores/useTasksStore';
import { getPlatform } from '@/platform';
import { useAuthStore } from '@/stores/useAuthStore';
import { useDesktopSettingsStore } from '@/stores/useDesktopSettingsStore';
import { useSyncStore } from '@/stores/useSyncStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import {
  getNotificationPermissionAsync,
  hasBeenNotified,
  isNotificationCategoryEnabled,
  isNotificationSupported,
  isNotificationsEnabled,
  markAsNotified,
  notify,
  registerNotificationNavigator,
} from '@/utils/notifications';

const CHECK_INTERVAL_MS = 30_000;
const DUE_WINDOW_MS = 2 * 60_000;

function parseLocalTaskDueMs(dueDate: string, dueTime: string): number | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dueDate.trim());
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(dueTime.trim());
  if (!dateMatch || !timeMatch) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);

  const dt = new Date(year, month - 1, day, hour, minute, 0, 0);
  const ms = dt.getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Global app-root scheduler checking every 30 seconds for task deadlines,
 * calendar events, daily habit reminders, and important synchronization failures
 * while preventing duplicate alerts via persisted notification keys.
 */
export function useNotificationScheduler(): void {
  const authStatus = useAuthStore((s) => s.status);
  const localMode = useAuthStore((s) => s.localMode);
  const workspaceMode = useWorkspaceStore((s) => s.mode);
  const isDesktopLocalWorkspace =
    workspaceMode === 'local' && getPlatform().runtime.isDesktop;
  const sessionReady =
    authStatus === 'authenticated' || localMode || isDesktopLocalWorkspace;

  useEffect(() => {
    registerNotificationNavigator((route) => {
      void router.navigate(route);
    });
    const unsubscribeClick = getPlatform().notifications.registerClickListener?.(
      (route) => {
        void router.navigate(route);
      },
    );
    return () => {
      unsubscribeClick?.();
    };
  }, []);

  useEffect(() => {
    if (!sessionReady) return;

    const tasksState = useTasksStore.getState();
    if (!tasksState.initialized) {
      void tasksState.initialize();
    }

    const calendarState = useCalendarStore.getState();
    if (!calendarState.initialized) {
      void calendarState.initialize();
    }

    const habitsState = useHabitsStore.getState();
    if (!habitsState.initialized) {
      void habitsState.initialize();
    }
  }, [sessionReady]);

  useEffect(() => {
    if (!sessionReady) return;
    let disposed = false;

    const checkScheduledItems = async () => {
      if (!isNotificationSupported() || !isNotificationsEnabled()) {
        return;
      }

      const permission = await getNotificationPermissionAsync();
      if (disposed || permission !== 'granted') {
        return;
      }

      const now = new Date();
      const nowMs = now.getTime();
      const todayKey = formatLocalDateKey(now);

      // 1. Task deadlines
      const tasks = useTasksStore.getState().tasks;
      for (const task of tasks) {
        if (
          task.deletedAt ||
          task.status === 'done' ||
          !task.dueDate ||
          !task.dueTime
        ) {
          continue;
        }
        const dueMs = parseLocalTaskDueMs(task.dueDate, task.dueTime);
        if (dueMs !== null && nowMs >= dueMs && nowMs - dueMs <= DUE_WINDOW_MS) {
          const key = `task:${task.id}:${dueMs}`;
          if (isNotificationCategoryEnabled('tasks') && !hasBeenNotified(key, nowMs)) {
            markAsNotified(key, nowMs);
            notify('Task Due · Nexus', task.title, '/tasks', 'tasks');
          }
        }
      }

      // 2. Calendar reminders
      const events = useCalendarStore.getState().events;
      const expanded = expandRecurringEventsForWindow(events, todayKey, todayKey);
      for (const ev of expanded) {
        if (ev.deletedAt || ev.allDay) continue;
        const startMs = Date.parse(ev.startAt);
        if (
          Number.isFinite(startMs) &&
          nowMs >= startMs &&
          nowMs - startMs <= DUE_WINDOW_MS
        ) {
          const key = `event:${ev.id}:${startMs}`;
          if (isNotificationCategoryEnabled('calendar') && !hasBeenNotified(key, nowMs)) {
            markAsNotified(key, nowMs);
            notify(
              'Upcoming Event · Nexus',
              ev.location ? `${ev.title} · ${ev.location}` : ev.title,
              '/calendar',
              'calendar',
            );
          }
        }
      }

      // 3. Daily habit reminder (once per day at or after configured hour)
      const desktopSettings = useDesktopSettingsStore.getState();
      if (now.getHours() >= desktopSettings.habitReminderHour) {
        const habitState = useHabitsStore.getState();
        const completedToday = new Set(
          habitState.logs
            .filter((log) => log.completedDate === todayKey)
            .map((log) => log.habitId),
        );
        const remainingToday = habitState.habits.filter(
          (habit) =>
            !habit.isArchived &&
            isHabitScheduledOnDate(habit, todayKey) &&
            !completedToday.has(habit.id),
        );

        if (remainingToday.length > 0) {
          const habitKey = `habit-reminder:${todayKey}`;
          if (isNotificationCategoryEnabled('habits') && !hasBeenNotified(habitKey, nowMs)) {
            markAsNotified(habitKey, nowMs);
            const firstHabit = remainingToday[0];
            const summary =
              remainingToday.length === 1 && firstHabit
                ? `"${firstHabit.title}" is still open for today.`
                : `${remainingToday.length} habits are still open for today.`;
            notify('Habit Reminder · Nexus', summary, '/habits', 'habits');
          }
        }
      }

      // 4. Important synchronization failures / conflicts
      const syncSnap = useSyncStore.getState().status;
      if (
        syncSnap.state === 'error' &&
        (syncSnap.failedCount > 0 || syncSnap.conflictCount > 0)
      ) {
        const errSignature = `${syncSnap.failedCount}:${syncSnap.conflictCount}:${syncSnap.lastError ?? ''}`;
        const syncKey = `sync-failure:${todayKey}:${errSignature}`;
        if (isNotificationCategoryEnabled('syncErrors') && !hasBeenNotified(syncKey, nowMs)) {
          markAsNotified(syncKey, nowMs);
          notify(
            'Sync Attention Needed · Nexus',
            syncSnap.lastError ||
              `${syncSnap.failedCount} failed, ${syncSnap.conflictCount} conflict(s).`,
            '/settings',
            'syncErrors',
          );
        }
      }
    };

    void checkScheduledItems();
    const intervalId = window.setInterval(() => {
      void checkScheduledItems();
    }, CHECK_INTERVAL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkScheduledItems();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      disposed = true;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [sessionReady]);
}
