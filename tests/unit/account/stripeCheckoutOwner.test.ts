import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  accountCheckoutPending, capturePendingStripeCheckout, clearPendingStripeCheckout, readPendingStripeCheckout,
} from '../../../src/features/billing/billingCheckoutReturn';

const first = '["https://one.example.test","kanban:5"]';
const next = '["https://one.example.test","kanban:6"]';
const otherApi = '["https://two.example.test","kanban:5"]';
const url = '?checkout=success&kind=topup&provider=stripe&session_id=example';

describe('pending Stripe returns', () => {
  beforeEach(() => {
    const values = new Map<string, string>();
    vi.stubGlobal('window', { sessionStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    } });
  });
  afterEach(() => {
    clearPendingStripeCheckout();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('binds pre-login and older returns to the first account and API without renewing their lifetime', () => {
    vi.useFakeTimers();
    const original = capturePendingStripeCheckout(url);
    vi.advanceTimersByTime(60_000);
    expect(readPendingStripeCheckout(first)).toEqual({ ...original, owner: first });
    expect(accountCheckoutPending('', next)).toBe(false);
    expect(accountCheckoutPending('', otherApi)).toBe(false);
    expect(accountCheckoutPending('', first)).toBe(true);
    vi.advanceTimersByTime(59 * 60_000 + 1);
    expect(readPendingStripeCheckout(first)).toBeNull();
  });

  it('does not let a late completion remove a newer return', () => {
    const older = capturePendingStripeCheckout(url, first)!;
    const newer = capturePendingStripeCheckout(url + '2', next);
    clearPendingStripeCheckout(older);
    expect(readPendingStripeCheckout(next)).toEqual(newer);
  });

  it('keeps in-memory recovery scoped when the browser cannot store the return', () => {
    vi.spyOn(window.sessionStorage, 'setItem').mockImplementation(() => { throw new Error('Storage full'); });
    const stored = capturePendingStripeCheckout(url, first)!;
    expect(readPendingStripeCheckout(next)).toBeNull();
    expect(readPendingStripeCheckout(first)).toEqual(stored);
    clearPendingStripeCheckout(stored);
    expect(accountCheckoutPending('', first)).toBe(false);
  });
});
