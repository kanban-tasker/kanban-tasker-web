type BillingBucket = 'catalog' | 'access';

type CooldownPersistence = {
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  key: string;
  locks?: Pick<LockManager, 'request'>;
};

const maximumRetryDelayMs = 60_000;

export class BillingReadCooldownError extends Error {
  readonly retryAfterMs: number;

  constructor(retryAfterMs: number) {
    super('Billing refresh is cooling down. Try again shortly.');
    this.retryAfterMs = retryAfterMs;
  }
}

export function parseRetryAfter(value: string | null, now = Date.now()): number {
  const delay = value && /^\d+$/.test(value)
    ? Number(value) * 1000
    : value ? Date.parse(value) - now : Number.NaN;
  return boundedRetryDelay(delay);
}

function boundedRetryDelay(delay: number): number {
  return Number.isFinite(delay)
    ? Math.min(maximumRetryDelayMs, Math.max(1000, delay))
    : maximumRetryDelayMs;
}

export class BillingReadCoordinator {
  private readonly flights = new Map<string, Promise<unknown>>();
  private readonly deadlines = new Map<BillingBucket, number>();
  private readonly now: () => number;
  private readonly persistence?: CooldownPersistence;

  constructor(now = () => Date.now(), persistence?: CooldownPersistence) {
    this.now = now;
    this.persistence = persistence;
  }

  static forAccount(apiBaseUrl: string, accountKey: string): BillingReadCoordinator {
    if (!accountKey || typeof window === 'undefined') return new BillingReadCoordinator();

    try {
      const locks = window.navigator?.locks;
      return new BillingReadCoordinator(undefined, {
        // Without Web Locks, retain reload pacing per tab rather than racing writes
        // to shared storage. The server remains the account-wide rate-limit authority.
        storage: locks ? window.localStorage : window.sessionStorage,
        locks,
        key: `kanban-tasker:billing-cooldown:v1:${encodeURIComponent(apiBaseUrl)}:${encodeURIComponent(accountKey)}`,
      });
    } catch {
      // Browsers may disable storage. Retain in-page throttling in that case.
      return new BillingReadCoordinator();
    }
  }

  async throttle(path: string, retryAfterMs: number): Promise<void> {
    const bucket = this.bucket(path);
    const deadline = Math.max(this.deadline(bucket), this.now() + boundedRetryDelay(retryAfterMs));
    this.deadlines.set(bucket, deadline);

    try {
      const persist = () => {
        const latestDeadline = Math.max(deadline, this.deadline(bucket));
        this.deadlines.set(bucket, latestDeadline);
        this.persistence?.storage.setItem(this.storageKey(bucket), String(latestDeadline));
      };
      if (this.persistence?.locks) {
        await this.persistence.locks.request(this.storageKey(bucket), { signal: AbortSignal.timeout(1000) }, persist);
      } else {
        persist();
      }
    } catch {
      // A quota or privacy setting must not discard the in-memory deadline.
    }
  }

  ensureReady(path: string): void {
    const remaining = this.deadline(this.bucket(path)) - this.now();
    if (remaining > 0) throw new BillingReadCooldownError(remaining);
  }

  async read<T>(path: string, load: () => Promise<T>): Promise<T> {
    this.ensureReady(path);
    const existing = this.flights.get(path);
    if (existing) return existing as Promise<T>;

    const flight = load();
    this.flights.set(path, flight);
    try {
      return await flight;
    } finally {
      if (this.flights.get(path) === flight) this.flights.delete(path);
    }
  }

  private bucket(path: string): BillingBucket {
    return path.includes('/plans') ? 'catalog' : 'access';
  }

  private storageKey(bucket: BillingBucket): string {
    return `${this.persistence?.key}:${bucket}`;
  }

  private deadline(bucket: BillingBucket): number {
    let persisted = 0;
    try {
      const value = Number(this.persistence?.storage.getItem(this.storageKey(bucket)));
      if (Number.isFinite(value) && value > this.now() && value <= this.now() + maximumRetryDelayMs) {
        persisted = value;
      }
      // Reads never delete shared state: another tab may have saved a newer deadline.
      // The next throttle replaces this bounded, per-account/bucket value.
    } catch {
      // Reads still honor any deadline known to this running instance.
    }

    const deadline = Math.max(this.deadlines.get(bucket) ?? 0, persisted);
    if (deadline <= this.now()) {
      this.deadlines.delete(bucket);
      return 0;
    }

    this.deadlines.set(bucket, deadline);
    return deadline;
  }
}
