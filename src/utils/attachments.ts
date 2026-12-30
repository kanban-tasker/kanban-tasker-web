import { createClientId } from './clientIds';

export const managedFileLimitBytes = 150 * 1024 * 1024;

// The API always checks the authenticated user's limits before issuing a transfer.
// Independent installations may set a cap or leave the decision to the server.
export function attachmentFileLimit(independent: boolean, hint: unknown): number | null {
  if (!independent) return managedFileLimitBytes;
  return typeof hint === 'number' && Number.isSafeInteger(hint) && hint > 0 ? hint : null;
}

export function createClientUploadId() {
  return createClientId('upload');
}
