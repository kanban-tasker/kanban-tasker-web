import { useEffect, useRef, useState } from 'react';
import { PagedCollection, type CollectionPageState, type PageLoader } from './pagedCollection';

/** The loader identity owns its result. Changing it hides old rows before effects run. */
export function useCollectionPage<T extends { id: number }>(load: PageLoader<T> | null, delayMs = 0) {
  const [result, setResult] = useState<{ owner: PageLoader<T>; state: CollectionPageState<T> } | null>(null);
  const current = useRef<{ load: PageLoader<T>; controller: PagedCollection<T, number> } | null>(null);
  useEffect(() => {
    if (!load) return;
    const controller = new PagedCollection(load, item => item.id, state => setResult({ owner: load, state }));
    current.current = { load, controller };
    const timer = window.setTimeout(() => void controller.refresh(), delayMs);
    return () => {
      window.clearTimeout(timer);
      controller.dispose();
    };
  }, [load, delayMs]);
  const state = result?.owner === load ? result.state : null;
  const more = () => {
    if (current.current?.load !== load) return;
    return state?.refreshRequired ? current.current.controller.refresh() : current.current.controller.loadMore();
  };
  const refresh = () => current.current?.load === load ? current.current.controller.refresh() : undefined;
  return { state, more, refresh };
}
