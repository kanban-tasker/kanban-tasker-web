import type { ScheduleOccurrenceDto } from '../../models/kanban';
import type { CollectionPage } from '../../models/paging';
import { BoundedBoardWindow, type BoardWindowBookmark, type BoardWindowRead, type BoardWindowState } from '../shared/BoundedBoardWindow';

export type ScheduleWindowRow = { id: number; occurrence: ScheduleOccurrenceDto };
export type ScheduleWindowState = BoardWindowState<ScheduleWindowRow>;

/** Projection ordinals own discovery; original occurrence identities/dates remain presentation data. */
export class ScheduleOccurrenceWindow extends BoundedBoardWindow<ScheduleWindowRow> {
  constructor(
    read: (seek: BoardWindowRead, signal: AbortSignal) => Promise<CollectionPage<ScheduleOccurrenceDto>>,
    bookmark: () => BoardWindowBookmark | null,
    changed: (state: ScheduleWindowState, bookmark: BoardWindowBookmark | null, beginning?: boolean) => void,
  ) {
    super(async (seek, signal) => {
      const page = await read(seek, signal);
      return {
        ...page,
        items: page.items.map(occurrence => {
          if (!Number.isSafeInteger(occurrence.projectionOrdinal) || occurrence.projectionOrdinal! <= 0) {
            throw new Error('The schedule response is missing its projection occurrence ordinal.');
          }
          return { id: occurrence.projectionOrdinal!, occurrence };
        }),
      };
    }, bookmark, changed, 300, 50);
  }
}
