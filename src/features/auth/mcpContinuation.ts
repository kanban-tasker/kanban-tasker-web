const storageKey = 'kanban-tasker:mcp-continuation:v1';
const expiredIntentKey = 'kanban-tasker:mcp-continuation-expired:v1';
const lifetimeMs = 10 * 60_000;
const handlePattern = /^[A-Za-z0-9_-]{43}$/;
const providerReturns = ['/', '/account', '/auth/callback'];

export type McpContinuation = {
  handle: string;
  expiresAt: number;
};

export type McpContinuationState = {
  active: boolean;
  request: McpContinuation | null;
};

export function clearMcpContinuation(storage: Storage): void {
  storage.removeItem(storageKey);
  storage.removeItem(expiredIntentKey);
}

/** Retain the flow after provider return without retaining expired authorization material. */
export function expireMcpContinuation(storage: Storage): void {
  storage.removeItem(storageKey);
  storage.setItem(expiredIntentKey, 'true');
}

function isStoredRequest(value: unknown, now: number): value is McpContinuation {
  return typeof value === 'object' && value !== null
    && 'handle' in value && typeof value.handle === 'string' && handlePattern.test(value.handle)
    && 'expiresAt' in value && typeof value.expiresAt === 'number' && Number.isFinite(value.expiresAt)
    && value.expiresAt > 0 && value.expiresAt <= now + lifetimeMs;
}

/** Inspect only the continuation captured for this tab. Never create or extend one for attribution. */
export function hasActiveMcpContinuation(): boolean {
  try {
    const path = window.location.pathname;
    if (path !== '/mcp/connect' && !providerReturns.includes(path)) return false;
    const now = Date.now();
    const stored: unknown = JSON.parse(window.sessionStorage.getItem(storageKey) ?? 'null');
    return isStoredRequest(stored, now) && stored.expiresAt > now;
  } catch {
    return false;
  }
}

function readPending(storage: Storage, now: number): McpContinuation | null {
  try {
    const value = JSON.parse(storage.getItem(storageKey) ?? 'null');
    if (value === null) return null;
    if (isStoredRequest(value, now)) {
      if (value.expiresAt <= now) {
        expireMcpContinuation(storage);
        return null;
      }
      return { handle: value.handle, expiresAt: value.expiresAt };
    }
  } catch {
    // A malformed local continuation cannot establish identity or consent.
  }

  clearMcpContinuation(storage);
  return null;
}

/** Only the explicit entry route can create a continuation. Provider callbacks
 * may resume the same tab's bounded handle; they never supply a callback URL. */
export function captureMcpContinuation(
  location: Pick<Location, 'pathname' | 'search' | 'hash'>,
  storage: Storage,
  now = Date.now(),
): McpContinuationState {
  const explicit = location.pathname === '/mcp/connect';
  const providerReturn = providerReturns.includes(location.pathname);

  try {
    const pending = readPending(storage, now);
    if (!explicit) {
      if (!providerReturn) clearMcpContinuation(storage);
      return { active: providerReturn && (pending !== null || storage.getItem(expiredIntentKey) === 'true'), request: providerReturn ? pending : null };
    }

    const query = new URLSearchParams(location.search);
    if (!location.search && !location.hash) {
      return { active: true, request: pending };
    }

    const handle = query.get('kanban_request');
    if (location.hash || query.size !== 1 || !handle || !handlePattern.test(handle)) {
      clearMcpContinuation(storage);
      return { active: true, request: null };
    }

    const request = pending?.handle === handle ? pending : { handle, expiresAt: now + lifetimeMs };
    storage.setItem(storageKey, JSON.stringify(request));
    storage.removeItem(expiredIntentKey);
    return { active: true, request };
  } catch {
    // Redirect-based sign-in requires tab-local storage. Fail this new flow
    // closed without changing ordinary sign-in when storage is unavailable.
    return { active: explicit, request: null };
  }
}

export function mcpConsentUrl(apiBase: string, request: McpContinuation, now = Date.now()): string | null {
  if (!handlePattern.test(request.handle) || request.expiresAt <= now || request.expiresAt > now + lifetimeMs) {
    return null;
  }

  try {
    const base = new URL(apiBase);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
    if ((base.protocol !== 'https:' && !(base.protocol === 'http:' && loopback))
      || base.username || base.password || base.search || base.hash || base.pathname !== '/') {
      return null;
    }

    const target = new URL('/connect/authorize', base);
    target.searchParams.set('kanban_request', request.handle);
    return target.href;
  } catch {
    return null;
  }
}
