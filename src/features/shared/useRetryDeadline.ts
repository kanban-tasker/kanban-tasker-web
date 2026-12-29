import { useEffect, useState } from 'react';

/** Expiry changes presentation only; it never schedules a network retry. */
export function useRetryDeadline(deadline: number | undefined) {
  const [clock, setClock] = useState(Date.now());
  useEffect(() => {
    if (!deadline) return;
    setClock(Date.now());
    let timer: number;
    const schedule = () => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        setClock(Date.now());
        return;
      }
      timer = window.setTimeout(schedule, Math.min(remaining, 2_147_483_647));
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [deadline]);
  return Boolean(deadline && deadline > clock);
}
