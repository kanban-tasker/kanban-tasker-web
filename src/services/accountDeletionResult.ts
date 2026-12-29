import type { AccountDeletionResult } from './kanbanApi';

/** Only confirmed completion may trigger session/cache removal in existing callers. */
export function requireCompletedAccountDeletion(result: AccountDeletionResult | null | undefined): AccountDeletionResult {
  if (result?.deleted !== true) {
    const message = typeof result?.message === 'string' ? result.message.trim() : '';
    throw new Error(message || 'Account deletion has not completed. Your session has been kept.');
  }

  return result;
}
