import type { CollectionPage } from '../../models/paging';

export type CollectionPageState<T> = {
  items: T[];
  nextCursor: string | null;
  collectionVersion: string | null;
  isAnchoredWindow?: boolean;
  totalCount: number | null;
  counts: { activeCount: number; archivedCount: number } | null;
  itemCounts?: CollectionPage<T>['itemCounts'];
  stepCounts?: CollectionPage<T>['stepCounts'];
  boardColumnCounts?: CollectionPage<T>['boardColumnCounts'];
  loading: boolean;
  loaded: boolean;
  refreshRequired: boolean;
  error: string | null;
  retryAt?: number;
  accessDenied?: boolean;
};

export type PageLoader<T> = (cursor: string | null, signal: AbortSignal) => Promise<CollectionPage<T>>;

const emptyState = <T>(): CollectionPageState<T> => ({
  items: [], nextCursor: null, collectionVersion: null, totalCount: null, counts: null,
  loading: false, loaded: false, refreshRequired: false, error: null,
});

/** One controller belongs to one account/workspace/query. It never owns editable details. */
export class PagedCollection<T, TKey extends string | number> {
  private state = emptyState<T>();
  private generation = 0;
  private request: AbortController | null = null;
  private automaticRefreshUsed = false;
  private readonly cursors = new Set<string>();
  private readonly load: PageLoader<T>;
  private readonly identity: (item: T) => TKey;
  private readonly changed: (state: CollectionPageState<T>) => void;
  private readonly recoverContinuation?: (error: unknown, cursor: string | null) => boolean;

  constructor(
    load: PageLoader<T>,
    identity: (item: T) => TKey,
    changed: (state: CollectionPageState<T>) => void,
    recoverContinuation?: (error: unknown, cursor: string | null) => boolean,
  ) {
    this.load = load;
    this.identity = identity;
    this.changed = changed;
    this.recoverContinuation = recoverContinuation;
  }

  snapshot(): CollectionPageState<T> { return this.state; }

  /** Apply an authorized write receipt to retained presentation only; cursors/revisions remain server-issued. */
  updateRetainedItems(items: T[], totalCount: number | null): void {
    this.publish({ ...this.state, items, totalCount });
  }

  recordReadFailure(error: unknown): Promise<void> { return this.failed(error, false); }

  dispose(): void {
    this.generation += 1;
    this.request?.abort();
    this.request = null;
  }

  async refresh(): Promise<void> {
    if (this.state.retryAt && Date.now() < this.state.retryAt) return;
    this.dispose();
    this.automaticRefreshUsed = false;
    this.cursors.clear();
    await this.read(null, true);
  }

  async loadMore(): Promise<void> {
    if (this.state.retryAt && Date.now() < this.state.retryAt) return;
    if (this.state.loading || this.state.refreshRequired) return;
    if (this.state.loaded && this.state.nextCursor === null) return;
    if (this.recoverContinuation) this.automaticRefreshUsed = false;
    await this.read(this.state.nextCursor, !this.state.loaded);
  }

  private publish(state: CollectionPageState<T>): void {
    this.state = state;
    this.changed(state);
  }

  private async read(cursor: string | null, replace: boolean): Promise<void> {
    const generation = this.generation;
    const request = new AbortController();
    this.request = request;
    this.publish({ ...this.state, loading: true, error: null, refreshRequired: false,
      retryAt: undefined });
    try {
      const page = await this.load(cursor, request.signal);
      if (generation !== this.generation || request.signal.aborted) return;
      this.validate(page, replace);
      if (page.nextCursor !== null) this.cursors.add(page.nextCursor);
      const merged = new Map((replace ? [] : this.state.items).map(item => [this.identity(item), item]));
      for (const item of page.items) merged.set(this.identity(item), item);
      this.publish({
        items: [...merged.values()], nextCursor: page.nextCursor,
        collectionVersion: page.collectionVersion,
        isAnchoredWindow: replace ? page.isAnchoredWindow ?? false : this.state.isAnchoredWindow,
        totalCount: replace ? page.totalCount ?? null : this.state.totalCount,
        counts: replace ? page.counts ?? null : this.state.counts,
        itemCounts: replace ? page.itemCounts ?? null : this.state.itemCounts,
        stepCounts: replace ? page.stepCounts ?? null : this.state.stepCounts,
        boardColumnCounts: replace ? page.boardColumnCounts ?? null : this.state.boardColumnCounts,
        loading: false, loaded: true, refreshRequired: false, error: null,
      });
    } catch (error) {
      if (generation !== this.generation || request.signal.aborted) return;
      await this.failed(error, true, this.recoverContinuation?.(error, cursor) ?? false);
    } finally {
      if (this.request === request) this.request = null;
    }
  }

  private validate(page: CollectionPage<T>, replace: boolean): void {
    if (!Array.isArray(page.items) || typeof page.collectionVersion !== 'string' || !page.collectionVersion
      || (page.nextCursor !== null && (typeof page.nextCursor !== 'string' || !page.nextCursor))
      || (page.nextCursor !== null && this.cursors.has(page.nextCursor))) {
      throw { status: 400, code: 'paging_cursor_invalid' };
    }
    if (!replace && page.collectionVersion !== this.state.collectionVersion) {
      throw { status: 409, code: 'paging_collection_changed' };
    }
  }

  private async failed(error: unknown, allowAutomaticRefresh = true, recoverContinuation = false): Promise<void> {
    const failure = (typeof error === 'object' && error !== null ? error : {}) as { status?: number; code?: string; message?: string; retryAfterMs?: number };
    if (failure.status === 429) {
      const delay = Number.isFinite(failure.retryAfterMs)
        ? Math.min(8_640_000_000_000_000 - Date.now(), Math.max(1000, failure.retryAfterMs!)) : 60_000;
      this.publish({ ...this.state, loading: false, retryAt: Date.now() + delay,
        error: 'Too many requests. Wait for the cooldown, then retry.' });
      return;
    }
    if (failure.status === 400 && failure.code === 'paging_cursor_invalid') {
      if (allowAutomaticRefresh && recoverContinuation && !this.automaticRefreshUsed) {
        this.automaticRefreshUsed = true;
        this.cursors.clear();
        await this.read(null, true);
        return;
      }
      this.publish({ ...this.state, loading: false, refreshRequired: true,
        error: 'This page link has expired or is no longer valid. Refresh to continue.' });
      return;
    }
    if (failure.status === 409 && failure.code === 'paging_collection_changed') {
      if (allowAutomaticRefresh && !this.automaticRefreshUsed) {
        this.automaticRefreshUsed = true;
        this.cursors.clear();
        await this.read(null, true);
        return;
      }
      this.publish({ ...this.state, loading: false, refreshRequired: true,
        error: 'This list is changing. Refresh to see the latest results.' });
      return;
    }
    const denied = [401, 402, 403, 404].includes(failure.status ?? 0);
    this.publish({ ...(denied ? emptyState<T>() : this.state), loading: false,
      accessDenied: denied,
      error: failure.message || 'Could not load this list. Try again.' });
  }
}
