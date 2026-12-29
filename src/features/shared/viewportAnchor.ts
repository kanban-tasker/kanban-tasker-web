export type ViewportAnchor = { id: number; offset: number };

function scrollContainer(element: HTMLElement): HTMLElement | null {
  for (let parent: HTMLElement | null = element; parent && parent !== document.body; parent = parent.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) return parent;
  }
  return null;
}

export function readViewportAnchor(panel: HTMLElement | null, attribute: string, excludedId?: number): ViewportAnchor | undefined {
  if (!panel) return undefined;
  const viewport = scrollContainer(panel)?.getBoundingClientRect();
  const row = [...panel.querySelectorAll<HTMLElement>(`[${attribute}]`)].find(element => {
    if (Number(element.getAttribute(attribute)) === excludedId) return false;
    const bounds = element.getBoundingClientRect();
    return bounds.bottom > Math.max(0, viewport?.top ?? 0)
      && bounds.top < Math.min(window.innerHeight, viewport?.bottom ?? window.innerHeight);
  });
  const id = Number(row?.getAttribute(attribute));
  return row && Number.isSafeInteger(id) && id > 0 ? { id, offset: row.getBoundingClientRect().top } : undefined;
}

export function restoreViewportAnchor(panel: HTMLElement | null, attribute: string, anchor: ViewportAnchor): void {
  if (!Number.isSafeInteger(anchor.id) || anchor.id <= 0) return;
  const row = panel?.querySelector<HTMLElement>(`[${attribute}="${anchor.id}"]`);
  if (!row) return;
  const delta = row.getBoundingClientRect().top - anchor.offset;
  const container = scrollContainer(row);
  if (container) container.scrollBy(0, delta);
  else window.scrollBy(0, delta);
}
