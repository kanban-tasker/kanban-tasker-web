import type { CollectionPage } from '../../models/paging';
import type { CollectionPageState } from '../shared/pagedCollection';

export type BoardWindowRead = { cursor: string | null; anchorId?: number; beforeId?: number };
export type BoardWindowBookmark = { id: number; offset: number; pinnedIds?: number[] };
export type BoardWindowState<T> = CollectionPageState<T> & { hasPrevious: boolean; hasMore: boolean };
type Read<T> = (request: BoardWindowRead, signal: AbortSignal) => Promise<CollectionPage<T>>;
type Bookmark = () => BoardWindowBookmark | null;

const empty = <T>(): BoardWindowState<T> => ({ items: [], nextCursor: null, collectionVersion: null,
  totalCount: null, counts: null, loading: false, loaded: false, refreshRequired: false,
  error: null, hasPrevious: false, hasMore: false });

/** A single query owns a bounded, bidirectionally reachable summary window, never editable details. */
export class BoundedBoardWindow<T extends { id: number }> {
  private state = empty<T>();
  private generation = 0;
  private active = true;
  private request: AbortController | null = null;
  private readHolds = 0;
  private acceptedReads = 0;
  private forwardAnchor: number | undefined;
  private readonly pinned = new Set<number>();
  private readonly read: Read<T>;
  private readonly bookmark: Bookmark;
  private readonly changed: (state: BoardWindowState<T>, bookmark: BoardWindowBookmark | null, beginning?: boolean) => void;
  private readonly limit: number;
  private readonly pageSize: number;
  private readonly recoverMissingAnchorAtBeginning: boolean;

  constructor(read: Read<T>, bookmark: Bookmark, changed: (state: BoardWindowState<T>, bookmark: BoardWindowBookmark | null, beginning?: boolean) => void,
    limit: number, pageSize = 50, recoverMissingAnchorAtBeginning = false) {
    if (!Number.isSafeInteger(limit) || !Number.isSafeInteger(pageSize) || pageSize <= 0 || limit < pageSize * 2)
      throw new Error('A bounded board window must retain at least two valid pages.');
    this.read = read;
    this.bookmark = bookmark;
    this.changed = changed;
    this.limit = limit;
    this.pageSize = pageSize;
    this.recoverMissingAnchorAtBeginning = recoverMissingAnchorAtBeginning;
  }

  snapshot() { return this.state; }
  readRevision() { return this.acceptedReads; }
  /** A local write owns its retained baseline until its receipt is projected. */
  holdReads() {
    this.readHolds++;
    this.generation++;
    this.request?.abort();
    this.request = null;
    this.publish({ ...this.state, loading: false }, null);
    let released = false;
    return () => {
      if (!released) this.readHolds--;
      released = true;
    };
  }
  pin(id: number) { if (this.active) this.pinned.add(id); }
  unpin(id: number) { this.pinned.delete(id); }

  /** Release only a settled, unpinned display cache; the next read re-seeks a real bookmark. */
  releaseRetained(bookmark: BoardWindowBookmark | null) {
    if (!this.active || this.readHolds || this.state.loading || this.state.error || this.state.refreshRequired || this.state.accessDenied
      || this.state.items.some(item => this.isPinned(item.id, bookmark))) return false;
    this.generation++;
    this.request?.abort();
    this.request = null;
    this.forwardAnchor = undefined;
    this.publish({
      ...empty<T>(),
      totalCount: this.state.totalCount,
      hasPrevious: Boolean(bookmark?.id),
    }, bookmark);
    return true;
  }

  dispose() {
    this.active = false;
    this.generation++;
    this.request?.abort();
    this.request = null;
    this.pinned.clear();
  }

  async refresh() {
    if (!this.active || this.readHolds || this.coolingDown()) return;
    this.generation++;
    this.request?.abort();
    this.request = null;
    await this.run('refresh');
  }

  async loadMore() {
    if (this.unavailable() || (this.state.loaded && !this.state.hasMore)) return false;
    // A short-list sentinel cannot drain the collection or discard a still-visible head.
    if (this.state.items.length >= this.limit && !this.canShift('forward')) return false;
    await this.run(this.state.loaded ? 'forward' : 'refresh');
    return true;
  }

  async loadPrevious() {
    if (this.unavailable() || !this.state.hasPrevious || !this.state.items.length || !this.canShift('backward')) return;
    await this.run('backward');
  }

  async beginning() {
    if (!this.active || this.readHolds || this.coolingDown()) return;
    this.generation++;
    this.request?.abort();
    this.request = null;
    await this.run('beginning');
  }

  recordReadFailure(error: unknown) {
    if (this.active) this.failed(error);
    return Promise.resolve();
  }

  /** Receipt projection must stay bounded and protect focused/dragged rows before it publishes. */
  canRetain(items: T[]) { return this.trim(items, this.bookmark()) !== null; }

  updateRetainedItems(items: T[], totalCount: number | null, stepCounts = this.state.stepCounts) {
    if (!this.active) return;
    const bookmark = this.bookmark(), retained = this.trim(items, bookmark);
    if (!retained) throw new Error('The visible board window cannot be safely replaced.');
    const droppedHead = retained[0]?.id !== items[0]?.id;
    const droppedTail = retained.at(-1)?.id !== items.at(-1)?.id;
    if (droppedTail || (this.state.hasMore && this.state.nextCursor === null)) this.forwardAnchor = retained.at(-1)?.id;
    this.publish({ ...this.state, items: retained, totalCount, stepCounts,
      nextCursor: droppedTail ? null : this.state.nextCursor,
      hasPrevious: this.state.hasPrevious || droppedHead,
      isAnchoredWindow: this.state.hasPrevious || droppedHead,
      hasMore: this.state.hasMore || droppedTail }, bookmark);
  }

  private coolingDown() { return Boolean(this.state.retryAt && Date.now() < this.state.retryAt); }
  private unavailable() { return !this.active || this.readHolds > 0 || this.coolingDown() || this.state.loading || this.state.refreshRequired; }

  private canShift(direction: 'forward' | 'backward') {
    const bookmark = this.bookmark();
    const index = this.state.items.findIndex(item => item.id === bookmark?.id);
    if (index < 0) return this.state.items.length < this.limit;
    if (direction === 'forward') return index >= this.pageSize && !this.state.items.slice(0, this.pageSize).some(item => this.isPinned(item.id, bookmark));
    return index < this.state.items.length - this.pageSize && !this.state.items.slice(-this.pageSize).some(item => this.isPinned(item.id, bookmark));
  }

  private isPinned(id: number, bookmark: BoardWindowBookmark | null) {
    return this.pinned.has(id) || Boolean(bookmark?.pinnedIds?.includes(id));
  }

  private trim(items: T[], bookmark: BoardWindowBookmark | null, preferTail = false): T[] | null {
    if (items.length <= this.limit) return items;
    const viewport = items.findIndex(item => item.id === bookmark?.id);
    const protectedIndices = items.flatMap((item, index) => this.isPinned(item.id, bookmark) ? [index] : []);
    // Keep a page of overscan ahead of the viewport, and every pinned row, inside one contiguous interval.
    const forwardOverscan = Math.min(this.pageSize, this.limit - this.pageSize - 8);
    if (viewport >= 0) protectedIndices.push(Math.max(0, viewport - 8), Math.min(items.length - 1, viewport + forwardOverscan));
    else protectedIndices.push(0);
    const first = Math.min(...protectedIndices), last = Math.max(...protectedIndices);
    if (last - first >= this.limit) return null;
    // Forward reads prefer their freshly loaded tail, provided the complete
    // protected viewport/pin interval still fits. This avoids immediately
    // evicting part of a page and refetching it on the next scroll.
    const start = preferTail ? Math.min(first, items.length - this.limit) : Math.max(0, last - this.limit + 1);
    return items.slice(start, start + this.limit);
  }

  private async run(direction: 'forward' | 'backward' | 'refresh' | 'beginning') {
    const generation = this.generation, request = new AbortController();
    this.request = request;
    const previous = this.state, bookmark = direction === 'beginning' ? null : this.bookmark();
    this.publish({ ...previous, loading: true, error: null, retryAt: undefined }, null);
    try {
      let result: { state: BoardWindowState<T>; forwardAnchor?: number };
      try { result = await this.readDirection(direction, previous, bookmark, request.signal); }
      catch (error) {
        const failure = error as { status?: number; code?: string };
        const ownedCursor = direction === 'forward' && previous.nextCursor !== null;
        const stale = failure.status === 409 && failure.code === 'paging_collection_changed';
        const expired = ownedCursor && failure.status === 400 && failure.code === 'paging_cursor_invalid';
        const usesAnchor = direction === 'backward' || previous.hasPrevious
          || (direction === 'forward' && this.forwardAnchor !== undefined);
        const missingAnchor = direction !== 'beginning' && usesAnchor
          && failure.status === 404 && failure.code === 'paging_resource_not_found';
        if (!stale && !expired && !missingAnchor) throw error;
        request.signal.throwIfAborted();
        result = await this.readDirection('refresh', previous, bookmark, request.signal, missingAnchor);
      }
      if (generation !== this.generation || request.signal.aborted) return;
      this.forwardAnchor = result.forwardAnchor;
      this.acceptedReads++;
      this.publish(result.state, direction === 'beginning' ? null : this.bookmark(), direction === 'beginning');
    } catch (error) {
      if (generation !== this.generation || request.signal.aborted) return;
      this.failed(error);
    } finally { if (this.request === request) this.request = null; }
  }

  private async readDirection(direction: 'forward' | 'backward' | 'refresh' | 'beginning',
    previous: BoardWindowState<T>, bookmark: BoardWindowBookmark | null, signal: AbortSignal, missingAnchor = false) {
    if (direction === 'backward') return this.readBackward(previous, signal);
    if (direction === 'forward') return this.readForward(previous, signal);
    const anchorId = direction === 'beginning' || !previous.hasPrevious || (missingAnchor && this.recoverMissingAnchorAtBeginning) ? undefined
      : missingAnchor ? bookmark?.id : previous.items[0]?.id ?? bookmark?.id;
    const first = await this.readValidated({ cursor: null, anchorId }, signal);
    const items = [...first.items], identities = new Set(items.map(item => item.id)), cursors = new Set<string>();
    let cursor = first.nextCursor;
    const target = direction === 'beginning' || (missingAnchor && this.recoverMissingAnchorAtBeginning)
      ? 0 : Math.min(this.limit, previous.items.length);
    while (cursor && items.length < target) {
      if (cursors.has(cursor)) throw new Error('The board window did not progress.');
      cursors.add(cursor);
      const page = await this.readValidated({ cursor, anchorId }, signal, first.collectionVersion);
      for (const item of page.items) {
        if (identities.has(item.id)) throw new Error('The board window contained duplicate rows.');
        identities.add(item.id);
        items.push(item);
      }
      cursor = page.nextCursor;
    }
    const retained = this.trim(items, direction === 'beginning' ? null : this.bookmark());
    if (!retained) throw new Error('The visible board window cannot be safely refreshed.');
    const droppedHead = retained[0]?.id !== items[0]?.id, droppedTail = retained.at(-1)?.id !== items.at(-1)?.id;
    return { state: { ...empty<T>(), items: retained, nextCursor: droppedTail ? null : cursor, collectionVersion: first.collectionVersion,
      totalCount: first.totalCount ?? null, counts: first.counts ?? null,
      stepCounts: first.stepCounts ?? null,
      boardColumnCounts: first.boardColumnCounts ?? null, loaded: true, hasPrevious: anchorId !== undefined || droppedHead,
      isAnchoredWindow: anchorId !== undefined || droppedHead, hasMore: cursor !== null || droppedTail },
    forwardAnchor: droppedTail ? retained.at(-1)?.id : anchorId };
  }

  private async readForward(previous: BoardWindowState<T>, signal: AbortSignal) {
    const anchorId = this.forwardAnchor;
    const page = await this.readValidated({ cursor: previous.nextCursor, anchorId }, signal, previous.collectionVersion);
    const existing = new Set(previous.items.map(item => item.id));
    // A reminted continuation starts inclusively at the retained tail, not at an invented offset/cursor.
    const inclusiveTail = previous.nextCursor === null && anchorId === previous.items.at(-1)?.id;
    const incoming = page.items.filter((item, index) => !(inclusiveTail && index === 0 && item.id === anchorId));
    if (incoming.some(item => existing.has(item.id))) throw new Error('The board continuation contained duplicate rows.');
    const combined = [...previous.items, ...incoming], items = this.trim(combined, this.bookmark(), true);
    if (!items) return { state: { ...previous, loading: false, error: null }, forwardAnchor: this.forwardAnchor };
    const droppedHead = items[0]?.id !== combined[0]?.id, droppedTail = items.at(-1)?.id !== combined.at(-1)?.id;
    return { state: { ...previous, items, loading: false, error: null, refreshRequired: false,
      nextCursor: droppedTail ? null : page.nextCursor,
      hasPrevious: previous.hasPrevious || droppedHead, isAnchoredWindow: previous.hasPrevious || droppedHead,
      hasMore: droppedTail || page.nextCursor !== null }, forwardAnchor: droppedTail ? items.at(-1)?.id : anchorId };
  }

  private async readBackward(previous: BoardWindowState<T>, signal: AbortSignal) {
    const page = await this.readValidated({ cursor: null, beforeId: previous.items[0].id }, signal, previous.collectionVersion);
    const existing = new Set(previous.items.map(item => item.id));
    if (page.items.some(item => existing.has(item.id))) throw new Error('The preceding board window contained duplicate rows.');
    const combined = [...page.items, ...previous.items], items = this.trim(combined, this.bookmark());
    if (!items || items[0]?.id !== combined[0]?.id)
      return { state: { ...previous, loading: false, error: null }, forwardAnchor: this.forwardAnchor };
    const droppedTail = items.at(-1)?.id !== combined.at(-1)?.id;
    return { state: { ...previous, items, loading: false, error: null, refreshRequired: false,
      nextCursor: droppedTail ? null : previous.nextCursor, hasPrevious: page.nextCursor !== null,
      isAnchoredWindow: page.nextCursor !== null, hasMore: previous.hasMore || droppedTail },
    forwardAnchor: droppedTail ? items.at(-1)?.id : this.forwardAnchor };
  }

  private async readValidated(query: BoardWindowRead, signal: AbortSignal, version?: string | null) {
    const page = await this.read(query, signal);
    signal.throwIfAborted();
    if (!Array.isArray(page.items) || page.items.length > this.pageSize || !page.collectionVersion
      || typeof page.collectionVersion !== 'string' || (page.nextCursor !== null && (typeof page.nextCursor !== 'string' || !page.nextCursor))
      || (!page.items.length && page.nextCursor) || new Set(page.items.map(item => item.id)).size !== page.items.length
      || (query.cursor !== null && page.nextCursor === query.cursor)
      || page.items.some(item => !Number.isSafeInteger(item.id) || item.id <= 0)
      || ((query.anchorId !== undefined || query.beforeId !== undefined) && !page.isAnchoredWindow))
      throw { status: 400, code: 'paging_response_invalid', message: 'The board read did not match the requested window.' };
    if (version && page.collectionVersion !== version) throw { status: 409, code: 'paging_collection_changed' };
    return page;
  }

  private publish(state: BoardWindowState<T>, bookmark: BoardWindowBookmark | null, beginning = false) {
    this.state = state;
    this.changed(state, bookmark, beginning);
  }

  private failed(error: unknown) {
    const failure = (error && typeof error === 'object' ? error : {}) as { status?: number; code?: string; message?: string; retryAfterMs?: number };
    if (failure.status === 429) {
      const delay = Number.isFinite(failure.retryAfterMs)
        ? Math.min(8_640_000_000_000_000 - Date.now(), Math.max(1000, failure.retryAfterMs!)) : 60_000;
      this.publish({ ...this.state, loading: false, retryAt: Date.now() + delay,
        error: 'Too many requests. Wait for the cooldown, then retry.' }, null);
      return;
    }
    const denied = [401, 402, 403, 404].includes(failure.status ?? 0);
    if (denied) {
      this.generation++;
      this.request?.abort();
      this.request = null;
    }
    const refreshRequired = (failure.status === 400 && failure.code === 'paging_cursor_invalid')
      || (failure.status === 400 && failure.code === 'paging_response_invalid')
      || (failure.status === 409 && failure.code === 'paging_collection_changed');
    this.publish({ ...(denied ? empty<T>() : this.state), loading: false, accessDenied: denied, refreshRequired,
      error: failure.message || (refreshRequired ? 'This board is changing. Refresh to continue.' : 'Could not load this list. Try again.') }, null);
  }
}
