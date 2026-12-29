import { afterEach, expect, test, vi } from 'vitest';
import { KanbanApi } from '../../../src/services/kanbanApi';
import { captureMcpContinuation, clearMcpContinuation } from '../../../src/features/auth/mcpContinuation';
import { memoryStorage } from '../../support/storage';

afterEach(() => vi.unstubAllGlobals());

test('reports MCP only for a live tab continuation, preserving web identity semantics', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({}));
  const sessionStorage = memoryStorage();
  const handle = 'a'.repeat(43);
  const location = { pathname: '/mcp/connect', search: `?kanban_request=${handle}`, hash: '' };
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('window', { location, sessionStorage });
  vi.stubGlobal('navigator', { userAgent: 'Synthetic browser' });

  await KanbanApi.exchangeMicrosoftBrowser('fixture');
  captureMcpContinuation(location, sessionStorage);
  await KanbanApi.exchangeMicrosoftBrowser('fixture');
  location.pathname = '/auth/callback';
  await KanbanApi.exchangeGoogleBrowser('challenge', 'fixture');
  location.pathname = '/boards';
  await KanbanApi.exchangeMicrosoftBrowser('fixture');
  clearMcpContinuation(sessionStorage);
  location.pathname = '/';
  await KanbanApi.exchangeMicrosoftBrowser('fixture');

  expect(fetch.mock.calls.map(([, init]) => new Headers(init?.headers).get('X-Kanban-Platform')))
    .toEqual(['web', 'mcp', 'mcp', 'web', 'web']);
  expect(JSON.parse(String(fetch.mock.calls[2]![1]?.body))).toMatchObject({ clientKind: 'web' });
  expect(JSON.stringify(fetch.mock.calls)).not.toContain(handle);
});

test.each(['expired', 'malformed', 'unavailable'])('falls back to web for %s MCP metadata', async state => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({}));
  const sessionStorage = memoryStorage();
  const location = { pathname: '/mcp/connect', search: `?kanban_request=${'a'.repeat(43)}`, hash: '' };
  captureMcpContinuation(location, sessionStorage, Date.now() - 700_000);
  if (state === 'malformed') sessionStorage.getItem = () => '{';
  if (state === 'unavailable') sessionStorage.getItem = () => { throw new Error('Unavailable'); };
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('window', { location, sessionStorage });

  await KanbanApi.exchangeMicrosoftBrowser('fixture');

  expect(new Headers(fetch.mock.calls[0]![1]?.headers).get('X-Kanban-Platform')).toBe('web');
});

test.each([
  ['browser/session', () => KanbanApi.bootstrapBrowserSession()],
  ['browser/google/challenge', () => KanbanApi.createGoogleBrowserChallenge()],
] as const)('keeps %s free of custom headers even during MCP sign-in', async (path, send) => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({}));
  const sessionStorage = memoryStorage();
  const location = { pathname: '/mcp/connect', search: `?kanban_request=${'a'.repeat(43)}`, hash: '' };
  captureMcpContinuation(location, sessionStorage);
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('window', { location, sessionStorage });

  await send();

  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, init] = fetch.mock.calls[0]!;
  expect(String(url).endsWith(`/api/v1/auth/${path}`)).toBe(true);
  expect(init).toMatchObject({ credentials: 'include', cache: 'no-store' });
  expect(init?.headers).toBeUndefined();
});

test.each([
  ['browser/microsoft/exchange', () => KanbanApi.exchangeMicrosoftBrowser('fixture')],
  ['browser/google/exchange', () => KanbanApi.exchangeGoogleBrowser('challenge', 'fixture')],
  ['browser/session/exchange-code', () => KanbanApi.exchangeAppleCodeBrowser('code')],
  ['browser/session/migrate', () => KanbanApi.migrateBrowserSession('fixture')],
  ['microsoft/exchange', () => KanbanApi.exchangeMicrosoft('fixture', 'legacy')],
  ['session/refresh', () => KanbanApi.refreshSession('fixture', 'legacy')],
  ['session/exchange-code', () => KanbanApi.exchangeAppleCode('code', 'legacy')],
] as const)('attributes web auth at %s without changing the auth contract', async (path, send) => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({}));
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('navigator', { userAgent: 'Synthetic browser' });

  await send();

  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, init] = fetch.mock.calls[0]!;
  const headers = new Headers(init?.headers);
  expect(String(url).endsWith(`/api/v1/auth/${path}`)).toBe(true);
  expect(init?.redirect).toBe('error');
  expect(headers.get('X-Kanban-Platform')).toBe('web');
  expect(headers.get('Authorization')).toBe(path.endsWith('microsoft/exchange') ? 'Bearer fixture' : null);
  if (path.startsWith('browser/')) {
    expect(init?.credentials).toBe('include');
    expect(init?.cache).toBe('no-store');
  }
  if (init?.body) {
    expect(headers.get('Content-Type')).toBe('application/json');
    const payload = JSON.parse(String(init.body));
    const browserKind = path === 'browser/google/exchange' ? 'web' : undefined;
    expect(payload.clientKind).toBe(path.startsWith('browser/') ? browserKind : 'legacy');
  }
});
