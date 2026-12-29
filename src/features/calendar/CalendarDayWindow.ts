import type { AgendaTaskDto } from '../../models/kanban';
import type { CollectionPage } from '../../models/paging';
import { BoundedBoardWindow, type BoardWindowBookmark, type BoardWindowRead, type BoardWindowState } from '../shared/BoundedBoardWindow';

export type CalendarDayWindowState = BoardWindowState<AgendaTaskDto>;
export type CalendarDayBookmark = BoardWindowBookmark;
export type CalendarDaySeek = BoardWindowRead;

/** Each civil day owns one reversible window; task details and month counts remain separate. */
export class CalendarDayWindow extends BoundedBoardWindow<AgendaTaskDto> {
  constructor(read: (query: CalendarDaySeek, signal: AbortSignal) => Promise<CollectionPage<AgendaTaskDto>>,
    bookmark: () => CalendarDayBookmark | null,
    changed: (state: CalendarDayWindowState, bookmark: CalendarDayBookmark | null) => void) {
    super(read, bookmark, changed, 300, 50, true);
  }
}
