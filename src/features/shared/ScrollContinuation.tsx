import { useEffect, useRef } from 'react';
import { useRetryDeadline } from './useRetryDeadline';
import { horizontalWheelDelta } from './horizontalWheelIntent';
import { Box, Button, Typography } from '@mui/material';

type ContinuationState = {
  nextCursor?: string | null;
  hasMore?: boolean;
  loading?: boolean;
  error?: unknown;
  refreshRequired?: boolean;
  retryAt?: number;
};

async function requestMore(more: () => unknown) {
  try {
    return await more();
  } catch {
    // The page owner reports read errors. Consume this input without replaying it.
    return true;
  }
}

/** Continue only on a downward user gesture, so a visible short list never drains an account. */
export function ScrollContinuation({ state, label, more, disabled = false, horizontal = false, reverse = false, silentLoading = false }: {
  state: ContinuationState | null | undefined;
  label: string;
  more: () => unknown;
  disabled?: boolean;
  horizontal?: boolean;
  reverse?: boolean;
  silentLoading?: boolean;
}) {
  const sentinel = useRef<HTMLDivElement>(null);
  const coolingDown = useRetryDeadline(state?.retryAt);
  const latest = useRef({ state, more, disabled });
  latest.current = { state, more, disabled };
  const available = Boolean((state?.hasMore ?? state?.nextCursor) && !state.error && !state.refreshRequired && !disabled);

  useEffect(() => {
    const element = sentinel.current;
    if (!element || !available) return;
    let container: HTMLElement | null = element.parentElement;
    while (container && !/(auto|scroll)/.test(horizontal ? getComputedStyle(container).overflowX : getComputedStyle(container).overflowY)) container = container.parentElement;
    const target = container ?? window;
    let pending = false;
    let arm: 'gesture' | 'scrollbar' | null = null;
    let inputEpoch = 0;
    const setArm = (value: typeof arm) => {
      arm = value;
      inputEpoch++;
    };
    let touchStart = 0;
    let touchActive = false;
    let touchConsumed = false;
    const continueAtEnd = async () => {
      const current = latest.current;
      if (!arm || pending || current.disabled || current.state?.loading || current.state?.error || current.state?.refreshRequired
        || !(current.state?.hasMore ?? current.state?.nextCursor)) return;
      const bounds = element.getBoundingClientRect();
      const viewport = container?.getBoundingClientRect();
      if (reverse ? horizontal
        ? bounds.right < (viewport?.left ?? 0) - 160 || bounds.left > (viewport?.right ?? window.innerWidth)
        : bounds.bottom < (viewport?.top ?? 0) - 160 || bounds.top > (viewport?.bottom ?? window.innerHeight)
        : horizontal
        ? bounds.left > (viewport?.right ?? window.innerWidth) + 160 || bounds.right < (viewport?.left ?? 0)
        : bounds.top > (viewport?.bottom ?? window.innerHeight) + 160 || bounds.bottom < (viewport?.top ?? 0)) return;
      pending = true;
      const admittedEpoch = inputEpoch;
      if (touchActive) touchConsumed = true;
      const admitted = await requestMore(current.more);
      pending = false;
      // Only explicit false (e.g. no visible bookmark yet) keeps this gesture armed.
      if (admitted !== false && inputEpoch === admittedEpoch) setArm(null);
    };
    let previousTop = horizontal ? container?.scrollLeft ?? window.scrollX : container?.scrollTop ?? window.scrollY;
    const extent = () => horizontal ? container?.scrollWidth ?? document.documentElement.scrollWidth
      : container?.scrollHeight ?? document.documentElement.scrollHeight;
    let previousExtent = extent();
    const scroll = () => {
      const top = horizontal ? container?.scrollLeft ?? window.scrollX : container?.scrollTop ?? window.scrollY;
      const currentExtent = extent();
      const matchingMotion = reverse ? top < previousTop : top > previousTop;
      // Virtual row measurement can shrink the extent and clamp the position
      // against the user's requested direction while bringing the edge in range.
      if (matchingMotion || (arm === 'gesture' && currentExtent < previousExtent)) void continueAtEnd();
      previousTop = top;
      previousExtent = currentExtent;
    };
    const wheel = (event: Event) => {
      const gesture = event as WheelEvent;
      const delta = horizontal ? horizontalWheelDelta(gesture, target) : gesture.deltaY;
      if (!delta) return;
      setArm((reverse ? delta < 0 : delta > 0) ? 'gesture' : null);
      if (arm) void continueAtEnd();
    };
    const key = (event: Event) => {
      const keyboard = event as KeyboardEvent;
      if (keyboard.target instanceof HTMLElement && keyboard.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      // A focused button also receives a click when Space is released.
      if (keyboard.key === ' ' && keyboard.target instanceof HTMLElement && keyboard.target.closest('button, [role="button"]')) return;
      // A schedule slot owns its navigation keys and Space creates a draft.
      if (keyboard.target instanceof HTMLElement && keyboard.target.closest('[data-slot-time]') &&
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', ' '].includes(keyboard.key)) return;
      const forwardKeys = horizontal ? ['End', 'ArrowRight'] : ['PageDown', 'End', 'ArrowDown', ' '];
      const backwardKeys = horizontal ? ['Home', 'ArrowLeft'] : ['PageUp', 'Home', 'ArrowUp'];
      const keys = reverse ? backwardKeys : forwardKeys;
      const oppositeKeys = reverse ? forwardKeys : backwardKeys;
      if (oppositeKeys.includes(keyboard.key)) setArm(null);
      else if (keys.includes(keyboard.key)) {
        setArm('gesture');
        void continueAtEnd();
      }
    };
    const pointer = (event: Event) => {
      const gesture = event as PointerEvent;
      const viewport = container?.getBoundingClientRect();
      if (event.target === container && (horizontal ? gesture.clientY >= (viewport?.bottom ?? 0) - 20 : gesture.clientX >= (viewport?.right ?? 0) - 20)) setArm('scrollbar');
    };
    const touch = (event: Event) => {
      const position = (event as TouchEvent).touches[0];
      if (event.type === 'touchend' || !position) {
        touchActive = false;
        return;
      }
      const coordinate = horizontal ? position.clientX : position.clientY;
      if (event.type === 'touchstart') {
        touchStart = coordinate;
        touchActive = true;
        touchConsumed = false;
      } else {
        const matchingMotion = reverse ? coordinate > touchStart : coordinate < touchStart;
        const moved = coordinate !== touchStart;
        touchStart = coordinate;
        if (!touchConsumed && moved) {
          setArm(matchingMotion ? 'gesture' : null);
          if (arm) void continueAtEnd();
        }
      }
    };
    target.addEventListener('scroll', scroll, { passive: true });
    target.addEventListener('wheel', wheel, { passive: true });
    target.addEventListener('keydown', key);
    target.addEventListener('pointerdown', pointer);
    target.addEventListener('touchstart', touch, { passive: true });
    target.addEventListener('touchmove', touch, { passive: true });
    target.addEventListener('touchend', touch, { passive: true });
    return () => {
      target.removeEventListener('scroll', scroll);
      target.removeEventListener('wheel', wheel);
      target.removeEventListener('keydown', key);
      target.removeEventListener('pointerdown', pointer);
      target.removeEventListener('touchstart', touch);
      target.removeEventListener('touchmove', touch);
      target.removeEventListener('touchend', touch);
    };
  }, [available, horizontal, reverse]);

  if (!state || (!(state.hasMore ?? state.nextCursor) && !state.loading && !state.error && !state.refreshRequired)) return null;
  return <Box ref={sentinel} data-scroll-continuation={label} aria-busy={Boolean(state.loading)} sx={{ minHeight: '1px', minWidth: '1px', position: 'relative', flexShrink: 0 }}>
    {state.loading && !silentLoading && <Typography role="status" variant="body2" color="text.secondary">Loading {label}…</Typography>}
    {(state.error || state.refreshRequired) && <Button disabled={state.loading || disabled || coolingDown} onClick={() => void requestMore(more)}>
      {coolingDown ? 'Waiting before retry' : state.refreshRequired ? `Refresh ${label}` : `Retry ${label}`}
    </Button>}
    {available && <Button onClick={() => { if (!state.loading) void requestMore(more); }} aria-disabled={Boolean(state.loading)} sx={{
      position: 'absolute', minWidth: 0, width: '1px', height: '1px', padding: 0, overflow: 'hidden', clipPath: 'inset(50%)',
      '&:focus-visible': { position: 'static', width: 'auto', height: 'auto', padding: '6px 8px', clipPath: 'none' },
    }}>Continue loading {label}</Button>}
  </Box>;
}
