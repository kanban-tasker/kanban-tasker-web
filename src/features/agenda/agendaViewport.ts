import { readViewportAnchor, restoreViewportAnchor } from '../shared/viewportAnchor';

/** Restore each independent agenda list, including Calendar's duplicate Today list. */
export function changeAgendaLayout(root: HTMLElement | null, change: () => void) {
  const panels = root ? [...root.querySelectorAll<HTMLElement>('.overview-results, .today-task-scroll, .calendar-task-scroll')] : [];
  const anchors = panels.map(panel => ({ panel, anchor: readViewportAnchor(panel, 'data-task-id') }));
  change();
  requestAnimationFrame(() => {
    for (const { panel, anchor } of anchors) {
      if (anchor && panel.isConnected) restoreViewportAnchor(panel, 'data-task-id', anchor);
    }
  });
}
