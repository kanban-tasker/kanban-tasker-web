export type PagingCapabilities = {
  version: number;
  defaultPageSize: number;
  maxPageSize: number;
  collections: string[];
};

export class PagingCapabilityObservation {
  private observation?: { value: PagingCapabilities; observedAt: number };
  private pending?: Promise<PagingCapabilities | null>;
  private readonly load: () => Promise<PagingCapabilities>;
  private readonly ensureCurrent: () => void;
  private readonly now: () => number;

  constructor(load: () => Promise<PagingCapabilities>, ensureCurrent: () => void,
    now: () => number = () => performance.now()) {
    this.load = load;
    this.ensureCurrent = ensureCurrent;
    this.now = now;
  }

  async read(): Promise<PagingCapabilities | null> {
    this.ensureCurrent();
    const age = this.observation ? this.now() - this.observation.observedAt : -1;
    if (this.observation && age >= 0 && age < 60_000) return copyCapabilities(this.observation.value);
    if (!this.pending) {
      this.observation = undefined;
      const pending: Promise<PagingCapabilities | null> = discoverPaging(this.load).then(value => {
        this.ensureCurrent();
        if (value) this.observation = { value: copyCapabilities(value), observedAt: this.now() };
        return value;
      }).finally(() => { if (this.pending === pending) this.pending = undefined; });
      this.pending = pending;
    }
    const value = await this.pending;
    this.ensureCurrent();
    return value ? copyCapabilities(value) : null;
  }
}

function copyCapabilities(value: PagingCapabilities): PagingCapabilities {
  return { ...value, collections: [...value.collections] };
}

/** Missing capability endpoint is the only legacy fallback, never an auth or dependency failure. */
export async function discoverPaging(load: () => Promise<PagingCapabilities>): Promise<PagingCapabilities | null> {
  try {
    const capabilities = await load();
    if (capabilities.version !== 1 || capabilities.defaultPageSize !== 50 || capabilities.maxPageSize !== 100
      || !Array.isArray(capabilities.collections) || capabilities.collections.some(value => typeof value !== 'string' || !value.trim())) {
      throw new Error('This server uses an unsupported paging contract. Please update the app.');
    }
    return capabilities;
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 404 || status === 405) return null;
    throw error;
  }
}
