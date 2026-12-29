import { browserIdentityKey } from '../../config/env';
import {
  KanbanApi,
  KanbanApiAuthError,
  KanbanApiError,
  isUnsafeMethod,
  type BrowserAuthSession,
  type KanbanAuthSession,
  type KanbanAuthUser,
} from '../../services/kanbanApi';
import {
  clearStoredKanbanSession,
  isAccessTokenFresh,
  isRefreshTokenFresh,
  legacyKanbanSessionStorageKey,
  readStoredKanbanSession,
  writeStoredKanbanSession,
} from '../../services/kanbanSessionStore';

type InteractiveSignInProvider = 'microsoft' | 'apple' | 'google';

export type BrowserSessionStatus = 'loading' | 'authenticated' | 'unauthenticated' | 'unavailable';
export type BrowserSessionLifecycleType =
  | 'changed'
  | 'signed-out'
  | 'account-deleted'
  | 'environment-access-denied';
export type BrowserSessionLifecycleNotice = {
  id: string;
  type: Exclude<BrowserSessionLifecycleType, 'changed'>;
};
export type BrowserSessionSnapshot = {
  lifecycle: BrowserSessionLifecycleNotice | null;
  session: BrowserAuthSession | null;
  status: BrowserSessionStatus;
};

type LifecycleEvent = {
  id: string;
  occurredAt: number;
  type: BrowserSessionLifecycleType;
  changeKind?: 'api-owner-replaced';
};

type CrossTabLockGuard = {
  isOwned: () => boolean;
  throwIfLost: () => void;
};

const lifecycleStorageKey = browserIdentityKey('kanban-tasker:browser-session-event:v1');
const leaseStorageKey = browserIdentityKey('kanban-tasker:browser-session-lock:v1');
const interactiveSignInStorageKey = browserIdentityKey('kanban-tasker:interactive-sign-in-pending:v1');
const lockName = browserIdentityKey('kanban-tasker-browser-session');
const channelName = browserIdentityKey('kanban-tasker-browser-session');
const leaseLifetimeMs = 10_000;
const leaseRenewalMs = 3_000;
const interactiveSignInLifetimeMs = 15 * 60_000;
const maximumRememberedLifecycleEvents = 100;

class CrossTabLeaseLostError extends Error {
  constructor() {
    super('Another tab took ownership of the session operation.');
    this.name = 'CrossTabLeaseLostError';
  }
}

export class BrowserSessionController {
  private snapshot: BrowserSessionSnapshot = { lifecycle: null, session: null, status: 'loading' };
  private readonly listeners = new Set<() => void>();
  private bootstrapPromise: Promise<BrowserAuthSession | null> | null = null;
  private bootstrapRequestedGeneration = 0;
  private bootstrapCompletedGeneration = 0;
  private lifecycleGeneration = 0;
  private apiOwnerEpoch = 0;
  private apiOwnerReplacement?: { eventId: string; bootstrapGeneration: number; lifecycleGeneration: number };
  private legacyRefreshPromise: Promise<KanbanAuthSession> | null = null;
  private legacySession: KanbanAuthSession | null = null;
  private readonly activeRequests = new Set<AbortController>();
  private readonly seenLifecycleEventIds = new Set<string>();
  private readonly channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(channelName);

  constructor() {
    this.channel?.addEventListener('message', this.handleLifecycleMessage);
    window.addEventListener('storage', this.handleStorageEvent);
  }

  getSnapshot = (): BrowserSessionSnapshot => this.snapshot;
  getApiOwnerEpoch = (): number => this.apiOwnerEpoch;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  beginInteractiveSignIn(provider: InteractiveSignInProvider): void {
    sessionStorage.setItem(interactiveSignInStorageKey, JSON.stringify({ provider, startedAt: Date.now() }));
  }

  hasPendingInteractiveSignIn(provider?: InteractiveSignInProvider): boolean {
    const pending = readInteractiveSignInMarker();
    if (!pending || pending.startedAt + interactiveSignInLifetimeMs <= Date.now()) {
      this.clearInteractiveSignIn();
      return false;
    }

    return !provider || pending.provider === provider;
  }

  clearInteractiveSignIn(): void {
    sessionStorage.removeItem(interactiveSignInStorageKey);
  }

  bootstrap(force = false): Promise<BrowserAuthSession | null> {
    if (!this.bootstrapPromise) {
      this.bootstrapRequestedGeneration += 1;
      const queue = this.runBootstrapQueue()
        .finally(() => { if (this.bootstrapPromise === queue) this.bootstrapPromise = null; });
      this.bootstrapPromise = queue;
    } else if (force) {
      this.bootstrapRequestedGeneration += 1;
    }

    const requestedGeneration = this.bootstrapRequestedGeneration;
    return this.bootstrapPromise.then(() => {
      if (this.bootstrapCompletedGeneration < requestedGeneration) {
        return this.bootstrap(true);
      }

      return this.snapshot.session;
    });
  }

  async exchangeMicrosoft(accessToken: string): Promise<BrowserAuthSession> {
    this.requireInteractiveSignIn();
    const generation = this.lifecycleGeneration;
    try {
      const session = await this.runTrackedRequest(generation, (signal) =>
        KanbanApi.exchangeMicrosoftBrowser(accessToken, signal));
      this.acceptCookieSession(session, true, generation);
      return session;
    } finally {
      this.clearInteractiveSignIn();
    }
  }

  async exchangeAppleCode(code: string): Promise<BrowserAuthSession> {
    this.requireInteractiveSignIn();
    const generation = this.lifecycleGeneration;
    try {
      const session = await this.runTrackedRequest(generation, (signal) =>
        KanbanApi.exchangeAppleCodeBrowser(code, signal));
      this.acceptCookieSession(session, true, generation);
      return session;
    } finally {
      this.clearInteractiveSignIn();
    }
  }

  async logout(): Promise<void> {
    this.clearInteractiveSignIn();
    try {
      if (this.legacySession) {
        await KanbanApi.logoutSession(this.legacySession.refreshToken);
      } else {
        const headers = await this.getRequestHeaders('POST');
        await KanbanApi.logoutBrowserSession(headers['X-Kanban-Csrf']);
      }
    } finally {
      this.applyExplicitLifecycle('signed-out', true);
    }
  }

  clearAfterAccountDeletion(): void {
    this.applyExplicitLifecycle('account-deleted', true);
  }

  updateUser(user: KanbanAuthUser): void {
    if (!this.snapshot.session) return;
    this.setSnapshot({ ...this.snapshot, session: { ...this.snapshot.session, user } });
  }

  async exchangeGoogle(challengeHandle: string, idToken: string): Promise<BrowserAuthSession> {
    this.requireInteractiveSignIn();
    const generation = this.lifecycleGeneration;
    try {
      const session = await this.runTrackedRequest(generation, (signal) =>
        KanbanApi.exchangeGoogleBrowser(challengeHandle, idToken, signal));
      this.acceptCookieSession(session, true, generation);
      return session;
    } finally {
      this.clearInteractiveSignIn();
    }
  }

  replaceAfterIdentityChange(session: BrowserAuthSession): void {
    this.acceptCookieSession(session, true, this.lifecycleGeneration);
  }

  async getRequestHeaders(method: string): Promise<Record<string, string>> {
    if (this.legacySession) {
      const legacy = await this.getFreshLegacySession();
      return { Authorization: `Bearer ${legacy.accessToken}` };
    }
    if (!isUnsafeMethod(method)) return {};
    let session = this.snapshot.session;
    if (!session || Date.parse(session.csrfExpiresAt) <= Date.now() + 30_000) {
      session = await this.bootstrap(true);
    }
    if (!session) throw createSessionExpiredError();
    return { 'X-Kanban-Csrf': session.csrfToken };
  }

  async recover(response: Response): Promise<boolean> {
    const code = await readResponseCode(response);
    if (response.status === 403 && code === 'environment_access_denied') {
      this.applyExplicitLifecycle('environment-access-denied', true);
      return false;
    }
    if (response.status !== 401 && !(response.status === 403 && ['csrf_required', 'csrf_invalid'].includes(code))) {
      return false;
    }

    if (this.legacySession && response.status === 401) {
      const attempted = this.legacySession.refreshToken;
      const stored = readStoredKanbanSession();
      if (stored && stored.refreshToken !== attempted) {
        this.acceptLegacySession(stored, this.lifecycleGeneration);
        return true;
      }
      try {
        await this.refreshLegacySession(attempted);
        return true;
      } catch (error) {
        if (!(error instanceof KanbanApiError && error.status === 401)) throw error;
      }
    }

    const session = await this.bootstrap(true);
    return session !== null;
  }

  private async runBootstrapQueue(): Promise<BrowserAuthSession | null> {
    const lifecycleGeneration = this.lifecycleGeneration;
    while (this.bootstrapCompletedGeneration < this.bootstrapRequestedGeneration) {
      if (lifecycleGeneration !== this.lifecycleGeneration) return this.snapshot.session;
      const passGeneration = this.bootstrapRequestedGeneration;
      await this.bootstrapCore(lifecycleGeneration, passGeneration);
      if (lifecycleGeneration !== this.lifecycleGeneration) return this.snapshot.session;
      this.bootstrapCompletedGeneration = passGeneration;
    }

    return this.snapshot.session;
  }

  private async bootstrapCore(generation: number, passGeneration: number): Promise<BrowserAuthSession | null> {
    if (generation !== this.lifecycleGeneration) return this.snapshot.session;
    this.setSnapshot({ ...this.snapshot, status: this.snapshot.session ? 'authenticated' : 'loading' });
    try {
      const session = await this.runTrackedRequest(generation, KanbanApi.bootstrapBrowserSession);
      if (session) {
        this.acceptCookieSession(session, false, generation, passGeneration);
        return session;
      }
      return await this.migrateOrFallback(generation, passGeneration);
    } catch (error) {
      if (generation !== this.lifecycleGeneration || isAbortError(error)) {
        return this.snapshot.session;
      }
      if (error instanceof KanbanApiError && error.status === 404) {
        return this.useLegacyApiFallback(generation);
      }
      if (isEnvironmentAccessDenied(error)) {
        this.applyExplicitLifecycle('environment-access-denied', true);
        throw error;
      }
      this.setSnapshot({ ...this.snapshot, status: 'unavailable' });
      throw error;
    }
  }

  private async migrateOrFallback(generation: number, passGeneration: number): Promise<BrowserAuthSession | null> {
    const legacy = readStoredKanbanSession();
    if (!legacy || !isRefreshTokenFresh(legacy)) {
      if (legacy) clearStoredKanbanSession();
      this.clearConfirmedInvalidSession(generation);
      return null;
    }

    try {
      return await this.withCrossTabLock(async (lock) => {
        const current = readStoredKanbanSession();
        if (!current || !isRefreshTokenFresh(current)) {
          const cookie = await this.runTrackedRequest(generation, KanbanApi.bootstrapBrowserSession);
          lock.throwIfLost();
          if (cookie) this.acceptCookieSession(cookie, false, generation, passGeneration);
          else this.clearConfirmedInvalidSession(generation);
          return cookie;
        }

        try {
          const migrated = await this.runTrackedRequest(generation, (signal) =>
            KanbanApi.migrateBrowserSession(current.refreshToken, signal));
          lock.throwIfLost();
          this.acceptCookieSession(migrated, true, generation);
          return migrated;
        } catch (error) {
          if (error instanceof CrossTabLeaseLostError) throw error;
          if (error instanceof KanbanApiError && error.status === 401) {
            const replacement = readStoredKanbanSession();
            if (replacement && replacement.refreshToken !== current.refreshToken) {
              const migrated = await this.runTrackedRequest(generation, (signal) =>
                KanbanApi.migrateBrowserSession(replacement.refreshToken, signal));
              lock.throwIfLost();
              this.acceptCookieSession(migrated, true, generation);
              return migrated;
            }
            lock.throwIfLost();
            clearStoredKanbanSession();
            this.clearConfirmedInvalidSession(generation);
            return null;
          }
          throw error;
        }
      });
    } catch (error) {
      if (!(error instanceof CrossTabLeaseLostError)) throw error;
      return this.reconcileAfterLeaseLoss(generation, passGeneration);
    }
  }

  private async reconcileAfterLeaseLoss(generation: number, passGeneration: number): Promise<BrowserAuthSession | null> {
    const cookie = await this.runTrackedRequest(generation, KanbanApi.bootstrapBrowserSession);
    if (cookie) {
      this.acceptCookieSession(cookie, false, generation, passGeneration);
      return cookie;
    }

    const replacement = readStoredKanbanSession();
    if (replacement && isRefreshTokenFresh(replacement)) {
      this.acceptLegacySession(replacement, generation);
      return this.snapshot.session;
    }

    this.clearConfirmedInvalidSession(generation);
    return null;
  }

  private async useLegacyApiFallback(generation: number): Promise<BrowserAuthSession | null> {
    const legacy = readStoredKanbanSession();
    if (!legacy || !isRefreshTokenFresh(legacy)) {
      this.clearConfirmedInvalidSession(generation);
      return null;
    }
    const fresh = isAccessTokenFresh(legacy) ? legacy : await this.refreshLegacySession(legacy.refreshToken);
    this.acceptLegacySession(fresh, generation);
    return this.snapshot.session;
  }

  private async getFreshLegacySession(): Promise<KanbanAuthSession> {
    if (!this.legacySession) throw createSessionExpiredError();
    if (isAccessTokenFresh(this.legacySession)) return this.legacySession;
    return this.refreshLegacySession(this.legacySession.refreshToken);
  }

  private refreshLegacySession(attemptedRefreshToken: string): Promise<KanbanAuthSession> {
    if (this.legacyRefreshPromise) return this.legacyRefreshPromise;
    const generation = this.lifecycleGeneration;
    this.legacyRefreshPromise = this.withCrossTabLock(async (lock) => {
      const latest = readStoredKanbanSession();
      if (latest && latest.refreshToken !== attemptedRefreshToken && isAccessTokenFresh(latest)) {
        this.acceptLegacySession(latest, generation);
        return latest;
      }
      const source = latest ?? this.legacySession;
      if (!source || !isRefreshTokenFresh(source)) throw createSessionExpiredError();
      const refreshed = await KanbanApi.refreshSession(source.refreshToken);
      lock.throwIfLost();
      this.ensureCurrentGeneration(generation);
      writeStoredKanbanSession(refreshed);
      this.acceptLegacySession(refreshed, generation);
      this.broadcastLifecycle('changed');
      return refreshed;
    }).catch((error) => {
      if (!(error instanceof CrossTabLeaseLostError)) throw error;
      const replacement = readStoredKanbanSession();
      if (replacement && isRefreshTokenFresh(replacement)) {
        this.acceptLegacySession(replacement, generation);
        return replacement;
      }
      throw error;
    }).finally(() => { this.legacyRefreshPromise = null; });
    return this.legacyRefreshPromise;
  }

  private acceptCookieSession(session: BrowserAuthSession, broadcast: boolean, generation: number, passGeneration?: number): void {
    this.ensureCurrentGeneration(generation);
    if (broadcast || this.acceptsApiOwnerReplacement(generation, passGeneration)) this.advanceApiOwnerEpoch();
    clearStoredKanbanSession();
    this.legacySession = null;
    this.setSnapshot({ lifecycle: null, session, status: 'authenticated' });
    if (broadcast) this.broadcastLifecycle('changed', undefined, 'api-owner-replaced');
  }

  private acceptsApiOwnerReplacement(generation: number, passGeneration?: number): boolean {
    const pending = this.apiOwnerReplacement;
    return pending !== undefined && pending.lifecycleGeneration === generation &&
      passGeneration !== undefined && passGeneration >= pending.bootstrapGeneration;
  }

  private advanceApiOwnerEpoch(): void {
    this.apiOwnerEpoch += 1;
    this.apiOwnerReplacement = undefined;
  }

  private acceptLegacySession(session: KanbanAuthSession, generation: number): void {
    this.ensureCurrentGeneration(generation);
    this.legacySession = session;
    this.setSnapshot({
      lifecycle: null,
      session: {
        absoluteExpiresAt: session.refreshTokenExpiresAt,
        csrfExpiresAt: session.accessTokenExpiresAt,
        csrfToken: '',
        expiresAt: session.refreshTokenExpiresAt,
        user: session.user,
      },
      status: 'authenticated',
    });
  }

  private clearConfirmedInvalidSession(generation: number): void {
    this.ensureCurrentGeneration(generation);
    if (this.snapshot.session) this.advanceApiOwnerEpoch();
    this.apiOwnerReplacement = undefined;
    clearStoredKanbanSession();
    this.legacySession = null;
    this.setSnapshot({ lifecycle: null, session: null, status: 'unauthenticated' });
  }

  private applyExplicitLifecycle(
    type: Exclude<BrowserSessionLifecycleType, 'changed'>,
    broadcast: boolean,
    eventId: string = crypto.randomUUID(),
  ): void {
    this.advanceApiOwnerEpoch();
    this.lifecycleGeneration += 1;
    this.bootstrapCompletedGeneration = this.bootstrapRequestedGeneration;
    this.bootstrapPromise = null;
    this.abortActiveRequests();
    this.clearInteractiveSignIn();
    clearStoredKanbanSession();
    this.legacySession = null;
    this.setSnapshot({ lifecycle: { id: eventId, type }, session: null, status: 'unauthenticated' });
    if (broadcast) this.broadcastLifecycle(type, eventId);
  }

  private setSnapshot(snapshot: BrowserSessionSnapshot): void {
    this.snapshot = snapshot;
    this.listeners.forEach((listener) => listener());
  }

  private broadcastLifecycle(type: BrowserSessionLifecycleType, id: string = crypto.randomUUID(),
    changeKind?: 'api-owner-replaced'): void {
    const event: LifecycleEvent = { id, occurredAt: Date.now(), type, ...(changeKind ? { changeKind } : {}) };
    this.rememberLifecycleEvent(id);
    this.channel?.postMessage(event);
    localStorage.setItem(lifecycleStorageKey, JSON.stringify(event));
    localStorage.removeItem(lifecycleStorageKey);
  }

  private handleLifecycleMessage = (message: MessageEvent): void => {
    this.handleLifecycleEvent(parseLifecycleEvent(message.data));
  };

  private handleLifecycleEvent(event: LifecycleEvent | null): void {
    if (!event || this.seenLifecycleEventIds.has(event.id)) return;
    this.rememberLifecycleEvent(event.id);
    if (event.type === 'changed') {
      if (event.changeKind === 'api-owner-replaced') {
        this.apiOwnerReplacement = { eventId: event.id, bootstrapGeneration: this.bootstrapRequestedGeneration + 1,
          lifecycleGeneration: this.lifecycleGeneration };
      }
      void this.bootstrap(true).catch(() => undefined);
      return;
    }

    this.applyExplicitLifecycle(event.type, false, event.id);
  }

  private handleStorageEvent = (event: StorageEvent): void => {
    if (event.key === lifecycleStorageKey && event.newValue) {
      this.handleLifecycleEvent(parseLifecycleEvent(event.newValue));
      return;
    }

    if (event.key === legacyKanbanSessionStorageKey) {
      void this.bootstrap(true).catch(() => undefined);
    }
  };

  private rememberLifecycleEvent(id: string): void {
    this.seenLifecycleEventIds.add(id);
    if (this.seenLifecycleEventIds.size <= maximumRememberedLifecycleEvents) return;
    const oldest = this.seenLifecycleEventIds.values().next().value as string | undefined;
    if (oldest) this.seenLifecycleEventIds.delete(oldest);
  }

  private requireInteractiveSignIn(): void {
    if (!this.hasPendingInteractiveSignIn()) {
      throw new KanbanApiAuthError(
        'Start sign in again to create a Kanban session.',
        'interactive_sign_in_required',
        true,
      );
    }
  }

  private ensureCurrentGeneration(generation: number): void {
    if (generation !== this.lifecycleGeneration) {
      throw new DOMException('The session operation was superseded.', 'AbortError');
    }
  }

  private async runTrackedRequest<T>(
    generation: number,
    request: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    this.ensureCurrentGeneration(generation);
    const controller = new AbortController();
    this.activeRequests.add(controller);
    try {
      const result = await request(controller.signal);
      this.ensureCurrentGeneration(generation);
      return result;
    } finally {
      this.activeRequests.delete(controller);
    }
  }

  private abortActiveRequests(): void {
    this.activeRequests.forEach((request) => request.abort());
    this.activeRequests.clear();
  }

  private async withCrossTabLock<T>(action: (guard: CrossTabLockGuard) => Promise<T>): Promise<T> {
    if (navigator.locks) {
      const guard: CrossTabLockGuard = { isOwned: () => true, throwIfLost: () => undefined };
      return navigator.locks.request(lockName, { mode: 'exclusive' }, () => action(guard));
    }

    const owner = crypto.randomUUID();
    while (true) {
      const now = Date.now();
      const existing = readLease();
      if (!existing || existing.expiresAt <= now) {
        localStorage.setItem(leaseStorageKey, JSON.stringify({ expiresAt: now + leaseLifetimeMs, owner }));
        const acquired = readLease();
        if (acquired?.owner === owner) break;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 75 + Math.random() * 75));
    }

    let lost = false;
    const isOwned = () => {
      const lease = readLease();
      return !lost && lease?.owner === owner && lease.expiresAt > Date.now();
    };
    const renew = () => {
      if (!isOwned()) {
        lost = true;
        return;
      }
      localStorage.setItem(leaseStorageKey, JSON.stringify({ expiresAt: Date.now() + leaseLifetimeMs, owner }));
      if (readLease()?.owner !== owner) lost = true;
    };
    const renewalTimer = window.setInterval(renew, leaseRenewalMs);
    const guard: CrossTabLockGuard = {
      isOwned,
      throwIfLost: () => {
        if (!isOwned()) throw new CrossTabLeaseLostError();
      },
    };

    try {
      return await action(guard);
    } finally {
      window.clearInterval(renewalTimer);
      if (isOwned()) localStorage.removeItem(leaseStorageKey);
    }
  }
}

function readLease(): { expiresAt: number; owner: string } | null {
  try {
    const raw = localStorage.getItem(leaseStorageKey);
    return raw ? JSON.parse(raw) as { expiresAt: number; owner: string } : null;
  } catch {
    return null;
  }
}

function readInteractiveSignInMarker(): { provider?: unknown; startedAt: number } | null {
  try {
    const raw = sessionStorage.getItem(interactiveSignInStorageKey);
    if (!raw) return null;
    const value = JSON.parse(raw) as { provider?: unknown; startedAt?: unknown };
    return typeof value.startedAt === 'number' && Number.isFinite(value.startedAt)
      ? { provider: value.provider, startedAt: value.startedAt }
      : null;
  } catch {
    return null;
  }
}

function parseLifecycleEvent(value: unknown): LifecycleEvent | null {
  try {
    const candidate = typeof value === 'string' ? JSON.parse(value) as unknown : value;
    if (!candidate || typeof candidate !== 'object') return null;
    const event = candidate as Partial<LifecycleEvent>;
    if (typeof event.id !== 'string' || !event.id ||
        typeof event.occurredAt !== 'number' || !Number.isFinite(event.occurredAt) ||
        !['changed', 'signed-out', 'account-deleted', 'environment-access-denied'].includes(event.type ?? '') ||
        !validChangeKind(event)) {
      return null;
    }
    return event as LifecycleEvent;
  } catch {
    return null;
  }
}

function validChangeKind(event: Partial<LifecycleEvent>): boolean {
  return event.changeKind === undefined || (event.type === 'changed' && event.changeKind === 'api-owner-replaced');
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

function isEnvironmentAccessDenied(error: unknown): error is KanbanApiError {
  return error instanceof KanbanApiError &&
    error.status === 403 &&
    error.code === 'environment_access_denied';
}

function createSessionExpiredError(): KanbanApiAuthError {
  return new KanbanApiAuthError(
    'Your Kanban session expired. Sign in again.',
    'session_expired',
    true,
  );
}

async function readResponseCode(response: Response): Promise<string> {
  try {
    const value = await response.json() as { code?: string; extensions?: { code?: string } };
    return value.code ?? value.extensions?.code ?? '';
  } catch {
    return '';
  }
}

export const browserSessionController = new BrowserSessionController();
