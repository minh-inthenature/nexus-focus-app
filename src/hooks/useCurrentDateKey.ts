import { useEffect, useState } from 'react';
import { formatLocalDateKey } from '@/features/calendar/utils/calendarDateUtils';

/**
 * Returns the active local YYYY-MM-DD date key and automatically rolls over
 * at local midnight (and when the tab becomes visible again after sleep).
 */
export function useCurrentDateKey(): string {
  const [dateKey, setDateKey] = useState(() => formatLocalDateKey(new Date()));

  useEffect(() => {
    let timerId: number | undefined;

    const scheduleNextMidnight = () => {
      window.clearTimeout(timerId);
      const now = new Date();
      const nextMidnight = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
        0,
        0,
        1,
      );
      const msUntilMidnight = Math.max(1_000, nextMidnight.getTime() - now.getTime());
      timerId = window.setTimeout(() => {
        setDateKey(formatLocalDateKey(new Date()));
        scheduleNextMidnight();
      }, msUntilMidnight);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        const next = formatLocalDateKey(new Date());
        setDateKey((prev) => (prev === next ? prev : next));
        scheduleNextMidnight();
      }
    };

    scheduleNextMidnight();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  return dateKey;
}
