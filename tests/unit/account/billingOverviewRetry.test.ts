import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { KanbanApi } from '../../../src/services/kanbanApi';
import { deferred } from '../../support/transport';

const code = 'billing_access_refresh_required';
const now = Date.UTC(2026, 10, 12, 12);
const response = (status = 503, delay?: string, problem: object = { code }) =>
  Response.json(problem, { status, headers: delay === undefined ? {} : { 'Retry-After': delay } });

function setup() {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal('fetch', fetch);
  let current = true;
  const getHeaders = vi.fn(async (): Promise<Record<string, string>> => ({}));
  const api = new KanbanApi({ getHeaders }, '', () => current);
  return { api, fetch, getHeaders, replaceAccount: () => { current = false; } };
}

beforeEach(() => { vi.useFakeTimers({ now }); });
afterEach(() => { vi.useRealTimers(); });

it.each([
  [false, undefined, 1000],
  [true, '2', 2000],
  [true, new Date(now + 5000).toUTCString(), 5000],
] as const)('coalesces the entire refresh=%s overview retry with Retry-After %s', async (refresh, header, delay) => {
  const { api, fetch } = setup();
  const latest = { billingEnabled: false, status: { subscriptionStatus: 'disabled' } };
  fetch.mockResolvedValueOnce(response(503, header)).mockResolvedValueOnce(Response.json(latest));
  const first = api.getBillingOverview(refresh);
  await vi.advanceTimersByTimeAsync(delay - 1);
  const second = api.getBillingOverview(refresh);
  expect(fetch).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(await Promise.all([first, second])).toEqual([latest, latest]);
  const url = '/api/v1/billing/overview' + (refresh ? '?refresh=true' : '');
  expect(fetch.mock.calls.map(([input, init]) => [String(input).endsWith(url), init?.method]))
    .toEqual([[true, 'GET'], [true, 'GET']]);
});

it.each([402, 503])('publishes the retry failure once, including a %s denial or supersession', async status => {
  const { api, fetch } = setup();
  const finalCode = status === 402 ? 'subscription_required' : code;
  fetch.mockResolvedValueOnce(response(503, '1'))
    .mockResolvedValueOnce(response(status, '1', { code: finalCode }));
  const rejected = expect(api.getBillingOverview()).rejects.toMatchObject({ status, code: finalCode });
  await vi.runAllTimersAsync();
  await rejected;
  expect(fetch).toHaveBeenCalledTimes(2);
});

it.each([
  [503, code, '6'],
  [503, code, new Date(now + 6000).toUTCString()],
  [503, code, '-1'],
  [503, code, '1.5'],
  [503, code, 'invalid'],
  [503, 'billing_service_unavailable', '1'],
  [503, 'billing_snapshot_transition', '1'],
  [502, code, '1'],
  [429, code, '1'],
  [402, code, '1'],
] as const)('does not replay %s %s with header %s', async (status, reason, delay) => {
  const { api, fetch } = setup();
  fetch.mockResolvedValueOnce(response(status, delay, { code: reason }));
  const rejected = expect(api.getBillingOverview()).rejects.toMatchObject({ status, code: reason });
  await vi.runAllTimersAsync();
  await rejected;
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('never repeats another Billing GET or a checkout mutation', async () => {
  const { api, fetch } = setup();
  fetch.mockImplementation(async () => response());
  await expect(api.getBillingStatus()).rejects.toMatchObject({ code });
  await expect(api.createBillingCheckout('plan', 'success', 'cancel')).rejects.toMatchObject({ code });
  expect(fetch.mock.calls.map(([, init]) => init?.method)).toEqual(['GET', 'POST']);
});

it.each([false, true])('honors a new Billing cooldown, including during retry headers=%s', async duringHeaders => {
  const { api, fetch, getHeaders } = setup();
  const held = deferred<Record<string, string>>();
  if (duringHeaders) getHeaders.mockResolvedValueOnce({}).mockReturnValueOnce(held.promise);
  fetch.mockResolvedValueOnce(response()).mockResolvedValueOnce(response(429, '30'));
  const rejected = expect(api.getBillingOverview()).rejects.toMatchObject({ status: 429, code: 'billing_rate_limited' });
  await vi.advanceTimersByTimeAsync(duringHeaders ? 1000 : 500);
  await expect(api.getBillingStatus()).rejects.toMatchObject({ status: 429 });
  held.resolve({});
  await vi.advanceTimersByTimeAsync(500);
  await rejected;
  expect(fetch).toHaveBeenCalledTimes(2);
});

it.each([false, true])('stops when ownership changes, including during retry headers=%s', async duringHeaders => {
  const { api, fetch, getHeaders, replaceAccount } = setup();
  const held = deferred<Record<string, string>>();
  getHeaders.mockResolvedValueOnce({}).mockReturnValueOnce(held.promise);
  fetch.mockResolvedValueOnce(response());
  const rejected = expect(api.getBillingOverview()).rejects.toMatchObject({ name: 'AbortError' });
  await vi.advanceTimersByTimeAsync(duringHeaders ? 1000 : 500);
  replaceAccount();
  held.resolve({});
  await vi.runAllTimersAsync();
  await rejected;
  expect(getHeaders).toHaveBeenCalledTimes(duringHeaders ? 2 : 1);
  expect(fetch).toHaveBeenCalledTimes(1);
});
