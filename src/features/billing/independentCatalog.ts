import type { BillingEntitlements, BillingPlan, BillingStatus } from '../../models/kanban';
import { type BillingSnapshot, isCreditTopUpPlan, isSubscriptionPlan } from './billingUi';

export function serverTiers(plans: BillingPlan[]) {
  // Preserve the operator's order. A one-off item is never a subscription, even when its code resembles a tier.
  return plans.filter(plan => Boolean(plan.planCode.trim()) && !isCreditTopUpPlan(plan) &&
    ((plan.planCode === 'free' && plan.billingInterval === 'none') || plan.billingInterval === 'free' || isSubscriptionPlan(plan)));
}

export function mayStartServerSubscription(
  status: BillingStatus | null,
  entitlements: BillingEntitlements | null,
) {
  if (!status?.productCode || !status.accountId || !entitlements) return false;
  if ((status.planCode && status.planCode !== 'free') || (entitlements.planCode && entitlements.planCode !== 'free')) {
    return false;
  }
  // Some servers retain an explicit active free row. A paid or ambiguous active row must never re-enter checkout.
  const activeFree = status.subscriptionStatus === 'active' && status.accessSource === 'free' &&
    status.planCode === 'free' && entitlements.planCode === 'free';
  return status.managementMode === 'checkout' &&
    status.productCode === entitlements.productCode && status.accountId === entitlements.accountId &&
    !status.provider && (!status.accessSource || status.accessSource === 'free') &&
    !status.cancelAtPeriodEnd &&
    (activeFree || ['none', 'free', 'canceled', 'expired', 'required'].includes(status.subscriptionStatus));
}

export function eligibleServerSubscriptions(
  plans: BillingPlan[],
  status: BillingStatus | null,
  entitlements: BillingEntitlements | null,
) {
  if (!mayStartServerSubscription(status, entitlements)) return [];
  return serverTiers(plans).filter(plan => isSubscriptionPlan(plan) && plan.checkoutAvailable === true &&
    plan.planCode !== entitlements?.planCode && plan.planCode !== status?.planCode);
}

// A locked workspace must not recommend an unrelated subscription. If there is
// a choice, let the user compare the whole catalog in Account.
export function serverWorkspaceOffer(snapshot: BillingSnapshot) {
  if (snapshot.billingEnabled === false) return undefined;
  const eligible = eligibleServerSubscriptions(snapshot.plans, snapshot.status, snapshot.entitlements);
  const plan = eligible.length === 1 ? eligible[0] : undefined;
  return (plan?.features ?? plan?.entitlements)?.workspace_access === true ? plan : undefined;
}

export function isServerCreditPack(plan: BillingPlan) {
  return (plan.billingInterval === 'one_time' || plan.billingInterval === 'once') && isCreditTopUpPlan(plan);
}
