import type {
  AttachmentStorageUsage,
  BillingAiCredits,
  BillingEntitlements,
  BillingPlan,
  BillingStatus,
  BillingUsageSummary,
} from '../../models/kanban';

export type BillingSnapshot = {
  billingEnabled?: boolean;
  entitlements: BillingEntitlements | null;
  plans: BillingPlan[];
  status: BillingStatus | null;
  usageSummary: BillingUsageSummary | null;
  aiCredits: BillingAiCredits | null;
  storageUsage: AttachmentStorageUsage | null;
};

export const billingCatalogIncompleteMessage = 'Your subscription is active, but access could not be refreshed. Try again shortly.';

export function planAttachmentStorageBytes(plan: BillingPlan): number {
  const featureValue = plan.features?.['attachments.storage_bytes'];
  if (typeof featureValue === 'number' && Number.isFinite(featureValue)) return featureValue;
  const entitlementValue = plan.entitlements?.['attachments.storage_bytes'];
  if (typeof entitlementValue === 'number' && Number.isFinite(entitlementValue)) return entitlementValue;
  if (plan.planCode === 'free') return 0;
  return plan.planCode === 'personal_monthly' ? 26_843_545_600 : 5_368_709_120;
}

export function buildCheckoutReturnUrls(provider: string, kind = 'subscription', returnPath = window.location.pathname) {
  const targetPath = normalizeReturnPath(returnPath);
  const success = new URL(window.location.origin + targetPath);
  success.searchParams.set('checkout', 'success');
  success.searchParams.set('provider', provider);
  success.searchParams.set('kind', kind);
  success.searchParams.set('session_id', '{CHECKOUT_SESSION_ID}');

  const cancel = new URL(window.location.origin + targetPath);
  cancel.searchParams.set('checkout', 'cancel');
  cancel.searchParams.set('provider', provider);
  cancel.searchParams.set('kind', kind);

  return {
    cancelUrl: cancel.toString(),
    successUrl: success.toString().replace('%7BCHECKOUT_SESSION_ID%7D', '{CHECKOUT_SESSION_ID}'),
  };
}

function normalizeReturnPath(returnPath: string) {
  const path = returnPath.split(/[?#]/)[0] ?? '/account';
  const allowed = ['/', '/boards', '/workspaces', '/lists', '/overview', '/calendar', '/scheduler', '/microsoft-todo', '/ai', '/account'];
  return allowed.includes(path) ? path : '/account';
}

export function isSubscriptionPlan(plan: BillingPlan) {
  return (plan.billingInterval === 'month' || plan.billingInterval === 'year' || plan.billingInterval === 'usage')
    && plan.planCode !== 'free';
}

export function isCreditTopUpPlan(plan: BillingPlan) {
  return creditAmount(plan) > 0;
}

export function sortedCreditTopUpPlans(plans: BillingPlan[]) {
  return plans.filter(isCreditTopUpPlan).sort((left, right) => creditAmount(left) - creditAmount(right));
}

export function creditAmount(plan: BillingPlan) {
  const features = plan.features ?? plan.entitlements ?? {};
  const value = features['usage.ai_credits.topup'];
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

// Older servers report the disabled status without the explicit capability.
export function isUnmeteredServer(snapshot: Pick<BillingSnapshot, 'billingEnabled' | 'status'>) {
  return snapshot.billingEnabled !== true && snapshot.status?.subscriptionStatus === 'disabled';
}

export function hasWorkspaceAccess(snapshot: BillingSnapshot) {
  if (isUnmeteredServer(snapshot)) {
    const allowed = snapshot.entitlements?.features.workspace_access;
    return snapshot.billingEnabled === false ? allowed === true : allowed !== false;
  }
  if (snapshot.billingEnabled === false || snapshot.status?.subscriptionStatus === 'disabled') return false;

  return snapshot.entitlements?.features.workspace_access === true;
}
