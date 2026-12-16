import { useEffect, useState } from 'react';
import { getTodayISO } from '../utils/dateUtils';

/**
 * Returns today's local calendar date (YYYY-MM-DD) and automatically rolls over
 * at local midnight or whenever the tab/app regains focus or visibility.
 */
export function useLiveTodayISO(): string {
  const [todayISO, setTodayISO] = useState<string>(() => getTodayISO());

  useEffect(() => {
    let timerId: number | undefined;

    const syncAndSchedule = () => {
      const nowISO = getTodayISO();
      setTodayISO((prev) => (prev === nowISO ? prev : nowISO));

      const now = new Date();
      const nextMidnight = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
        0,
        0,
        1
      );
      const delayMs = Math.max(1_000, Math.min(86_400_000, nextMidnight.getTime() - now.getTime()));
      window.clearTimeout(timerId);
      timerId = window.setTimeout(syncAndSchedule, delayMs);
    };

    const handleWake = () => {
      if (document.visibilityState === 'hidden') return;
      syncAndSchedule();
    };

    syncAndSchedule();
    window.addEventListener('focus', handleWake);
    document.addEventListener('visibilitychange', handleWake);

    return () => {
      window.clearTimeout(timerId);
      window.removeEventListener('focus', handleWake);
      document.removeEventListener('visibilitychange', handleWake);
    };
  }, []);

  return todayISO;
}
