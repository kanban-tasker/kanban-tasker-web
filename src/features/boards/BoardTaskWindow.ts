import type { CollectionPage } from '../../models/paging';
import type { TaskSummaryDto } from '../../models/collectionSummaries';
import { BoundedBoardWindow, type BoardWindowState } from '../shared/BoundedBoardWindow';
import type { BoardScrollAnchor } from './useBoardTaskPages';

export type TaskWindowRead = { cursor: string | null; anchorTaskId?: number; beforeTaskId?: number };
export type TaskWindowState = BoardWindowState<TaskSummaryDto>;
export const boardTaskWindowLimit = 300;

export class BoardTaskWindow extends BoundedBoardWindow<TaskSummaryDto> {
  releaseTaskRows(bookmark: BoardScrollAnchor | null) {
    const anchor = bookmark
      ? { id: bookmark.taskId, offset: bookmark.offset, pinnedIds: bookmark.pinnedTaskIds }
      : null;
    return this.releaseRetained(anchor);
  }

  constructor(read: (request: TaskWindowRead, signal: AbortSignal) => Promise<CollectionPage<TaskSummaryDto>>,
    bookmark: () => BoardScrollAnchor | null,
    changed: (state: TaskWindowState, bookmark: BoardScrollAnchor | null, beginning?: boolean) => void) {
    super((request, signal) => read({ cursor: request.cursor, anchorTaskId: request.anchorId, beforeTaskId: request.beforeId }, signal),
      () => {
        const value = bookmark();
        return value ? { id: value.taskId, offset: value.offset, pinnedIds: value.pinnedTaskIds } : null;
      },
      (state, value, beginning) => changed(state, value
        ? { taskId: value.id, offset: value.offset, pinnedTaskIds: value.pinnedIds } : null, beginning),
      boardTaskWindowLimit);
  }
}
