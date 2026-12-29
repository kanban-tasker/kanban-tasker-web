import type { KanbanApi } from '../../services/kanbanApi';
import type { ColumnDto, MoveTaskRequestDto, MoveTaskResultDto, TaskStepDto } from '../../models/kanban';
import type { CollectionPage } from '../../models/paging';
import type { RenderedColumnCard } from '../../models/renderedColumns';
import type { TaskSummaryDto } from '../../models/collectionSummaries';
import { BoardTaskWindow, boardTaskWindowLimit, type TaskWindowRead } from './BoardTaskWindow';
import type { BoardColumnPage, BoardScrollAnchor } from './useBoardTaskPages';

type ColumnReader = {
  id: number;
  controller: BoardTaskWindow;
};
type Query = {
  workspaceId: number;
  boardId: number;
  query: string;
  archive: 'active' | 'archived';
  sort: string;
};
export type BoardTaskHeaderProof = { version: string; observation: object };
export type ChecklistCountBasis = { totalCount: number; completedCount: number };
// Initial ordinary warm-cache target, not a heap/hard total limit; protected windows may overflow it.
export const boardWarmTaskWindowLimit = 8;

/** One query owns its task windows. Discovering another column must not reset already loaded cards. */
export class BoardTaskPageCoordinator {
  private readonly readers = new Map<string, ColumnReader>();
  private readonly pages: Record<string, BoardColumnPage> = {};
  private active = true;
  private ready = false;
  private projectingReceipt = false;
  private refreshBaseline: Record<string, BoardColumnPage> | null = null;
  private retainedRefreshes = 0;
  private columns: ColumnDto[] = [];
  private readonly pendingReaders = new Set<ColumnReader>();
  private readonly forcedReaders = new Set<ColumnReader>();
  private headerProof: BoardTaskHeaderProof | undefined;
  private readonly staleDestinations = new Set<string>();
  private readonly preflightRequests = new Map<AbortController, string>();
  private drainPromise: Promise<void> | null = null;
  private readonly api: KanbanApi;
  private readonly query: Query;
  private readonly identity: string;
  private readonly anchor: (column: string) => BoardScrollAnchor | null;
  private readonly changed: (pages: Record<string, BoardColumnPage>) => void;
  private readonly visibleColumns: () => number[];
  private readonly protectedColumns: () => string[];
  private readonly retainedBookmarks = new Map<string, BoardScrollAnchor>();
  private readonly lastWindowUse = new Map<string, number>();
  private readonly movePins = new Map<number, string[]>();
  private conflictRecoveryFingerprint: string | null = null;
  private useSequence = 0;
  private trimming = false;
  private activeTaskReads = 0;
  private stepReceiptRevision = 0;
  private readonly readWaiters: { resume: () => void; cancel: () => void }[] = [];

  constructor(
    api: KanbanApi,
    query: Query,
    identity: string,
    anchor: (column: string) => BoardScrollAnchor | null,
    changed: (pages: Record<string, BoardColumnPage>) => void,
    visibleColumns?: () => number[],
    protectedColumns?: () => string[],
  ) {
    this.api = api;
    this.query = query;
    this.identity = identity;
    this.anchor = anchor;
    this.changed = changed;
    this.visibleColumns = visibleColumns ?? (() => this.columns.map(column => column.id));
    this.protectedColumns = protectedColumns ?? (() => []);
  }

  start() {
    this.ready = true;
    this.configure(this.columns, this.headerProof);
  }

  configure(columns: ColumnDto[], headerProof?: BoardTaskHeaderProof) {
    this.columns = columns;
    this.headerProof = headerProof;
    if (!this.active || !this.ready) return;
    for (const [name, reader] of this.readers) {
      if (!columns.some(column => column.columnName === name && column.id === reader.id)) {
        reader.controller.dispose();
        this.pendingReaders.delete(reader);
        this.forcedReaders.delete(reader);
        this.readers.delete(name);
        this.staleDestinations.delete(name);
        delete this.pages[name];
        if (this.refreshBaseline) delete this.refreshBaseline[name];
        this.retainedBookmarks.delete(name);
        this.lastWindowUse.delete(name);
      }
    }
    for (const column of columns)
      if (!this.readers.has(column.columnName)) {
        const reader = this.createReader(column);
        this.readers.set(column.columnName, reader);
      }
    this.publishPages();
    void this.admitViewport();
  }

  admitViewport() {
    if (!this.active || !this.ready) return Promise.resolve();
    if (this.trimWarmWindows()) this.publishPages();
    const visible = new Set(this.visibleColumns());
    const readers = [...this.readers.values()].filter(reader => {
      const page = reader.controller.snapshot();
      return visible.has(reader.id) && this.hasAcceptedDiscovery(reader)
        && !page.loaded && !page.loading && !page.error && !page.refreshRequired && !page.accessDenied;
    });
    return this.refreshReaders(readers, false);
  }

  dispose() {
    this.active = false;
    this.refreshBaseline = null;
    this.pendingReaders.clear();
    this.forcedReaders.clear();
    this.readers.forEach(reader => reader.controller.dispose());
    this.preflightRequests.forEach((_name, request) => request.abort());
    this.preflightRequests.clear();
    this.readers.clear();
    this.staleDestinations.clear();
    this.columns = [];
    this.retainedBookmarks.clear();
    this.lastWindowUse.clear();
    this.movePins.clear();
    Object.keys(this.pages).forEach(name => delete this.pages[name]);
  }

  refresh(names?: string[]) {
    const visible = new Set(this.visibleColumns());
    return this.refreshReaders([...this.readers].filter(([name, reader]) => names
      ? names.includes(name) : reader.controller.snapshot().loaded || visible.has(reader.id)).map(([, reader]) => reader));
  }

  /** Fence reads before sending a write, never infer ordering from its late response. */
  beginStep(previous: TaskStepDto, counts?: ChecklistCountBasis) {
    const readers = [...this.readers.values()]
      .filter(reader => reader.controller.snapshot().items.some(task => task.id === previous.taskId));
    const releases = readers.map(reader => reader.controller.holdReads());
    let finished = false;
    let completed = false;
    return {
      complete: (saved: TaskStepDto) => {
        if (!finished && !completed) {
          completed = true;
          this.acknowledgeStep(previous, saved, readers, counts);
        }
      },
      release: () => {
        if (finished) return;
        finished = true;
        releases.forEach(release => release());
      },
    };
  }

  /** Preserve a confirmed checkbox save even if the following bounded read fails. */
  private acknowledgeStep(previous: TaskStepDto, saved: TaskStepDto, readers: ColumnReader[], counts?: ChecklistCountBasis) {
    if (!this.active || saved.id !== previous.id || saved.taskId !== previous.taskId) return;
    this.stepReceiptRevision++;

    // The receipt has no collection version. Future moves must revalidate their
    // destination, including untouched columns, without eagerly reloading them.
    this.readers.forEach((_, name) => this.staleDestinations.add(name));
    for (const reader of readers) {
      if (![...this.readers.values()].includes(reader)) continue;
      const page = reader.controller.snapshot();
      if (page.accessDenied || !page.items.some(task => task.id === saved.taskId)) continue;

      const items = page.items.map(task => {
        if (task.id !== saved.taskId) return task;
        const known = task.stepPreview?.find(step => step.id === saved.id);
        const basis = counts ?? (known ? { totalCount: task.stepCount, completedCount: task.completedStepCount } : undefined);
        const before = counts ? previous : known;
        return {
          ...task,
          stepCount: basis?.totalCount ?? task.stepCount,
          completedStepCount: basis && before ? Math.max(0, Math.min(basis.totalCount,
            basis.completedCount + Number(saved.isComplete) - Number(before.isComplete))) : task.completedStepCount,
          stepPreview: task.stepPreview?.map(step => step.id === saved.id ? saved : step),
        };
      });
      reader.controller.updateRetainedItems(items, page.totalCount);
    }
  }

  /** A revision refresh replaces one retained board view, not individual card placements. */
  async refreshRetained() {
    if (!this.active || !this.ready) {
      return;
    }
    this.retainedRefreshes++;
    this.refreshBaseline ??= { ...this.pages };
    this.publishPages();

    try {
      await this.refresh();
    } finally {
      if (--this.retainedRefreshes === 0) {
        this.refreshBaseline = null;
        if (this.active) {
          this.trimWarmWindows();
          this.publishPages();
        }
      }
    }
  }

  private publishPages() {
    const baseline = this.refreshBaseline;
    if (!baseline) {
      this.changed({ ...this.pages });
      return;
    }

    // Keep membership, counts and bookmarks from the same displayed revision
    // until the bounded drain settles. Denial always withdraws rows immediately.
    this.changed(Object.fromEntries(
      Object.entries(this.pages).map(([name, page]) => {
        if (page.accessDenied) {
          return [name, page];
        }
        const previous = baseline[name];
        return [name, {
          ...page,
          items: previous?.items ?? [],
          totalCount: previous?.totalCount ?? null,
          collectionVersion: previous?.collectionVersion ?? null,
          loaded: previous?.loaded ?? false,
          scrollRestore: previous?.scrollRestore,
          loading: !page.error && !page.refreshRequired,
        }];
      }),
    ));
  }

  /** Reconcile only an external move's mixed snapshots, never retry malformed or unresolved conflicts. */
  recoverMixedRevisionConflicts(): Promise<void> {
    if (!this.active || !this.ready || this.projectingReceipt || this.refreshBaseline) return Promise.resolve();
    const occurrences = new Map<number, { name: string; version: string | null }[]>();
    for (const [name, page] of Object.entries(this.pages))
      for (const item of page.items) {
        const copies = occurrences.get(item.id) ?? [];
        copies.push({ name, version: page.collectionVersion });
        occurrences.set(item.id, copies);
      }
    const conflicts = [...occurrences].filter(([, copies]) => copies.length > 1);
    if (!conflicts.length) {
      const pages = Object.values(this.pages);
      if (pages.length && pages.every(page => this.isHealthyConflictPage(page))) this.conflictRecoveryFingerprint = null;
      return Promise.resolve();
    }
    if (this.conflictRecoveryFingerprint !== null) return Promise.resolve();
    // Same-version duplicate membership is malformed authority, not evidence of an external move.
    if (conflicts.some(([, copies]) => copies.some(copy => !copy.version)
      || new Set(copies.map(copy => copy.version)).size !== copies.length)) return Promise.resolve();
    const names = [...new Set(conflicts.flatMap(([, copies]) => copies.map(copy => copy.name)))].sort();
    if (!names.every(name => this.canRecoverConflictColumn(name))) return Promise.resolve();
    this.conflictRecoveryFingerprint = JSON.stringify(conflicts.sort(([left], [right]) => left - right)
      .map(([id, copies]) => [id, copies.map(copy => [this.readers.get(copy.name)!.id, copy.version]).sort(([left], [right]) => Number(left) - Number(right))]));
    return this.refreshReaders(names.map(name => this.readers.get(name)!));
  }

  private isHealthyConflictPage(page: BoardColumnPage) {
    return page.loaded && !page.loading && !page.error && !page.refreshRequired && !page.accessDenied
      && Boolean(page.collectionVersion) && (!page.retryAt || Date.now() >= page.retryAt);
  }

  private canRecoverConflictColumn(name: string) {
    const reader = this.readers.get(name), page = this.pages[name];
    if (!reader || !page || !this.isHealthyConflictPage(page)
      || this.pendingReaders.has(reader) || this.forcedReaders.has(reader)) return false;
    return ![...this.preflightRequests.values()].includes(name)
      && ![...this.movePins].some(([id, columns]) => columns.includes(name) || page.items.some(item => item.id === id));
  }

  hasSuccessfulPages() {
    const visible = new Set(this.visibleColumns());
    const readers = [...this.readers.values()].filter(reader => reader.controller.snapshot().loaded || visible.has(reader.id));
    const versions = new Set(readers.map(reader => reader.controller.snapshot().collectionVersion));
    return this.active && readers.length > 0 && versions.size === 1 && !versions.has(null) && readers.every(reader => {
      const page = reader.controller.snapshot();
      return page.loaded && !page.loading && !page.error && !page.refreshRequired && !page.accessDenied;
    });
  }

  async prepareMove(name: string, move?: MoveTaskRequestDto) {
    const reader = this.readers.get(name);
    if (!this.active || !reader) return undefined;
    if (!this.staleDestinations.has(name) && !this.pages[name]?.error && !this.pages[name]?.refreshRequired) return this.pages[name];
    const request = new AbortController();
    this.preflightRequests.set(request, name);
    try {
      const page = await this.withTaskReadSlot(request.signal, () => this.api.getBoardTaskPage(this.query.workspaceId, this.query.boardId, reader.id,
        {
          query: this.query.query,
          archive: this.query.archive,
          sort: this.query.sort,
          timeZoneId: Intl.DateTimeFormat().resolvedOptions().timeZone,
          anchorTaskId: move?.afterTaskId ?? undefined,
        }, null, request.signal));
      if (!this.active || request.signal.aborted || this.readers.get(name) !== reader) return undefined;
      if (!Array.isArray(page.items) || page.items.length > 50 || (!page.items.length && page.nextCursor)
        || !page.collectionVersion || typeof page.collectionVersion !== 'string'
        || new Set(page.items.map(item => item.id)).size !== page.items.length
        || page.items.some(item => !this.matchesColumnRead(item, name)))
        throw new Error('The destination read did not match this board. Refresh before moving a card.');
      // Fresh proof is used for this write only. It must not evict or restamp the retained display window.
      return { ...this.pages[name], ...page, loading: false, loaded: true, refreshRequired: false, error: null };
    } catch (error) {
      if (!this.active || request.signal.aborted || this.readers.get(name) !== reader) return undefined;
      await reader.controller.recordReadFailure(error);
      if (!this.active || request.signal.aborted || this.readers.get(name) !== reader) return undefined;
      throw error;
    } finally {
      this.preflightRequests.delete(request);
    }
  }

  reconcileMove(source: string, target: string) {
    this.readers.forEach((_, name) => this.staleDestinations.add(name));
    return this.refresh([source, target]);
  }

  acknowledgeMove(taskId: number, request: MoveTaskRequestDto, result: MoveTaskResultDto): boolean {
    if (!this.active || this.query.query || this.query.sort !== 'manual' || this.query.archive !== 'active') return false;
    // A server-side rebalance changes unseen ranks. Keep the saved overlay until bounded reads replace both windows.
    if (result.requiresColumnRefresh) return false;
    const task = result.task;
    if (this.refreshBaseline) return false;
    const destination = this.columns.find(column => column.id === request.effectiveColumnId && column.columnName === request.category);
    if (!task || task.id !== taskId || task.boardId !== this.query.boardId || task.category !== request.category
      || task.isArchived || !Number.isFinite(task.positionKey) || !destination || !Array.isArray(result.affectedTasks)
      || ('readKind' in task) || (result.clientMoveId && result.clientMoveId !== request.clientMoveId))
      throw new Error('The move acknowledgement did not match this board. Refresh to verify the saved position.');
    const affected = new Map<number, MoveTaskResultDto['affectedTasks'][number]>();
    for (const order of result.affectedTasks) {
      if (!Number.isSafeInteger(order.id) || order.id <= 0 || !Number.isFinite(order.positionKey)
        || typeof order.category !== 'string' || affected.has(order.id))
        throw new Error('The move acknowledgement contained invalid ordering. Refresh to verify the saved position.');
      affected.set(order.id, order);
    }
    const entries = Object.entries(this.pages);
    const original = entries.flatMap(([, page]) => page.items).find(item => item.id === taskId && item.boardId === this.query.boardId);
    if (!original || !this.pages[request.category]?.loaded || entries.some(([, page]) => page.loading || page.accessDenied)) return false;
    for (const [, page] of entries)
      for (const item of page.items) {
        const order = affected.get(item.id);
        if (order && item.id !== taskId && order.category !== item.category)
          throw new Error('The move acknowledgement changed an unrelated placement. Refresh to verify the board.');
      }
    this.readers.forEach((_, name) => this.staleDestinations.add(name));
    const projected = entries.map(([name, page]) => {
      const contained = page.items.some(item => item.id === taskId);
      const items = page.items.filter(item => item.id !== taskId).map(item => {
        const order = affected.get(item.id);
        return order ? { ...item, positionKey: order.positionKey } : item;
      });
      if (name === request.category) items.push({
        ...original,
        category: task.category,
        positionKey: task.positionKey,
        tags: task.tagDisplay != null ? task.tags ?? '' : task.tags ?? original.tags,
        tagDisplay: task.tagDisplay ?? (task.tags == null || task.tags === original.tags ? original.tagDisplay : undefined),
      });
      items.sort((left, right) => left.positionKey - right.positionKey || left.id - right.id);
      const delta = (name === request.category ? 1 : 0) - (contained ? 1 : 0);
      return { name, items, totalCount: page.totalCount === null ? null : Math.max(0, page.totalCount + delta) };
    });
    if (projected.some(page => !this.readers.get(page.name)?.controller.canRetain(page.items))) return false;
    this.projectingReceipt = true;
    try {
      for (const page of projected) this.readers.get(page.name)?.controller.updateRetainedItems(page.items, page.totalCount);
    } finally {
      this.projectingReceipt = false;
    }
    this.publishPages();
    return true;
  }

  more(name: string) {
    if (!this.active) return;
    const reader = this.readers.get(name);
    return this.pages[name]?.refreshRequired || this.pages[name]?.error ? reader?.controller.refresh() : reader?.controller.loadMore();
  }

  previous(name: string) {
    if (this.active) return this.readers.get(name)?.controller.loadPrevious();
  }

  pin(taskId: number, columns: string[] = []) {
    if (this.active) {
      this.movePins.set(taskId, columns);
      this.readers.forEach(reader => reader.controller.pin(taskId));
    }
  }

  unpin(taskId: number) {
    if (this.active) {
      this.movePins.delete(taskId);
      this.readers.forEach(reader => reader.controller.unpin(taskId));
      if (this.trimWarmWindows()) this.publishPages();
    }
  }

  retention() {
    const protectedNames = this.protectedWindowNames();
    const resident = Object.entries(this.pages).filter(([, page]) => page.items.length > 0);
    const protectedWindows = resident.filter(([name]) => protectedNames.has(name)).length;
    const currentRows = new Set(resident.flatMap(([, page]) => page.items));
    return {
      warmWindows: resident.length,
      retainedRows: resident.reduce((sum, [, page]) => sum + page.items.length, 0),
      protectedWindows,
      protectedOverflow: Math.max(0, protectedWindows - boardWarmTaskWindowLimit),
      inFlightWindows: Object.values(this.pages).filter(page => page.loading).length,
      inFlightReads: this.activeTaskReads,
      queuedReads: this.readWaiters.length,
      stagedRows: Object.values(this.refreshBaseline ?? {}).reduce((sum, page) =>
        sum + page.items.filter(item => !currentRows.has(item)).length, 0),
      residentColumnIds: resident.map(([name]) => this.readers.get(name)!.id),
      protectedColumnIds: resident.filter(([name]) => protectedNames.has(name)).map(([name]) => this.readers.get(name)!.id),
      pendingColumnIds: [...this.pendingReaders].map(reader => reader.id),
    };
  }

  private acquireTaskReadSlot(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (this.activeTaskReads < 4) {
      this.activeTaskReads++;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        resume: () => {
          signal.removeEventListener('abort', waiter.cancel);
          this.activeTaskReads++;
          resolve();
        },
        cancel: () => {
          const index = this.readWaiters.indexOf(waiter);
          if (index >= 0) this.readWaiters.splice(index, 1);
          signal.removeEventListener('abort', waiter.cancel);
          reject(signal.reason);
        },
      };
      this.readWaiters.push(waiter);
      signal.addEventListener('abort', waiter.cancel, { once: true });
    });
  }

  private async withTaskReadSlot<T>(signal: AbortSignal, read: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    // Preserve immediate dispatch when a slot is free; only saturated admission queues.
    if (this.activeTaskReads < 4) this.activeTaskReads++;
    else await this.acquireTaskReadSlot(signal);
    try {
      signal.throwIfAborted();
      return await read();
    } finally {
      this.activeTaskReads--;
      this.readWaiters.shift()?.resume();
    }
  }

  private protectedWindowNames() {
    const visible = new Set(this.visibleColumns());
    const names = new Set([...this.protectedColumns(), ...this.preflightRequests.values(), ...[...this.movePins.values()].flat()]);
    for (const [name, reader] of this.readers) {
      const page = reader.controller.snapshot();
      if (visible.has(reader.id) || page.loading || page.error || page.refreshRequired || page.accessDenied
        || this.pendingReaders.has(reader) || this.forcedReaders.has(reader)
        || page.items.some(item => this.movePins.has(item.id)) || this.anchor(name)?.pinnedTaskIds?.length) names.add(name);
    }
    return names;
  }

  private trimWarmWindows() {
    if (this.trimming || !this.active || this.projectingReceipt) return false;
    const protectedNames = this.protectedWindowNames();
    const resident = [...this.readers].filter(([, reader]) => reader.controller.snapshot().items.length > 0);
    const victims = resident.filter(([name]) => !protectedNames.has(name))
      .sort(([left], [right]) => (this.lastWindowUse.get(left) ?? 0) - (this.lastWindowUse.get(right) ?? 0));
    let remaining = resident.length;
    let changed = false;
    this.trimming = true;
    try {
      for (const [name, reader] of victims) {
        if (remaining <= boardWarmTaskWindowLimit) break;
        const bookmark = this.anchor(name) ?? this.retainedBookmarks.get(name) ?? null;
        if (bookmark) this.retainedBookmarks.set(name, bookmark);
        if (!reader.controller.releaseTaskRows(bookmark)) continue;
        this.lastWindowUse.delete(name);
        remaining--;
        changed = true;
      }
    } finally {
      this.trimming = false;
    }
    return changed;
  }

  beginning(name: string) {
    if (this.active) return this.readers.get(name)?.controller.beginning();
  }

  private refreshReaders(readers: ColumnReader[], forced = true): Promise<void> {
    if (!this.active) return Promise.resolve();
    readers.forEach(reader => {
      this.pendingReaders.add(reader);
      if (forced) this.forcedReaders.add(reader);
    });
    this.drainPromise ??= this.drain().finally(() => {
      this.drainPromise = null;
      // A reader can be queued after the loop finishes but before this promise
      // settles. Keep its caller awaiting the new drain instead of losing it.
      if (this.active && this.pendingReaders.size) return this.refreshReaders([], false);
    });
    return this.drainPromise;
  }

  private async drain() {
    while (this.pendingReaders.size && this.active) {
      const batch = [...this.pendingReaders].slice(0, 4);
      batch.forEach(reader => this.pendingReaders.delete(reader));
      const visible = new Set(this.visibleColumns());
      const admitted = batch.filter(reader => [...this.readers.values()].includes(reader)
        && (this.forcedReaders.has(reader) || (visible.has(reader.id) && this.hasAcceptedDiscovery(reader))));
      batch.forEach(reader => this.forcedReaders.delete(reader));
      const receiptRevision = this.stepReceiptRevision;
      const readsBefore = new Map(admitted.map(reader => [reader, reader.controller.readRevision()]));
      await Promise.all(admitted.map(reader => reader.controller.refresh()));
      for (const [name, reader] of this.readers)
        if (receiptRevision === this.stepReceiptRevision && readsBefore.has(reader)
          && reader.controller.readRevision() > readsBefore.get(reader)!
          && this.pages[name]?.loaded && !this.pages[name]?.error)
          this.staleDestinations.delete(name);
    }
  }

  private hasAcceptedDiscovery(reader: ColumnReader) {
    const column = this.columns.find(item => item.id === reader.id) as RenderedColumnCard | undefined;
    // Header paging temporarily retains rows while withdrawing their accepted
    // proof. Wait for discovery to settle before automatic cold task reads;
    // explicit refresh and mutation recovery still obtain real task authority.
    return column?.readKind !== 'summary' || Boolean(this.headerProof?.version);
  }

  private createReader(column: ColumnDto): ColumnReader {
    let sequence = 0;
    const name = column.columnName;
    const controller = new BoardTaskWindow(
      (query, signal) => this.readTaskWindow(column, query, signal),
      () => this.anchor(name) ?? this.retainedBookmarks.get(name) ?? null,
      (state, viewport, beginning) => {
        if (!this.active || this.readers.get(name)?.controller !== controller) return;
        const previous = this.pages[name];
        if (state.accessDenied && this.refreshBaseline) delete this.refreshBaseline[name];
        const receiptShiftedWindow = this.projectingReceipt && state.items.length >= boardTaskWindowLimit
          && (previous?.items.length ?? 0) >= boardTaskWindowLimit
          && (previous.items[0]?.id !== state.items[0]?.id || previous.items.at(-1)?.id !== state.items.at(-1)?.id);
        const bookmark = beginning && state.items.length ? { taskId: state.items[0].id, offset: 0 } : viewport;
        // A temporarily unrendered viewport is not a request to return to row zero.
        const restore = bookmark && state.items.some(item => item.id === bookmark.taskId)
          && state.loaded && !state.loading && !state.error && (!this.projectingReceipt || receiptShiftedWindow);
        this.pages[name] = {
          ...state,
          scrollRestore: restore ? {
            sequence: `${this.identity}:${column.id}:${++sequence}`,
            offset: bookmark.offset,
            taskId: bookmark.taskId,
            index: state.items.findIndex(item => item.id === bookmark.taskId),
          } : this.pages[name]?.scrollRestore,
        };
        if (this.trimming) return;
        if (state.items.length) this.lastWindowUse.set(name, ++this.useSequence);
        if (!this.projectingReceipt) {
          this.trimWarmWindows();
          this.publishPages();
        }
      },
    );
    return { id: column.id, controller };
  }

  private emptyHeaderPage(column: ColumnDto, window: TaskWindowRead): CollectionPage<TaskSummaryDto> | null {
    const header = this.columns.find(item => item.id === column.id) as RenderedColumnCard | undefined;
    const proof = this.headerProof;
    if (!proof || header?.readKind !== 'summary' || header.taskCount !== 0
      || !this.isUnanchoredFirstRead(window) || !this.hasHealthyUnloadedWindow(column.columnName)) return null;
    if (Object.values(this.pages).some(item => item.collectionVersion && item.collectionVersion !== proof.version)) return null;
    // The authorized effective-header count and task page share this workspace revision.
    // It proves an empty first page, never a replacement for a failed read or receipt.
    return { items: [], nextCursor: null, totalCount: 0, collectionVersion: proof.version };
  }

  private isUnanchoredFirstRead(window: TaskWindowRead) {
    return window.cursor === null && window.anchorTaskId === undefined && window.beforeTaskId === undefined;
  }

  private hasHealthyUnloadedWindow(name: string) {
    const page = this.readers.get(name)?.controller.snapshot();
    return page && !page.loaded && !page.error && !page.accessDenied && !page.refreshRequired
      && !this.staleDestinations.has(name);
  }

  private async readTaskWindow(column: ColumnDto, window: TaskWindowRead, signal: AbortSignal): Promise<CollectionPage<TaskSummaryDto>> {
    signal.throwIfAborted();
    const empty = this.emptyHeaderPage(column, window);
    if (empty) return empty;
    const page = await this.withTaskReadSlot(signal, () => this.api.getBoardTaskPage(this.query.workspaceId, this.query.boardId, column.id,
      {
        query: this.query.query,
        archive: this.query.archive,
        sort: this.query.sort,
        timeZoneId: Intl.DateTimeFormat().resolvedOptions().timeZone,
        anchorTaskId: window.anchorTaskId,
        beforeTaskId: window.beforeTaskId,
      }, window.cursor, signal));
    signal.throwIfAborted();
    if (!Array.isArray(page.items) || page.items.length > 50 || (!page.items.length && page.nextCursor)
      || page.items.some(item => !this.matchesColumnRead(item, column.columnName)))
      throw { status: 400, code: 'paging_response_invalid', message: 'The task read did not match this board column.' };
    return page;
  }

  private matchesColumnRead(item: TaskSummaryDto, name: string) {
    // The first configured column legitimately owns unmapped categories. The rendered catalog may be partial.
    return item.boardId === this.query.boardId && Number.isSafeInteger(item.id) && item.id > 0
      && (item.category === name || !this.columns.some(column => column.columnName === item.category));
  }

}
