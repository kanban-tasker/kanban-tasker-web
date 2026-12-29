import { describe, expect, it } from 'vitest';
import type { BillingEntitlements, BillingPlan, BillingStatus } from '../../../src/models/kanban';
import { hasWorkspaceAccess } from '../../../src/features/billing/billingUi';
import { eligibleServerSubscriptions, isServerCreditPack, serverTiers, serverWorkspaceOffer } from '../../../src/features/billing/independentCatalog';

const status: BillingStatus = {
  productCode: 'example', accountId: 'example', planCode: 'free', subscriptionStatus: 'none',
  cancelAtPeriodEnd: false, managementMode: 'checkout', accessSource: 'free',
};
const entitlements: BillingEntitlements = {
  productCode: 'example', accountId: 'example', planCode: 'free', subscriptionStatus: 'none',
  features: { workspace_access: false },
};
const studio: BillingPlan = {
  planCode: 'studio', displayName: 'Studio', billingInterval: 'year', checkoutAvailable: true,
  features: { workspace_access: true },
};
const credits: BillingPlan = {
  planCode: 'credits', displayName: 'Credits', billingInterval: 'one_time',
  entitlements: { 'usage.ai_credits.topup': 10 },
};

describe('operator catalog', () => {
  it('keeps each subscription and excludes top-ups, one-time items and unknown types', () => {
    const starter = { ...studio, planCode: 'free', billingInterval: 'free' };
    const month = { ...studio, planCode: 'club', billingInterval: 'month', checkoutAvailable: false };
    const other = { ...studio, planCode: 'meter', billingInterval: 'usage', checkoutAvailable: undefined };
    const plans = [starter, month, credits, { ...credits, billingInterval: 'month' }, studio, other,
      { ...studio, planCode: 'personal_monthly', billingInterval: 'one_time' },
      { ...studio, planCode: 'future', billingInterval: 'unknown' }];
    expect(serverTiers(plans)).toEqual([starter, month, studio, other]);
    expect(serverTiers([{ ...starter, billingInterval: 'none' }])).toHaveLength(1);
    expect(eligibleServerSubscriptions(plans, status, entitlements)).toEqual([studio]);
    expect(plans.filter(isServerCreditPack)).toEqual([credits]);
    expect(hasWorkspaceAccess({ status, plans, entitlements, usageSummary: null, aiCredits: null, storageUsage: null })).toBe(false);
  });

  it('limits workspace offers to a single verified plan that includes workspace access', () => {
    const snapshot = { status, plans: [studio], entitlements, usageSummary: null, aiCredits: null, storageUsage: null };
    expect(serverWorkspaceOffer(snapshot)).toEqual(studio);
    expect(serverWorkspaceOffer({ ...snapshot, billingEnabled: false })).toBeUndefined();
    expect(serverWorkspaceOffer({ ...snapshot, plans: [{ ...studio, features: {} }] })).toBeUndefined();
    expect(serverWorkspaceOffer({ ...snapshot, plans: [studio, { ...studio, planCode: 'editor' }] })).toBeUndefined();
  });

  it('cannot start duplicate or unverified checkout', () => {
    expect(eligibleServerSubscriptions([studio], null, entitlements)).toEqual([]);
    expect(eligibleServerSubscriptions([studio], status, null)).toEqual([]);
    for (const subscriptionStatus of ['none', 'canceled']) {
      expect(eligibleServerSubscriptions([studio], { ...status, subscriptionStatus, planCode: undefined }, entitlements)).toEqual([studio]);
    }
    const canceled = { ...status, subscriptionStatus: 'canceled' };
    expect(eligibleServerSubscriptions([studio], canceled, { ...entitlements, planCode: 'club' })).toEqual([]);
    expect(eligibleServerSubscriptions([studio], { ...canceled, planCode: 'club' }, entitlements)).toEqual([]);
    const activeFree = { ...status, subscriptionStatus: 'active' };
    expect(eligibleServerSubscriptions([studio], activeFree, entitlements)).toEqual([studio]);
    expect(eligibleServerSubscriptions([studio], activeFree, { ...entitlements, planCode: 'other' })).toEqual([]);
    expect(eligibleServerSubscriptions([studio], status, { ...entitlements, planCode: 'studio' })).toEqual([]);
    for (const overrides of [
      { planCode: 'studio' }, { managementMode: 'app_store' }, { managementMode: 'play_store' },
      { managementMode: 'portal' }, { managementMode: 'disabled' }, { managementMode: undefined },
      { accessSource: 'complimentary' }, { accessSource: 'provider_subscription' }, { cancelAtPeriodEnd: true },
      { accountId: 'other' }, { productCode: 'other' }, { accessSource: 'custom' },
      { provider: 'stripe' }, { subscriptionStatus: 'past_due' }, { subscriptionStatus: 'unknown' },
      { subscriptionStatus: 'active', planCode: 'other' }, { subscriptionStatus: 'trialing' },
      { subscriptionStatus: 'active', accessSource: 'complimentary' },
    ]) {
      expect(eligibleServerSubscriptions([studio], { ...status, ...overrides }, entitlements)).toEqual([]);
    }
  });
});
