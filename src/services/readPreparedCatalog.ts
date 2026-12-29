/** Poll only an explicit read-only catalog preparation response, never a write or outage. */
export async function readPreparedCatalog<T>(read: () => Promise<T>, signal: AbortSignal,
  pause: (milliseconds: number, signal: AbortSignal) => Promise<void> = abortablePause): Promise<T> {
  let waited = 0;
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      const result = await read();
      signal.throwIfAborted();
      return result;
    } catch (error) {
      signal.throwIfAborted();
      const failure = error as { status?: number; code?: string; retryAfterMs?: number } | null;
      const delay = failure?.retryAfterMs;
      if (attempt >= 3 || failure?.status !== 503 || failure.code !== 'paging_catalog_preparing'
        || typeof delay !== 'number' || !Number.isFinite(delay) || delay < 1000 || waited + delay > 30_000) throw error;
      await pause(delay, signal);
      waited += delay;
    }
  }
}

function abortablePause(milliseconds: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const canceled = () => { clearTimeout(timer); reject(signal.reason ?? new DOMException('Aborted', 'AbortError')); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', canceled); resolve(); }, milliseconds);
    signal.addEventListener('abort', canceled, { once: true });
  });
}
