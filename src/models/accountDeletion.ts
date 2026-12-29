export type AccountDeletionState = 'pending' | 'reauthorization_required' | 'reconciliation_required' | 'completed';

export type AccountDeletionOperation = {
  operationId: string;
  state: AccountDeletionState;
  deleted: boolean;
  failureCode: string | null;
  retryAfterSeconds: number;
  statusReceipt: string | null;
  warnings?: string[];
  warningCodes?: string[];
};

export function validateDeletionOperation(value: AccountDeletionOperation): AccountDeletionOperation {
  const states: string[] = ['pending', 'reauthorization_required', 'reconciliation_required', 'completed'];
  if (!value || typeof value.operationId !== 'string' || !value.operationId.trim() || value.operationId.length > 256
    || !states.includes(value.state) || typeof value.deleted !== 'boolean'
    || value.deleted !== (value.state === 'completed') || !Number.isFinite(value.retryAfterSeconds)
    || value.retryAfterSeconds < 0 || value.retryAfterSeconds > 86400
    || value.statusReceipt !== null
    || [value.warnings, value.warningCodes].some(items => items !== undefined && (!Array.isArray(items) || items.some(item => typeof item !== 'string')))
    || (value.failureCode !== null && typeof value.failureCode !== 'string')) {
    throw new Error('The account deletion response was invalid. Check its status before trying again.');
  }
  return value;
}
