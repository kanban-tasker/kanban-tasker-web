import { useCallback, useEffect, useRef, useState } from 'react';
import type { KanbanApi } from '../../services/kanbanApi';
import { aiRegionMessage, unavailableAiRegion, type AiAvailability } from '../../models/aiAvailability';

/** Region decisions are presentation hints only, never persisted or shared between accounts. */
export function useAiAvailability(api: KanbanApi, showCredits = true) {
  const [availability, setAvailability] = useState<AiAvailability | null>(null);
  const owner = useRef(api);
  owner.current = api;
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    const current = ++generation.current;
    const result = await api.getAiAvailability();
    if (owner.current !== api || current !== generation.current) return unavailableAiRegion;
    setAvailability(result);
    return result;
  }, [api]);

  useEffect(() => {
    setAvailability(null);
    void refresh();
    const visible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    const online = () => { void refresh(); };
    window.addEventListener('online', online);
    window.addEventListener('focus', visible);
    document.addEventListener('visibilitychange', visible);
    return () => {
      generation.current++;
      window.removeEventListener('online', online);
      window.removeEventListener('focus', visible);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [refresh]);

  return {
    available: availability?.available === true,
    message: availability === null ? 'Checking Kora regional availability…'
      : availability.available ? '' : aiRegionMessage(availability.reason, showCredits),
    refresh,
  };
}
