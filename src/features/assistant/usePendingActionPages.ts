import { useEffect, useRef, useState } from 'react';
import type { AiConversationActionDto } from '../../models/kanban';
import type { CollectionPage } from '../../models/paging';

export type ActionPageSeek = { cursor: string | null; anchorId?: number; beforeId?: number };
export type ActionPageLoader = (seek: ActionPageSeek, signal: AbortSignal) => Promise<CollectionPage<AiConversationActionDto>>;
type ActionPageState = {
  items: AiConversationActionDto[];
  totalCount: number | null;
  collectionVersion: string | null;
  loaded: boolean;
  loading: boolean;
  error: string | null;
  hasPrevious: boolean;
  hasMore: boolean;
  publication: number;
  retryAt?: number;
};
const empty = (): ActionPageState => ({ items: [], totalCount: null, collectionVersion: null, loaded: false, loading: false,
  error: null, hasPrevious: false, hasMore: false, publication: 0 });

/** One accepted fifty-row page; real IDs, not a growing cursor history, own navigation. */
export class PendingActionPages {
  private state = empty();
  private request: AbortController | null = null;
  private generation = 0;
  private active = true;
  private next: ActionPageSeek | null = null;
  private retry: ActionPageSeek = { cursor: null };
  private readonly load: ActionPageLoader;
  private readonly changed: (state: ActionPageState) => void;

  constructor(load: ActionPageLoader, changed: (state: ActionPageState) => void) {
    this.load = load;
    this.changed = changed;
  }
  snapshot() { return this.state; }
  dispose() {
    this.active = false;
    this.generation++;
    this.request?.abort();
  }
  beginning = () => this.read({ cursor: null });
  refresh = () => this.read(this.state.items.length ? { cursor: null, anchorId: this.state.items[0].id } : { cursor: null });
  more = () => this.state.error ? this.read(this.retry) : this.next ? this.read(this.next) : Promise.resolve();
  previous = () => this.state.hasPrevious && this.state.items.length
    ? this.read({ cursor: null, beforeId: this.state.items[0].id }) : Promise.resolve();

  private publish(state: ActionPageState) {
    this.state = state;
    this.changed(state);
  }
  private async read(seek: ActionPageSeek, retried = false): Promise<void> {
    if (!this.active || this.state.loading || (this.state.retryAt && Date.now() < this.state.retryAt)) return;
    const generation = ++this.generation;
    const request = new AbortController();
    this.request?.abort();
    this.request = request;
    this.retry = seek;
    this.publish({ ...this.state, loading: true, error: null });
    try {
      const page = await this.load(seek, request.signal);
      if (!this.active || generation !== this.generation || request.signal.aborted) return;
      if (seek.cursor !== null && page.collectionVersion !== this.state.collectionVersion) {
        throw { status: 409, code: 'paging_collection_changed' };
      }
      if (seek.cursor !== null && this.state.items.length && page.items.length
        && page.items[0].id <= this.state.items.at(-1)!.id) {
        throw new Error('Saved-action continuation overlapped the retained page. Check saved status to refresh.');
      }
      const backward = seek.beforeId !== undefined;
      const hasPrevious = backward ? page.nextCursor !== null : seek.cursor !== null
        || (seek.anchorId !== undefined && (seek.anchorId !== this.state.items[0]?.id || this.state.hasPrevious));
      this.next = backward ? page.items.length ? { cursor: null, anchorId: page.items.at(-1)!.id } : null
        : page.nextCursor === null ? null : { cursor: page.nextCursor, anchorId: seek.anchorId };
      this.publish({ items: page.items, totalCount: page.totalCount ?? this.state.totalCount,
        collectionVersion: page.collectionVersion,
        loaded: true, loading: false, error: null, hasPrevious, hasMore: this.next !== null,
        publication: this.state.publication + 1 });
    } catch (failure) {
      if (!this.active || generation !== this.generation || request.signal.aborted) return;
      const error = failure as { status?: number; code?: string; message?: string; retryAfterMs?: number };
      if (error.status === 429) {
        const delay = Number.isFinite(error.retryAfterMs) ? Math.max(1000, error.retryAfterMs!) : 60_000;
        this.publish({ ...this.state, loading: false,
          retryAt: Date.now() + Math.min(8_640_000_000_000_000 - Date.now(), delay),
          error: 'Too many requests. Wait for the cooldown, then check saved status.' });
        return;
      }
      const changedRevision = error.status === 409 && error.code === 'paging_collection_changed';
      const retiredCursor = seek.cursor !== null && error.status === 400 && error.code === 'paging_cursor_invalid';
      if ((changedRevision || retiredCursor) && !retried) {
        this.publish({ ...this.state, loading: false });
        await this.read({ cursor: null }, true);
        return;
      }
      const denied = [401, 402, 403, 404].includes(error.status ?? 0);
      if (denied) this.next = null;
      this.publish({ ...(denied ? empty() : this.state), loading: false,
        error: error.status === 409 ? 'This list is changing. Refresh to see the latest results.'
          : error.message || 'Saved actions could not be loaded. Retry to check their status.' });
    } finally {
      if (this.request === request) this.request = null;
    }
  }
}

export function usePendingActionPages(load: ActionPageLoader | null) {
  const owner = useRef(load);
  owner.current = load;
  const controller = useRef<{ load: ActionPageLoader; pages: PendingActionPages } | null>(null);
  const [result, setResult] = useState<{ load: ActionPageLoader; state: ActionPageState } | null>(null);
  useEffect(() => {
    if (!load) return;
    const pages = new PendingActionPages(load, state => {
      if (owner.current === load) setResult({ load, state });
    });
    controller.current = { load, pages };
    void pages.beginning();
    return () => {
      pages.dispose();
      if (controller.current?.pages === pages) controller.current = null;
    };
  }, [load]);
  const current = () => controller.current?.load === owner.current ? controller.current.pages : null;
  return { state: result?.load === load ? result.state : null,
    refresh: () => current()?.refresh(), more: () => current()?.more(),
    previous: () => current()?.previous(), beginning: () => current()?.beginning() };
}
