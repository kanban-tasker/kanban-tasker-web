import { useEffect, useState } from 'react';

export function schedulerTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** Rebuild the projection when a travelling user's browser timezone changes. */
export function useSchedulerTimeZone(): string {
  const [zone, setZone] = useState(schedulerTimeZone);
  useEffect(() => {
    const check = () => setZone(schedulerTimeZone());
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    const timer = window.setInterval(check, 60_000);
    check();
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
      window.clearInterval(timer);
    };
  }, []);
  return zone;
}
