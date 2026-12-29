import type { CollectionPage } from '../../models/paging';
import type { ScheduleOccurrenceDto } from '../../models/kanban';
import type { ScheduleOccurrencePage, ScheduleOccurrenceSeek, ScheduleProjectionRead, ScheduleProjectionStatus } from '../../models/schedulePaging';

type ProjectionReaderOptions = {
  readPage: (projectionId: string | null, cursor: string | null, signal: AbortSignal, seek?: ScheduleOccurrenceSeek) => Promise<ScheduleProjectionRead>;
  readStatus: (projectionId: string, signal: AbortSignal) => Promise<{ operation: ScheduleProjectionStatus; retryAfterMs: number }>;
  preparing: (operation: ScheduleProjectionStatus | null) => void;
  pause?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
};

/** One instance belongs to one immutable account/window/filter query. */
export class ScheduleProjectionReader {
  private projectionId: string | null = null;
  private projectionRetired = false;
  private notBefore = 0;
  private readonly options: ProjectionReaderOptions;

  constructor(options: ProjectionReaderOptions) { this.options = options; }

  async load(cursor: string | null, signal: AbortSignal, seek?: ScheduleOccurrenceSeek): Promise<CollectionPage<ScheduleOccurrenceDto>> {
    try {
      if (this.projectionRetired && (cursor !== null || seek?.anchorOccurrenceOrdinal !== undefined
        || seek?.beforeOccurrenceOrdinal !== undefined)) {
        throw { status: 409, code: 'paging_collection_changed', message: 'This schedule changed. Start from the beginning.' };
      }
      const remaining = this.notBefore - this.now();
      if (remaining > 30_000) throw this.pending();
      if (remaining > 0) await (this.options.pause ?? abortablePause)(remaining, signal);
      const initial = await this.options.readPage(this.projectionId, cursor, signal, seek);
      signal.throwIfAborted();
      if (initial.kind === 'page') return this.complete(initial.page);
      this.projectionId = initial.operation.projectionId;
      await this.waitForReady(initial, signal);
      const ready = await this.options.readPage(this.projectionId, cursor, signal, seek);
      signal.throwIfAborted();
      if (ready.kind === 'page') return this.complete(ready.page);
      throw this.pending();
    } catch (error) {
      if ((error as { status?: number; code?: string })?.status === 409
        && (error as { code?: string }).code === 'paging_collection_changed') {
        this.projectionId = null;
        this.projectionRetired = true;
      }
      throw error;
    }
  }

  private complete(page: ScheduleOccurrencePage): CollectionPage<ScheduleOccurrenceDto> {
    if (page.projectionId) this.projectionId = page.projectionId;
    this.projectionRetired = false;
    this.options.preparing(null);
    return page;
  }

  private async waitForReady(initial: Extract<ScheduleProjectionRead, { kind: 'preparing' }>, signal: AbortSignal): Promise<void> {
    let state = { operation: initial.operation, retryAfterMs: initial.retryAfterMs };
    let waited = 0;
    for (let attempt = 0; attempt < 15; attempt++) {
      signal.throwIfAborted();
      this.options.preparing(state.operation);
      if (state.operation.status === 'ready') return;
      if (state.operation.status === 'failed') throw new Error('Schedule preparation failed. Refresh to try again.');
      if (state.operation.status !== 'queued' && state.operation.status !== 'processing') throw new Error('Unsupported schedule preparation status.');
      // A long server cooldown must not be shortened to fit the automatic polling budget.
      const delay = Math.max(2_000, state.retryAfterMs);
      this.notBefore = this.now() + delay;
      if (waited + delay > 30_000) throw this.pending();
      await (this.options.pause ?? abortablePause)(delay, signal);
      waited += delay;
      state = await this.options.readStatus(state.operation.projectionId, signal);
      if (state.operation.projectionId !== this.projectionId) {
        throw new Error('Schedule preparation returned an unexpected operation. Refresh to try again.');
      }
    }
    signal.throwIfAborted();
    if (state.operation.status !== 'ready') throw this.pending();
  }

  private pending(): Error {
    return new Error('The schedule is still being prepared. Check again to continue; no new preparation will be started.');
  }

  private now(): number { return (this.options.now ?? Date.now)(); }
}

function abortablePause(milliseconds: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const canceled = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', canceled);
      resolve();
    }, milliseconds);
    signal.addEventListener('abort', canceled, { once: true });
  });
}
