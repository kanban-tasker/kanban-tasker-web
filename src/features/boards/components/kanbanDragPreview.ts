/** Visual projection only. Never changes task ranks, window membership or counts. */
export function previewRowOffset(index: number, sourceIndex: number, targetIndex: number | null, extent: number) {
  if (index === sourceIndex) return 0;

  const remainingIndex = index - (sourceIndex >= 0 && index > sourceIndex ? 1 : 0);
  const removed = sourceIndex >= 0 && index > sourceIndex ? extent : 0;
  const inserted = targetIndex !== null && remainingIndex >= targetIndex ? extent : 0;
  return inserted - removed;
}

/** Preserve ordinary overscan and projected-visible rows without mounting the gaps between them. */
export function projectedRenderRange(base: number[], sizes: number[], scrollTop: number, viewportHeight: number,
  sourceIndex: number, targetIndex: number | null, extent: number, gap: number) {
  if (!base.length || extent <= 0 || viewportHeight <= 0) return base;
  const indices = new Set(base);
  if (sourceIndex >= 0) indices.add(sourceIndex);
  let top = 0;
  sizes.forEach((size, index) => {
    const projectedTop = top + previewRowOffset(index, sourceIndex, targetIndex, extent);
    if (index !== sourceIndex && projectedTop + size >= scrollTop && projectedTop <= scrollTop + viewportHeight) {
      indices.add(index);
    }
    top += size + gap;
  });
  return [...indices].sort((left, right) => left - right);
}

/** Undo the complete animated projection when anchoring a slot to original layout. */
export function unprojectedCardRect(element: HTMLElement): DOMRect {
  const rect = element.getBoundingClientRect();
  const row = element.closest<HTMLElement>('.kanban-virtual-row');
  if (!row) return rect;

  const transform = getComputedStyle(row).transform;
  const offset = transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42;
  return new DOMRect(rect.x, rect.y - offset, rect.width, rect.height);
}
