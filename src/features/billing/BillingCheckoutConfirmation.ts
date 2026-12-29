import type { BillingCheckoutFinalizeResponse } from '../../models/kanban';

export class BillingCheckoutConfirmation {
  private readonly attempts = new Map<string, Promise<BillingCheckoutFinalizeResponse>>();

  confirm(provider: string, sessionId: string, send: () => Promise<BillingCheckoutFinalizeResponse>) {
    const key = JSON.stringify([provider, sessionId]);
    const existing = this.attempts.get(key);
    if (existing) return existing;
    const attempt = send();
    this.attempts.set(key, attempt);
    return attempt;
  }
}

export function checkoutFulfillmentConfirmed(result: BillingCheckoutFinalizeResponse, kind: string): boolean {
  if (!result.fulfilled) return false;
  if (kind !== 'topup' && result.checkoutMode !== 'payment') return true;
  const grant = result.creditGrant;
  return grant?.grantType === 'purchased_topup' && Number.isFinite(grant.creditsGranted) && (grant.creditsGranted ?? 0) > 0;
}
