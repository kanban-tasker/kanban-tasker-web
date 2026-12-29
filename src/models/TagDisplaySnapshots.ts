import type { TagDisplayDto } from './tagDisplay';

/** API-owned response provenance, including retained rows that have never mounted. */
export class TagDisplaySnapshots {
  private sequence = 0;
  private readonly retiredAt = new Map<number, number>();
  private readonly receivedAt = new WeakMap<readonly TagDisplayDto[], number>();

  capture() { return this.sequence; }

  retire(workspaceId: number) {
    this.retiredAt.set(workspaceId, ++this.sequence);
  }

  isRetired(workspaceId: number, snapshot: readonly TagDisplayDto[]) {
    const retirement = this.retiredAt.get(workspaceId);
    return retirement !== undefined && (this.receivedAt.get(snapshot) ?? -1) < retirement;
  }

  remember(value: unknown, admittedAt: number) {
    const pending: unknown[] = [value];
    const visited = new Set<object>();

    while (pending.length) {
      const current = pending.pop();
      if (!current || typeof current !== 'object' || visited.has(current)) continue;
      visited.add(current);

      if (Array.isArray(current)) {
        for (const child of current) pending.push(child);
        continue;
      }

      for (const [field, child] of Object.entries(current)) {
        if (field === 'tagDisplay' && Array.isArray(child)) {
          this.receivedAt.set(child, admittedAt);
        } else if (child && typeof child === 'object') {
          pending.push(child);
        }
      }
    }
  }
}
