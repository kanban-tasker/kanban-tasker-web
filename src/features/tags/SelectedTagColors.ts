import type { TaskTagDto } from '../../models/kanban';
import type { TagSelection } from '../../models/tagPaging';
import type { TagDisplayDto } from '../../models/tagDisplay';
import { TagDisplaySnapshots } from '../../models/TagDisplaySnapshots';

export type SelectedTagReader = (workspaceId: number, tags: string, signal: AbortSignal) => Promise<TagSelection>;
const key = (workspaceId: number, name: string) => JSON.stringify([workspaceId, name]);
type WantedTag = { workspaceId: number; name: string; count: number };

/** Only mounted chip names own metadata; discovery and editor drafts are independent. */
export class SelectedTagColors {
  private readonly wanted = new Map<string, WantedTag>();
  private readonly values = new Map<string, TaskTagDto | null>();
  private readonly versions = new Map<number, string>();
  private readonly denied = new Set<number>();
  private readonly failures = new Map<number, string>();
  private request: AbortController | null = null;
  private active = true;
  private queued = false;
  private generation = 0;
  private retryAt = 0;
  private readonly refreshing = new Set<number>();
  private readonly stale = new Set<string>();
  get error() {
    return this.failures.values().next().value ?? null;
  }
  private readonly read: SelectedTagReader;
  private readonly changed: () => void;
  private readonly snapshots: TagDisplaySnapshots;

  constructor(read: SelectedTagReader, changed: () => void,
    snapshots = new TagDisplaySnapshots()) {
    this.read = read;
    this.changed = changed;
    this.snapshots = snapshots;
  }
  get(workspaceId: number, name: string) {
    return this.denied.has(workspaceId) ? undefined : this.values.get(key(workspaceId, name));
  }
  retainedCount() { return this.values.size; }
  ownedCount() { return this.wanted.size; }
  hasLostAuthority(workspaceId: number) { return this.denied.has(workspaceId); }
  cooldown() { return this.retryAt; }

  hasRetiredDisplaySnapshot(workspaceId: number, snapshot: readonly TagDisplayDto[]) {
    return this.snapshots.isRetired(workspaceId, snapshot);
  }

  retireAuthority(workspaceId: number, retryAt = 0) {
    if (!this.active) return;
    this.generation++;
    this.request?.abort();
    this.request = null;
    this.versions.delete(workspaceId);
    this.denied.add(workspaceId);
    this.snapshots.retire(workspaceId);
    this.clearValues(workspaceId);
    this.failures.set(workspaceId, 'Tag authority could not be confirmed. Retry to refresh current colors.');
    this.retryAt = Math.max(this.retryAt, retryAt);
    this.changed();
    this.schedule();
  }

  acquire(workspaceId: number, names: string[]) {
    if (!this.active || workspaceId <= 0) return () => {};
    const keys = [...new Set(names)].map(name => {
      const identity = key(workspaceId, name), current = this.wanted.get(identity);
      this.wanted.set(identity, { workspaceId, name, count: (current?.count ?? 0) + 1 });
      return identity;
    });
    this.schedule();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const failure = this.error;
      for (const identity of keys) {
        const row = this.wanted.get(identity);
        if (!row) continue;
        if (row.count > 1) row.count--;
        else {
          this.wanted.delete(identity);
          this.stale.delete(identity);
          // React may unmount and remount a moved card in the same commit.
          // Retain its confirmed metadata only until that ownership handoff ends.
          queueMicrotask(() => {
            if (!this.wanted.has(identity)) this.values.delete(identity);
          });
        }
      }
      for (const workspace of this.versions.keys())
        if (![...this.wanted.values()].some(row => row.workspaceId === workspace)) this.retireWorkspace(workspace);
      for (const workspace of this.failures.keys())
        if (![...this.wanted.values()].some(row => row.workspaceId === workspace)) this.retireWorkspace(workspace);
      if (this.active && failure !== this.error) this.changed();
    };
  }

  /** A confirmed tag/task mutation can create a previously missing catalog name. */
  refresh() {
    if (!this.active) return;
    this.generation++;
    this.request?.abort();
    this.request = null;

    for (const [identity, row] of this.wanted) {
      this.stale.add(identity);
      this.refreshing.add(row.workspaceId);
      if (this.values.get(identity) === null) this.values.delete(identity);
    }

    // Keep confirmed colors during the read, but preserve denial/cooldown gates.
    this.changed();
    this.schedule();
  }

  invalidate(workspaceId?: number) {
    this.generation++;
    this.request?.abort();
    this.request = null;
    this.clearValues(workspaceId);
    if (workspaceId === undefined) {
      this.versions.clear();
      this.refreshing.clear();
      this.stale.clear();
      this.failures.clear();
    }
    else this.retireWorkspace(workspaceId);
    this.changed();
    this.schedule();
  }
  retry() { if (Date.now() >= this.retryAt) this.invalidate(); }
  dispose() {
    this.active = false;
    this.generation++;
    this.request?.abort();
    this.request = null;
    this.wanted.clear();
    this.values.clear();
    this.versions.clear();
    this.denied.clear();
    this.refreshing.clear();
    this.stale.clear();
    this.failures.clear();
  }
  private retireWorkspace(workspaceId: number) {
    this.versions.delete(workspaceId);
    this.refreshing.delete(workspaceId);
    for (const identity of this.stale) {
      if (!this.wanted.has(identity) || this.wanted.get(identity)?.workspaceId === workspaceId) this.stale.delete(identity);
    }
    if (!this.denied.has(workspaceId)) this.failures.delete(workspaceId);
  }

  private clearValues(workspaceId?: number) {
    for (const identity of this.values.keys()) {
      const [owner] = JSON.parse(identity) as [number, string];
      if (workspaceId === undefined || owner === workspaceId) this.values.delete(identity);
    }
  }

  private schedule() {
    if (!this.active || this.request || this.queued || Date.now() < this.retryAt) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      void this.load();
    });
  }
  private pending() {
    return [...this.wanted.entries()].filter(([identity, row]) =>
      (!this.values.has(identity) || this.stale.has(identity)) && !this.failures.has(row.workspaceId));
  }
  private async load() {
    if (!this.active || this.request || Date.now() < this.retryAt) return;
    const pending = this.pending();
    if (!pending.length) return;
    const workspaceId = pending[0][1].workspaceId, batch: [string, WantedTag][] = [];
    let length = 0;
    for (const row of pending) {
      if (row[1].workspaceId !== workspaceId) continue;
      const nextLength = length + (batch.length ? 1 : 0) + row[1].name.length;
      if (nextLength > 2000) break;
      batch.push(row);
      length = nextLength;
    }
    if (!batch.length) {
      this.failures.set(workspaceId, 'A tag name exceeds the selected-tag storage contract.');
      this.changed();
      this.schedule();
      return;
    }
    const request = new AbortController(), generation = this.generation;
    this.request = request;
    try {
      const response = await this.readCurrentSelection(workspaceId, batch, request.signal);
      if (!this.active || request.signal.aborted || generation !== this.generation) return;
      this.validate(response, batch, workspaceId);
      // Retry can clear cached values, but only an authorized response restores authority.
      this.denied.delete(workspaceId);
      const priorVersion = this.versions.get(workspaceId);
      if (priorVersion && priorVersion !== response.collectionVersion && !this.refreshing.has(workspaceId)) {
        // Exact selections are fresh reads, not continuations. Revalidate mounted
        // names once per wave, retaining confirmed colors while that wave runs.
        this.refreshing.add(workspaceId);
        for (const [identity, row] of this.wanted) {
          if (row.workspaceId === workspaceId) this.stale.add(identity);
        }
      }
      this.versions.set(workspaceId, response.collectionVersion);
      for (const item of response.items) {
        const identity = key(workspaceId, item.name);
        if (this.wanted.has(identity)) this.values.set(identity, item.selected);
        this.stale.delete(identity);
      }
      if (![...this.stale].some(identity => this.wanted.get(identity)?.workspaceId === workspaceId)) {
        this.refreshing.delete(workspaceId);
      }
      this.changed();
    } catch (error) {
      if (!this.active || request.signal.aborted || generation !== this.generation) return;
      const failure = error as { status?: number; retryAfterMs?: number; message?: string };
      if ([401, 402, 403, 404].includes(failure.status ?? 0)) {
        this.denied.add(workspaceId);
        this.snapshots.retire(workspaceId);
        this.clearValues(workspaceId);
      }
      if (failure.status === 429) this.retryAt = Date.now() + Math.max(1000, failure.retryAfterMs ?? 60_000);
      if ([...this.wanted.values()].some(row => row.workspaceId === workspaceId))
        this.failures.set(workspaceId, failure.message || 'Tag colors could not load. Retry to refresh.');
      else this.retireWorkspace(workspaceId);
      this.changed();
    } finally {
      if (this.request === request) {
        this.request = null;
        this.schedule();
      }
    }
  }

  private async readCurrentSelection(workspaceId: number, batch: [string, WantedTag][], signal: AbortSignal) {
    const names = batch.map(([, row]) => row.name).join(',');
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      try {
        return await this.read(workspaceId, names, signal);
      } catch (error) {
        signal.throwIfAborted();
        const failure = error as { status?: number; code?: string };
        if (attempt >= 2 || failure.status !== 409 || failure.code !== 'paging_collection_changed') throw error;
      }
    }
  }

  private validate(response: TagSelection, batch: [string, WantedTag][], workspaceId: number) {
    const names = new Set(batch.map(([, row]) => row.name));
    if (!response.collectionVersion?.trim() || !Array.isArray(response.items) || response.items.length !== names.size
      || new Set(response.items.map(item => item.name)).size !== names.size
      || response.items.some(item => !names.has(item.name) || item.selected &&
        (!Number.isSafeInteger(item.selected.id) || item.selected.id <= 0 || item.selected.workspaceId !== workspaceId)))
      throw new Error('Selected tag metadata did not match the owned names.');
  }
}
