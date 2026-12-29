import type { AgendaTaskDto, TaskStepDto } from '../../models/kanban';
import type { CollectionPage } from '../../models/paging';
import type { KanbanApi } from '../../services/kanbanApi';
import { BoundedBoardWindow, type BoardWindowRead, type BoardWindowState, type BoardWindowBookmark } from '../shared/BoundedBoardWindow';

export type AgendaStepReceipt = { workspaceId: number; taskId: number; step: TaskStepDto; total: number; completed: number };
export type AgendaChecklistState = {
  page: BoardWindowState<TaskStepDto> | null;
  preview: TaskStepDto[];
  pending: boolean;
  uncertain: boolean;
  error: string | null;
};
type Entry = {
  workspaceId: number;
  taskId: number;
  state: AgendaChecklistState;
  window: BoundedBoardWindow<TaskStepDto>;
  listeners: Set<() => void>;
  readers: number;
  expanded: number;
  bookmarks: Set<() => BoardWindowBookmark | null>;
  seen: number;
  preview: TaskStepDto[];
  summary?: { total: number; completed: number; updatedAt: string | null };
  stale: boolean;
  releaseRead?: () => void;
};
type QueuedRead = { signal: AbortSignal; start: () => void; reject: (reason: unknown) => void; abort: () => void };
type ChecklistPeer = { hold: () => () => void; accept: (step: TaskStepDto) => void; refresh: () => void };

/** Scoped to one authenticated API instance; row recycling never owns a submitted write. */
export class AgendaChecklistCoordinator {
  private readonly api: KanbanApi;
  private readonly entries = new Map<string, Entry>();
  private readonly receipts = new Set<(receipt: AgendaStepReceipt) => void>();
  private readonly summaries = new Set<BoundedBoardWindow<AgendaTaskDto>>();
  private readonly peers = new Map<string, Set<ChecklistPeer>>();
  private readonly joiningPeers = new Map<string, Map<ChecklistPeer, () => void>>();
  private readonly queue: QueuedRead[] = [];
  private running = 0;
  private clock = 0;

  constructor(api: KanbanApi) { this.api = api; }

  bindAgendaWindow(window: BoundedBoardWindow<AgendaTaskDto>) {
    this.summaries.add(window);
    return () => { this.summaries.delete(window); };
  }

  bindChecklist(workspaceId: number, taskId: number, hold: () => () => void, accept: (step: TaskStepDto) => void,
    refresh: () => void = () => {}) {
    const key = `${workspaceId}:${taskId}`;
    const peers = this.peers.get(key) ?? new Set();
    const peer = { hold, accept, refresh };
    peers.add(peer);
    this.peers.set(key, peers);
    this.joiningPeers.get(key)?.set(peer, peer.hold());
    return () => { peers.delete(peer); if (!peers.size) this.peers.delete(key); };
  }

  subscribeReceipt(listener: (receipt: AgendaStepReceipt) => void) {
    this.receipts.add(listener);
    return () => { this.receipts.delete(listener); };
  }

  snapshot(workspaceId: number, taskId: number) { return this.entry(workspaceId, taskId).state; }

  acceptSummary(workspaceId: number, task: AgendaTaskDto) {
    if (typeof task.checklistCount !== 'number' || typeof task.completedChecklistCount !== 'number'
      || !Number.isSafeInteger(task.checklistCount) || !Number.isSafeInteger(task.completedChecklistCount)
      || task.checklistCount < 0 || task.completedChecklistCount < 0 || task.completedChecklistCount > task.checklistCount) return;
    const entry = this.entry(workspaceId, task.id);
    const next = { total: task.checklistCount, completed: task.completedChecklistCount, updatedAt: task.updatedAt ?? null };
    const previous = entry.summary;
    entry.summary = next;
    if (!previous || previous.total === next.total && previous.completed === next.completed && previous.updatedAt === next.updatedAt
      || entry.state.pending || entry.state.uncertain) return;
    const page = entry.state.page;
    // Our own receipt projects the same counts into the agenda; it must not interrupt its reconciliation read.
    if (page && page.totalCount === next.total && page.stepCounts?.completedCount === next.completed && previous.updatedAt === next.updatedAt) return;
    entry.stale = true;
    const release = entry.window.holdReads();
    release();
    if (page) entry.window.updateRetainedItems(page.items, next.total, { completedCount: next.completed });
    if (entry.readers) void this.refresh(workspaceId, task.id);
  }

  subscribe(workspaceId: number, taskId: number, listener: () => void) {
    const entry = this.entry(workspaceId, taskId);
    entry.listeners.add(listener);
    return () => { entry.listeners.delete(listener); this.trim(); };
  }

  observe(workspaceId: number, taskId: number, expanded: boolean, bookmark: () => BoardWindowBookmark | null = () => null) {
    const entry = this.entry(workspaceId, taskId);
    const expanding = expanded && !entry.expanded;
    if (expanded) entry.bookmarks.add(bookmark);
    entry.readers++;
    if (expanded) entry.expanded++;
    entry.releaseRead?.();
    entry.releaseRead = undefined;
    entry.seen = ++this.clock;
    if (!entry.state.pending && !entry.state.uncertain && (entry.stale || !entry.state.page?.loaded || !entry.preview.length || expanding) && (!entry.state.page?.error || entry.stale)
      && (!entry.state.page?.loading || expanding))
      void (expanding ? entry.window.beginning() : entry.window.refresh());
    return () => {
      entry.bookmarks.delete(bookmark);
      entry.readers--;
      if (expanded) entry.expanded--;
      if (expanded && !entry.expanded && !entry.state.pending) this.collapse(entry);
      if (!entry.readers) {
        entry.releaseRead ??= entry.window.holdReads();
        if (!entry.state.pending) this.collapse(entry);
      }
      this.trim();
    };
  }

  async refresh(workspaceId: number, taskId: number) {
    const entry = this.entry(workspaceId, taskId);
    if (entry.state.pending) return;
    const revision = entry.window.readRevision();
    await (entry.expanded ? entry.window.refresh() : entry.window.beginning());
    if (!entry.state.page?.error && entry.state.page?.loaded && entry.window.readRevision() > revision)
      this.publish(entry, { ...entry.state, uncertain: false, error: null });
  }

  async navigate(workspaceId: number, taskId: number, direction: 'more' | 'previous' | 'start') {
    const entry = this.entry(workspaceId, taskId);
    if (entry.state.pending || entry.state.uncertain) return;
    if (direction === 'start') await entry.window.beginning();
    else if (direction === 'previous') await entry.window.loadPrevious();
    else await entry.window.loadMore();
  }

  async toggle(workspaceId: number, taskId: number, stepId: number, complete: boolean) {
    const entry = this.entry(workspaceId, taskId);
    const page = entry.state.page;
    const previous = page?.items.find(step => step.id === stepId) ?? entry.preview.find(step => step.id === stepId);
    if (!previous || previous.isComplete === complete || entry.state.pending || entry.state.uncertain
      || page?.accessDenied || page?.totalCount == null || !page.stepCounts) return;
    const release = entry.window.holdReads();
    const peers = [...(this.peers.get(`${workspaceId}:${taskId}`) ?? [])];
    const releases = peers.map(peer => peer.hold());
    const key = `${workspaceId}:${taskId}`;
    const joining = new Map<ChecklistPeer, () => void>();
    this.joiningPeers.set(key, joining);
    const summaries = [...this.summaries].filter(window => window.snapshot().items
      .some(task => task.id === taskId && task.workspaceId === workspaceId));
    const summaryReleases = summaries.map(window => window.holdReads());
    const total = page.totalCount;
    const completed = page.stepCounts.completedCount;
    const optimistic = { ...previous, isComplete: complete, completedAt: complete ? new Date().toISOString() : undefined };
    this.publish(entry, { ...entry.state, pending: true, error: null });
    this.project(entry, optimistic, total, completed + Number(complete) - Number(previous.isComplete));
    let confirmed = false;
    let submitted = false;
    try {
      const owned = await this.api.getOwnedStep(taskId, workspaceId, stepId);
      submitted = true;
      const saved = await this.api.setStepCompletion(owned.taskId, owned.id, complete, workspaceId);
      if (saved.id !== stepId || saved.taskId !== taskId) throw new Error('The checklist receipt did not match this task.');
      this.project(entry, saved, total, completed + Number(saved.isComplete) - Number(previous.isComplete));
      confirmed = true;
      const receipt = { workspaceId, taskId, step: saved, total,
        completed: completed + Number(saved.isComplete) - Number(previous.isComplete) };
      for (const window of summaries) {
        if (!this.summaries.has(window)) continue;
        const summary = window.snapshot();
        try {
          window.updateRetainedItems(summary.items.map(task => task.id === taskId && task.workspaceId === workspaceId
            ? { ...task, checklistCount: receipt.total, completedChecklistCount: receipt.completed } : task), summary.totalCount);
        } catch { /* A detached summary cannot roll back the server receipt. */ }
      }
      for (const peer of peers) {
        try { if (this.peers.get(`${workspaceId}:${taskId}`)?.has(peer)) peer.accept(saved); }
        catch { /* The server receipt remains authoritative if an editor was detached. */ }
      }
      for (const listener of this.receipts) {
        try { listener(receipt); } catch { /* A view cannot turn a confirmed receipt into a rejected write. */ }
      }
    } catch (error) {
      const status = (error as { status?: number })?.status;
      const definite = !submitted || typeof status === 'number' && status >= 400 && status < 500 && status !== 408;
      this.project(entry, previous, total, completed);
      this.publish(entry, { ...entry.state, uncertain: !definite,
        error: definite ? 'The step could not be saved. Try again.' : 'The save could not be confirmed. Refresh steps before trying again.' });
    } finally {
      release();
      releases.forEach(releasePeer => releasePeer());
      summaryReleases.forEach(releaseSummary => releaseSummary());
      this.publish(entry, { ...entry.state, pending: false });
      this.joiningPeers.delete(key);
      for (const [peer, releasePeer] of joining) {
        releasePeer();
        // New/replacement readers get an authoritative read, never the captured owner's receipt.
        if (this.peers.get(key)?.has(peer)) peer.refresh();
      }
    }
    // A background read never clears the receipt on a transport failure.
    if (confirmed && entry.readers) {
      if (!entry.expanded) this.collapse(entry);
      await (entry.expanded ? entry.window.refresh() : entry.window.beginning());
    }
    if (!entry.expanded) this.collapse(entry);
    this.trim();
  }

  private entry(workspaceId: number, taskId: number): Entry {
    const key = `${workspaceId}:${taskId}`;
    const known = this.entries.get(key);
    if (known) return known;
    const entry: Entry = {
      workspaceId, taskId, state: { page: null, preview: [], pending: false, uncertain: false, error: null },
      listeners: new Set(), bookmarks: new Set(), readers: 0, expanded: 0, seen: ++this.clock, preview: [], stale: false,
      window: null!,
    };
    entry.window = new BoundedBoardWindow<TaskStepDto>(
      (seek, signal) => this.read(entry, seek, signal), () => this.bookmark(entry),
      page => {
        if (page.loaded && !page.hasPrevious) entry.preview = page.items.slice(0, 3);
        this.publish(entry, { ...entry.state, page });
      }, 300, 50);
    this.entries.set(key, entry);
    return entry;
  }

  private read(entry: Entry, seek: BoardWindowRead, signal: AbortSignal): Promise<CollectionPage<TaskStepDto>> {
    return this.admit(signal, async () => {
      const page = await this.api.getStepPage(entry.taskId, entry.workspaceId, seek.cursor, signal,
        seek.anchorId, true, seek.beforeId, true, entry.expanded ? 50 : 3);
      signal.throwIfAborted();
      entry.stale = false;
      return page;
    });
  }

  private admit<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const item: QueuedRead = { signal, reject, abort: () => {
        const index = this.queue.indexOf(item);
        if (index >= 0) this.queue.splice(index, 1);
        reject(new DOMException('Read cancelled.', 'AbortError'));
      }, start: () => {
        signal.removeEventListener('abort', item.abort);
        this.running++;
        void run().then(resolve, reject).finally(() => { this.running--; this.pump(); });
      } };
      if (signal.aborted) { item.abort(); return; }
      signal.addEventListener('abort', item.abort, { once: true });
      this.queue.push(item);
      this.pump();
    });
  }

  private pump() {
    while (this.running < 4 && this.queue.length) {
      const item = this.queue.shift()!;
      if (item.signal.aborted) item.abort(); else item.start();
    }
  }

  private project(entry: Entry, step: TaskStepDto, total: number, completed: number) {
    entry.preview = entry.preview.map(item => item.id === step.id ? step : item);
    const items = entry.window.snapshot().items.map(item => item.id === step.id ? step : item);
    entry.window.updateRetainedItems(items, total, { completedCount: Math.max(0, Math.min(total, completed)) });
  }

  private collapse(entry: Entry) {
    // A duplicate preview does not own an obsolete expanded read or its retained window.
    const release = entry.window.holdReads();
    release();
    if (entry.state.uncertain) return;
    if (entry.state.page && (entry.state.page.items.length > 3 || entry.state.page.hasPrevious)) {
      // Preserve the receipt baseline, including after a failed follow-up read.
      // Expansion always obtains a fresh first page before using any continuation.
      const state = entry.state.page;
      entry.window.updateRetainedItems(entry.preview, state.totalCount, state.stepCounts);
    }
  }

  private publish(entry: Entry, state: AgendaChecklistState) {
    entry.state = { ...state, preview: state.page?.accessDenied ? [] : entry.preview };
    entry.listeners.forEach(listener => listener());
  }

  private bookmark(entry: Entry) {
    for (const read of entry.bookmarks) { const anchor = read(); if (anchor) return anchor; }
    return null;
  }

  private trim() {
    const inactive = [...this.entries.entries()].filter(([, entry]) => !entry.readers && !entry.state.pending && !entry.state.uncertain
      && (entry.preview.length > 0 || !entry.listeners.size))
      .sort((a, b) => a[1].seen - b[1].seen);
    for (const [key, entry] of inactive.slice(0, Math.max(0, inactive.length - 50))) {
      if (entry.listeners.size) {
        // Compact/offscreen rows may still subscribe to authoritative counts, but do not pin detail caches.
        entry.preview = [];
        const page = entry.window.snapshot();
        entry.window.updateRetainedItems([], page.totalCount, page.stepCounts);
      } else {
        entry.window.dispose();
        this.entries.delete(key);
      }
    }
  }
}

const scopes = new WeakMap<KanbanApi, AgendaChecklistCoordinator>();
export function agendaChecklistFor(api: KanbanApi) {
  let scope = scopes.get(api);
  if (!scope) { scope = new AgendaChecklistCoordinator(api); scopes.set(api, scope); }
  return scope;
}
