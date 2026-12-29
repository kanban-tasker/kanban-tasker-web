import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CollectionPage } from '../../models/paging';
import { BoundedBoardWindow, type BoardWindowBookmark, type BoardWindowRead, type BoardWindowState } from './BoundedBoardWindow';

export type CatalogRead = BoardWindowRead & { collectionVersion?: string };
export type CatalogLoader<T> = (seek: CatalogRead, signal: AbortSignal) => Promise<CollectionPage<T>>;

/** One hosted discovery query retains rows independently of selected/editable metadata. */
export function useCatalogWindow<T extends { id: number }>(load: CatalogLoader<T> | null, delayMs = 0) {
  const owner = useRef(load);
  const viewport = useRef<HTMLElement | null>(null);
  const restoration = useRef<{ load: CatalogLoader<T>; bookmark: BoardWindowBookmark } | null>(null);
  if (owner.current !== load) restoration.current = null;
  owner.current = load;
  const controller = useRef<{ load: CatalogLoader<T>; window: BoundedBoardWindow<T> } | null>(null);
  const [result, setResult] = useState<{ load: CatalogLoader<T>; state: BoardWindowState<T> } | null>(null);
  const state = result?.load === load ? result.state : null;
  const setViewport = useCallback((element: HTMLElement | null) => { viewport.current = element; }, []);

  useEffect(() => {
    if (!load) return;
    const window: BoundedBoardWindow<T> = new BoundedBoardWindow<T>(
      (seek, signal) => load({ ...seek, collectionVersion: window.snapshot().collectionVersion ?? undefined }, signal),
      () => catalogBookmark(viewport.current),
      (next, bookmark) => {
        if (owner.current !== load) return;
        restoration.current = bookmark ? { load, bookmark } : null;
        setResult({ load, state: next });
      },
      300,
      50,
    );
    controller.current = { load, window };
    const timer = globalThis.setTimeout(() => void window.refresh(), delayMs);
    return () => {
      clearTimeout(timer);
      window.dispose();
      if (controller.current?.window === window) controller.current = null;
    };
  }, [load, delayMs]);

  useLayoutEffect(() => {
    const element = viewport.current;
    const pending = restoration.current;
    restoration.current = null;
    if (!element || !pending || pending.load !== owner.current || !state) return;
    const bookmark = pending.bookmark;
    const row = element.querySelector<HTMLElement>(`[data-catalog-id="${bookmark.id}"]`);
    if (row) element.scrollTop += row.getBoundingClientRect().top - element.getBoundingClientRect().top - bookmark.offset;
  }, [state]);

  const current = () => controller.current?.load === owner.current ? controller.current.window : null;
  const previous = () => {
    if (state?.loading) return;
    if (viewport.current) viewport.current.scrollTop = 0;
    return current()?.loadPrevious();
  };
  const start = () => {
    if (state?.loading) return;
    if (viewport.current) viewport.current.scrollTop = 0;
    return current()?.beginning();
  };
  const refresh = () => state?.refreshRequired ? start() : current()?.refresh();
  const more = () => state?.error || state?.refreshRequired ? refresh() : current()?.loadMore();
  return { state, setViewport, more, refresh, previous, start };
}

function catalogBookmark(viewport: HTMLElement | null): BoardWindowBookmark | null {
  if (!viewport) return null;
  const bounds = viewport.getBoundingClientRect();
  const rows = [...viewport.querySelectorAll<HTMLElement>('[data-catalog-id]')];
  const visible = rows.find(row => row.getBoundingClientRect().bottom > bounds.top && row.getBoundingClientRect().top < bounds.bottom);
  if (!visible) return null;
  const focused = rows.find(row => row.contains(document.activeElement));
  return {
    id: Number(visible.dataset.catalogId),
    offset: visible.getBoundingClientRect().top - bounds.top,
    pinnedIds: focused ? [Number(focused.dataset.catalogId)] : [],
  };
}
