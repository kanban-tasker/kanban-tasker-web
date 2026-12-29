import { restoreViewportAnchor, type ViewportAnchor } from '../features/shared/viewportAnchor';

/** Deleting the first retained row can exhaust the inner scroller's origin. */
export function restoreTaskActivityViewport(
  panel: HTMLElement | null,
  anchor: ViewportAnchor,
  isCurrent: () => boolean,
): void {
  if (!Number.isSafeInteger(anchor.id) || anchor.id <= 0) return;
  const inner = panel?.closest<HTMLElement>('.task-activity-scroll');
  const outer = panel?.closest<HTMLElement>('.task-editor-scroll');
  const row = panel?.querySelector<HTMLElement>(`[data-activity-id="${anchor.id}"]`);
  if (!panel?.isConnected || !inner?.isConnected || !outer?.isConnected || !row?.isConnected
    || !inner.contains(panel) || !outer.contains(inner) || !isCurrent()) return;

  restoreViewportAnchor(panel, 'data-activity-id', anchor);
  if (!isCurrent() || !row.isConnected || !outer.contains(row)) return;
  const residual = row.getBoundingClientRect().top - anchor.offset;
  const maximum = Math.max(0, outer.scrollHeight - outer.clientHeight);
  outer.scrollTop = Math.max(0, Math.min(maximum, outer.scrollTop + residual));
}
