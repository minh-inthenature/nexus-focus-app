import { useEffect } from 'react';
import { router } from '@/app/router';
import { useCalendarStore } from '@/features/calendar/stores/useCalendarStore';
import { formatLocalDateKey } from '@/features/calendar/utils/calendarDateUtils';
import { expandRecurringEventsForWindow } from '@/features/calendar/utils/recurrence';
import { useTasksStore } from '@/features/tasks/stores/useTasksStore';
import { useAuthStore } from '@/stores/useAuthStore';
import {
  hasBeenNotified,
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
 * Global app-root scheduler that checks every 30 seconds for tasks and
 * calendar events reaching their scheduled due/start time and emits native
 * browser notifications without duplicates.
 */
export function useNotificationScheduler(): void {
  const authStatus = useAuthStore((s) => s.status);
  const localMode = useAuthStore((s) => s.localMode);
  const sessionReady = authStatus === 'authenticated' || localMode;

  useEffect(() => {
    registerNotificationNavigator((route) => {
      void router.navigate(route);
    });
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
  }, [sessionReady]);

  useEffect(() => {
    if (!sessionReady) return;

    const checkScheduledItems = () => {
      if (
        !isNotificationSupported() ||
        window.Notification.permission !== 'granted' ||
        !isNotificationsEnabled()
      ) {
        return;
      }

      const now = new Date();
      const nowMs = now.getTime();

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
          if (!hasBeenNotified(key, nowMs)) {
            markAsNotified(key, nowMs);
            notify('Task Due · Nexus', task.title, '/tasks');
          }
        }
      }

      const todayKey = formatLocalDateKey(now);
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
          if (!hasBeenNotified(key, nowMs)) {
            markAsNotified(key, nowMs);
            notify(
              'Upcoming Event · Nexus',
              ev.location ? `${ev.title} · ${ev.location}` : ev.title,
              '/calendar',
            );
          }
        }
      }
    };

    checkScheduledItems();
    const intervalId = window.setInterval(checkScheduledItems, CHECK_INTERVAL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkScheduledItems();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [sessionReady]);
}
