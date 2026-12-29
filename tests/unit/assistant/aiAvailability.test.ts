import { afterEach, expect, it, vi } from 'vitest';
import { parseAiAvailability, unavailableAiRegion, aiRegionMessage, isAiRegionRejection } from '../../../src/models/aiAvailability';
import { KanbanApi } from '../../../src/services/kanbanApi';

afterEach(() => vi.unstubAllGlobals());

it.each(['ai_region_unsupported', 'ai_region_unverified', 'ai_region_check_unavailable'])(
  'requires the matching HTTP status before discarding uncertain recovery: %s', code => {
    for (const status of [400, 401, 403, 404, 409, 429, 500, 502, 503]) {
      const expectedStatus = code === 'ai_region_check_unavailable' ? 503 : 403;
      expect(isAiRegionRejection(status, code)).toBe(status === expectedStatus);
    }
    expect(isAiRegionRejection(403, 'unknown')).toBe(false);
    expect(isAiRegionRejection(503, undefined)).toBe(false);
  },
);

it.each([null, {}, { available: true }, { available: true, reason: 'denied', policyVersion: 'v1' }])(
  'fails closed for invalid availability contracts', value => {
    expect(parseAiAvailability(value)).toEqual(unavailableAiRegion);
  },
);

it.each(['', '   ', '\t\r\n', '\u00a0'])('rejects empty policy identifiers (%j)', policyVersion => {
  for (const decision of [{ available: true, reason: null }, { available: false, reason: 'ai_region_unsupported' }]) {
    expect(parseAiAvailability({ ...decision, policyVersion })).toEqual(unavailableAiRegion);
  }
});

it.each(['operator-managed-v1', 'openai-2026-11-02-country-v1'])('accepts the server decision for %s', policyVersion => {
  const decision = { available: true, reason: null, policyVersion };
  expect(parseAiAvailability(decision)).toEqual(decision);
});

it.each(['ai_region_unsupported', 'ai_region_unverified', 'ai_region_check_unavailable'])(
  'retains a distinct denial reason without returning a purchase prompt: %s', reason => {
    const response = { available: false, reason, policyVersion: 'v1' };
    expect(parseAiAvailability(response)).toEqual(response);
    expect(aiRegionMessage(reason)).not.toMatch(/upgrade|sign in|buy/i);
    expect(aiRegionMessage(reason, false)).not.toMatch(/credit|billing|upgrade|buy/i);
  },
);

it('uses one anonymous uncached request without acquiring user credentials', async () => {
  const getHeaders = vi.fn(async () => ({ Authorization: 'must not be requested' }));
  const fetch = vi.fn(async () => Response.json({ available: true, reason: null, policyVersion: 'v1' }));
  vi.stubGlobal('fetch', fetch);

  expect((await new KanbanApi({ getHeaders }).getAiAvailability()).available).toBe(true);

  expect(getHeaders).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0]).toEqual([
    expect.stringContaining('/api/v1/ai/availability'),
    expect.objectContaining({ credentials: 'omit', cache: 'no-store' }),
  ]);
});

it.each([403, 429, 500, 503])('fails closed on HTTP %s without retrying or signing out', async status => {
  const getHeaders = vi.fn(async () => ({}));
  const fetch = vi.fn(async () => new Response('', { status }));
  vi.stubGlobal('fetch', fetch);
  expect(await new KanbanApi({ getHeaders }).getAiAvailability()).toEqual(unavailableAiRegion);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(getHeaders).not.toHaveBeenCalled();
});

it('maps network errors to temporary unavailability', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network unavailable')));
  expect(await new KanbanApi({ getHeaders: async () => ({}) }).getAiAvailability()).toEqual(unavailableAiRegion);
});
