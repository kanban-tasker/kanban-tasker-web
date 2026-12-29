type HorizontalWheelIntent = { viewport: EventTarget; delta: number };

const convertedIntents = new WeakMap<WheelEvent, HorizontalWheelIntent>();

/** Record the original gesture without synthesizing another wheel or treating layout as input. */
export function recordHorizontalWheelIntent(event: WheelEvent, viewport: EventTarget, delta: number): void {
  convertedIntents.set(event, { viewport, delta });
}

export function horizontalWheelDelta(event: WheelEvent, viewport: EventTarget): number {
  const intent = convertedIntents.get(event);
  if (intent?.viewport === viewport) return intent.delta;

  return event.deltaX || (event.shiftKey ? event.deltaY : 0);
}
