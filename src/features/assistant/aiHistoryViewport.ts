import type { BoardWindowBookmark } from '../shared/BoundedBoardWindow';

/** Real row identity and pixel position survive eviction; total scroll height does not. */
export function readAiHistoryBookmark(container: HTMLElement | null, attribute: string): BoardWindowBookmark | null {
  if (!container || container.getClientRects().length === 0
    || getComputedStyle(container).visibility === 'hidden') return null;
  const viewport = container.getBoundingClientRect();
  const rows = Array.from(container.querySelectorAll<HTMLElement>(`[${attribute}]`));
  const row = rows.find(element => element.getBoundingClientRect().bottom > viewport.top);
  if (!row) return null;
  const id = Number(row.getAttribute(attribute));
  return Number.isSafeInteger(id) && id > 0
    ? { id, offset: row.getBoundingClientRect().top - viewport.top }
    : null;
}

export function restoreAiHistoryBookmark(container: HTMLElement | null, attribute: string, bookmark: BoardWindowBookmark | null): void {
  if (!container || !bookmark || container.getClientRects().length === 0
    || getComputedStyle(container).visibility === 'hidden') return;
  const row = container.querySelector<HTMLElement>(`[${attribute}="${bookmark.id}"]`);
  if (!row) return;
  container.scrollTop += row.getBoundingClientRect().top - container.getBoundingClientRect().top - bookmark.offset;
}
