import { describe, expect, it } from 'vitest';
import { hasWorkspaceAccess, isUnmeteredServer, type BillingSnapshot } from '../../../src/features/billing/billingUi';

function overview(subscriptionStatus: string, allowed: boolean, billingEnabled?: boolean): BillingSnapshot {
  const common = { productCode: 'example', accountId: 'owner', subscriptionStatus };
  return {
    billingEnabled, plans: [], status: { ...common, cancelAtPeriodEnd: false },
    entitlements: { ...common, features: { workspace_access: allowed } },
    usageSummary: null, aiCredits: null, storageUsage: null,
  };
}

describe('server-selected commerce', () => {
  it('recognizes current and legacy self-hosting while respecting an explicit denial', () => {
    for (const value of [undefined, false]) {
      expect(isUnmeteredServer(overview('disabled', true, value))).toBe(true);
      expect(hasWorkspaceAccess(overview('disabled', false, value))).toBe(false);
      expect(hasWorkspaceAccess(overview('disabled', true, value))).toBe(true);
    }
  });

  it('keeps Free and paid accounts metered and denies inconsistent responses', () => {
    for (const status of ['free', 'active', 'past_due']) {
      expect(isUnmeteredServer(overview(status, true, true))).toBe(false);
      expect(hasWorkspaceAccess(overview(status, true, true))).toBe(true);
      expect(hasWorkspaceAccess(overview(status, false, true))).toBe(false);
      expect(hasWorkspaceAccess(overview(status, true, false))).toBe(false);
    }
    expect(hasWorkspaceAccess(overview('disabled', true, true))).toBe(false);
    expect(hasWorkspaceAccess({ ...overview('disabled', true, false), entitlements: null })).toBe(false);
    expect(hasWorkspaceAccess({ ...overview('active', true), entitlements: null, status: null })).toBe(false);
  });
});
