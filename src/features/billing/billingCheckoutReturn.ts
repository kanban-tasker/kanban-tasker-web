const HANDLED_STRIPE_CHECKOUT_SESSION_PREFIX = 'kanban.handledStripeCheckoutSession.';
const PENDING_STRIPE_CHECKOUT_KEY = 'kanban.pendingStripeCheckout';
const PENDING_STRIPE_CHECKOUT_TTL_MS = 60 * 60 * 1000;

export type PendingStripeCheckout = {
  owner?: string;
  checkoutKind: string;
  provider: string;
  providerSessionId: string;
  recordedAt: number;
  requestKey: string;
};

export type StripeCheckoutReturn = {
  checkoutKind: string;
  provider: string;
  providerSessionId: string;
  requestKey: string;
};

export function checkoutReturnFromSearch(search: string): StripeCheckoutReturn | null {
  const params = new URLSearchParams(search);
  if (params.get('checkout') !== 'success') {
    return null;
  }

  const providerSessionId = params.get('session_id');
  if (!providerSessionId) {
    return null;
  }

  const provider = params.get('provider') || 'stripe';
  const checkoutKind = params.get('kind') || 'subscription';
  return {
    checkoutKind,
    provider,
    providerSessionId,
    requestKey: `${provider}:${providerSessionId}`,
  };
}

export function capturePendingStripeCheckout(search: string, owner?: string): PendingStripeCheckout | null {
  const checkoutReturn = checkoutReturnFromSearch(search);
  if (!checkoutReturn) {
    return null;
  }

  const pendingCheckout = {
    ...checkoutReturn,
    owner,
    recordedAt: Date.now(),
  };
  writePendingStripeCheckout(pendingCheckout);
  return pendingCheckout;
}

// Account finalizes a returned checkout and then forces a fresh overview.
// A concurrent background read cannot prove post-checkout access.
export function accountCheckoutPending(search: string, owner?: string): boolean {
  const params = new URLSearchParams(search);
  if (params.get('checkout') === 'cancel' || params.get('billing_portal') === 'return') return false;
  const checkout = checkoutReturnFromSearch(search) ?? readPendingStripeCheckout(owner);
  return checkout?.provider === 'stripe' && !hasHandledStripeCheckoutSession(checkout.requestKey);
}

// If storage is full, retain the return in this document so replacing
// the URL cannot strand a pending overview.
let unsavedCheckout: PendingStripeCheckout | null = null;

// A redirect can arrive before sign-in. Bind the first verified owner without
// resetting the one-hour lifetime. Never present a different owner's return.
function ownedCheckout(value: PendingStripeCheckout, owner?: string) {
  if (value.owner) return value.owner === owner ? value : null;
  if (!owner) return value;
  const bound = { ...value, owner };
  writePendingStripeCheckout(bound);
  return bound;
}

export function readPendingStripeCheckout(owner?: string): PendingStripeCheckout | null {
  if (unsavedCheckout) {
    if (Date.now() - unsavedCheckout.recordedAt <= PENDING_STRIPE_CHECKOUT_TTL_MS) return ownedCheckout(unsavedCheckout, owner);
    unsavedCheckout = null;
  }
  try {
    const raw = window.sessionStorage.getItem(PENDING_STRIPE_CHECKOUT_KEY);
    if (!raw) {
      return null;
    }

    const value = JSON.parse(raw) as Partial<PendingStripeCheckout>;
    if (!value.provider || !value.providerSessionId || !value.requestKey || !value.recordedAt) {
      window.sessionStorage.removeItem(PENDING_STRIPE_CHECKOUT_KEY);
      return null;
    }

    if (Date.now() - value.recordedAt > PENDING_STRIPE_CHECKOUT_TTL_MS) {
      window.sessionStorage.removeItem(PENDING_STRIPE_CHECKOUT_KEY);
      return null;
    }

    return ownedCheckout({
      owner: value.owner,
      checkoutKind: value.checkoutKind || 'subscription',
      provider: value.provider,
      providerSessionId: value.providerSessionId,
      recordedAt: value.recordedAt,
      requestKey: value.requestKey,
    }, owner);
  } catch {
    clearPendingStripeCheckout();
    return null;
  }
}

export function writePendingStripeCheckout(checkout: PendingStripeCheckout) {
  try {
    window.sessionStorage.setItem(PENDING_STRIPE_CHECKOUT_KEY, JSON.stringify(checkout));
    unsavedCheckout = null;
  } catch {
    unsavedCheckout = checkout;
  }
}

export function clearPendingStripeCheckout(expected?: PendingStripeCheckout) {
  if (expected && readPendingStripeCheckout(expected.owner)?.requestKey !== expected.requestKey) return;
  unsavedCheckout = null;
  try {
    window.sessionStorage.removeItem(PENDING_STRIPE_CHECKOUT_KEY);
  } catch {
    // Ignore storage failures.
  }
}

export function hasHandledStripeCheckoutSession(requestKey: string) {
  try {
    return window.sessionStorage.getItem(`${HANDLED_STRIPE_CHECKOUT_SESSION_PREFIX}${requestKey}`) === '1';
  } catch {
    return false;
  }
}

export function markStripeCheckoutSessionHandled(requestKey: string) {
  try {
    window.sessionStorage.setItem(`${HANDLED_STRIPE_CHECKOUT_SESSION_PREFIX}${requestKey}`, '1');
  } catch {
    // Checkout finalization should not fail just because browser storage is unavailable.
  }
}
