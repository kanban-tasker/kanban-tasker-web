import { useEffect, useRef } from 'react';
import { recordHorizontalWheelIntent } from '../shared/horizontalWheelIntent';

/** Only the board's own padding/gaps translate a vertical wheel into horizontal travel. */
export function useBoardBackgroundWheel(isDragging: boolean) {
  const viewportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || isDragging) return;

    const scrollBackground = (event: WheelEvent) => {
      if (event.target !== viewport || event.defaultPrevented || !event.cancelable
        || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
        || event.deltaX !== 0 || event.deltaY === 0) return;

      // An edge gesture still owns a page request even when the current window cannot move.
      recordHorizontalWheelIntent(event, viewport, event.deltaY);

      const lineHeight = Number.parseFloat(getComputedStyle(viewport).lineHeight) || 16;
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? lineHeight
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? viewport.clientWidth : 1;
      const previous = viewport.scrollLeft;
      viewport.scrollLeft += event.deltaY * unit;

      if (viewport.scrollLeft !== previous) event.preventDefault();
    };

    // Capture records intent before either continuation's bubbling listener observes this wheel.
    viewport.addEventListener('wheel', scrollBackground, { passive: false, capture: true });
    return () => viewport.removeEventListener('wheel', scrollBackground, true);
  }, [isDragging]);

  return viewportRef;
}
