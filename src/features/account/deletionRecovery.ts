import type { AccountDeletionOperation } from '../../models/accountDeletion';

/** Only non-secret ownership/status hints are persisted. The read receipt is HttpOnly. */
export type DeletionRecoveryMarker = {
  accountKey: string; backend: string; operationId: string | null; startedAt: number; retryAt: number;
  completion?: { warnings: string[]; warningCodes: string[] };
};
const lifetime = 7 * 24 * 60 * 60 * 1000;
const prefix = 'kanban:deletion-recovery:v1:';

export function deletionMarkerKey(backend: string, accountKey: string): string {
  return `${prefix}${encodeURIComponent(backend)}:${encodeURIComponent(accountKey)}`;
}

export function readDeletionMarker(storage: Storage, backend: string, accountKey: string): DeletionRecoveryMarker | null {
  try {
    const value = JSON.parse(storage.getItem(deletionMarkerKey(backend, accountKey)) ?? 'null') as DeletionRecoveryMarker | null;
    return value && value.accountKey === accountKey && value.backend === backend
      && Number.isFinite(value.startedAt) && Number.isFinite(value.retryAt)
      && (value.operationId === null || (typeof value.operationId === 'string' && value.operationId.length > 0))
      && (!value.completion || (value.operationId && Array.isArray(value.completion.warnings)
        && value.completion.warnings.every(item => typeof item === 'string')
        && Array.isArray(value.completion.warningCodes) && value.completion.warningCodes.every(item => typeof item === 'string'))) ? value : null;
  } catch { return null; }
}

export function rememberDeletion(storage: Storage, backend: string, accountKey: string, now: number, operation?: AccountDeletionOperation): DeletionRecoveryMarker {
  const existing = readDeletionMarker(storage, backend, accountKey);
  if (existing?.operationId && operation && existing.operationId !== operation.operationId) throw new Error('Deletion operation ownership changed.');
  const marker = { accountKey, backend, operationId: operation?.operationId ?? existing?.operationId ?? null, startedAt: existing?.startedAt ?? now,
    retryAt: now + Math.max(operation?.retryAfterSeconds ?? 0, 0) * 1000,
    completion: operation?.deleted ? { warnings: operation.warnings ?? [], warningCodes: operation.warningCodes ?? [] } : existing?.completion };
  storage.setItem(deletionMarkerKey(backend, accountKey), JSON.stringify(marker));
  return marker;
}

export function pendingDeletionMarkers(storage: Storage, backend: string): DeletionRecoveryMarker[] {
  const results: DeletionRecoveryMarker[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key?.startsWith(prefix)) continue;
    try {
      const candidate = JSON.parse(storage.getItem(key) ?? 'null') as DeletionRecoveryMarker | null;
      if (candidate?.backend !== backend) continue;
      const marker = readDeletionMarker(storage, backend, candidate.accountKey);
      if (marker) results.push(marker);
    } catch { /* Malformed local hints never authorize an operation. */ }
  }
  return results;
}

export function deletionMarkerExpired(marker: DeletionRecoveryMarker, now: number): boolean {
  return now - marker.startedAt >= lifetime;
}

export function forgetCompletedDeletion(storage: Storage, backend: string, accountKey: string, operation: AccountDeletionOperation): void {
  if (operation.deleted && operation.state === 'completed'
    && readDeletionMarker(storage, backend, accountKey)?.operationId === operation.operationId) storage.removeItem(deletionMarkerKey(backend, accountKey));
}

export function savedDeletionCompletion(marker: DeletionRecoveryMarker): AccountDeletionOperation | null {
  if (!marker.completion || !marker.operationId) return null;
  return { operationId: marker.operationId, state: 'completed', deleted: true, failureCode: null,
    retryAfterSeconds: 0, statusReceipt: null, ...marker.completion };
}

/** Finite polling of existing work only; this helper never starts or resumes deletion. */
export async function observeDeletion(
  initial: AccountDeletionOperation,
  read: () => Promise<AccountDeletionOperation>,
  publish: (operation: AccountDeletionOperation) => void | Promise<void>,
  signal: AbortSignal,
  wait: (milliseconds: number, signal: AbortSignal) => Promise<void> = waitForDeletion,
): Promise<AccountDeletionOperation> {
  let current = initial;
  let waited = 0;
  for (let attempt = 0; attempt < 12 && current.state === 'pending'; attempt++) {
    const delay = Math.max(current.retryAfterSeconds, 1) * 1000;
    if (waited + delay > 60_000) break;
    waited += delay;
    signal.throwIfAborted();
    await wait(delay, signal);
    signal.throwIfAborted();
    current = await read();
    signal.throwIfAborted();
    await publish(current);
  }
  return current;
}

function waitForDeletion(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(new DOMException('Cancelled', 'AbortError')); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, milliseconds);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}
