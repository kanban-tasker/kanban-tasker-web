import { expect, it, vi } from 'vitest';
import { KanbanApi } from '../../../src/services/kanbanApi';

it('uses only the issuer browser cookie, no bearer or CSRF/token acquisition, and no cache or redirects', async () => {
  const getHeaders = vi.fn(async () => ({ Authorization: 'must-not-be-sent' }));
  const fetch = vi.fn(async () => Response.json({ managementAvailable: true }));
  vi.stubGlobal('fetch', fetch);
  const controller = new AbortController();

  expect(await new KanbanApi({ getHeaders }).isMcpConnectionManagementAvailable(controller.signal)).toBe(true);

  expect(getHeaders).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('/mcp/connections/availability'), {
    credentials: 'include', cache: 'no-store', redirect: 'error', signal: controller.signal,
  });
});

it.each([{}, { managementAvailable: false }, { managementAvailable: 'true' }, null])('does not infer availability from %j', async body => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(body)));

  expect(await new KanbanApi({ getHeaders: async () => ({}) }).isMcpConnectionManagementAvailable()).toBe(false);
});

it.each([401, 403, 404, 503])('hides an unavailable HTTP %s result even if its body says true', async status => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ managementAvailable: true }, { status })));

  expect(await new KanbanApi({ getHeaders: async () => ({}) }).isMcpConnectionManagementAvailable()).toBe(false);
});

it('does not accept a response after the API owner changes', async () => {
  let current = true;
  vi.stubGlobal('fetch', vi.fn(async () => {
    current = false;
    return Response.json({ managementAvailable: true });
  }));

  await expect(new KanbanApi({ getHeaders: async () => ({}) }, '', () => current)
    .isMcpConnectionManagementAvailable()).rejects.toThrow();
});
