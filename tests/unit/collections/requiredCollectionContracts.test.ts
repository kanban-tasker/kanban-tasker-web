import { beforeEach, describe, expect, test, vi } from 'vitest';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../../src/services/kanbanApi';
import { deferred, wireValue } from '../../support/transport';

const response = (body: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

const createApi = () => new KanbanApi(new LocalDevKanbanApiAuthProvider(), crypto.randomUUID());
const signal = () => new AbortController().signal;
const calendarQuery = {
  scope: 'current' as const,
  workspaceId: 9,
  fromDate: '2026-10-01',
  toDate: '2026-10-02',
  timeZoneId: 'UTC',
  sort: 'effective-due' as const,
};

let requests: { url: URL; method: string }[];
let reply: (url: URL) => Response;

beforeEach(() => {
  requests = [];
  reply = (url) => {
    throw new Error(`Unexpected collection transport: ${url.pathname}`);
  };
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, options) => {
      const url = new URL(input instanceof Request ? input.url : input);
      requests.push({ url, method: options?.method ?? 'GET' });
      return reply(url);
    }),
  );
});

const requiredOperations: { name: string; run: (api: KanbanApi) => Promise<unknown> }[] = [
  {
    name: 'workspaces',
    run: (api) => api.getWorkspacesPage({ query: '', archive: 'active' }, null, signal()),
  },
  {
    name: 'configured columns',
    run: (api) => api.getConfiguredColumnsPage(7, 9, '', null, signal()),
  },
  {
    name: 'column selection',
    run: (api) => api.getConfiguredColumnSelection(7, 9, undefined, signal()),
  },
  { name: 'task paging', run: (api) => api.supportsTaskPaging() },
  { name: 'calendar month', run: (api) => api.getCalendarMonth(calendarQuery, signal()) },
  {
    name: 'preceding board tasks',
    run: (api) =>
      api.getBoardTaskPage(
        9,
        7,
        1,
        { query: '', archive: 'active', sort: 'manual', timeZoneId: 'UTC', beforeTaskId: 80 },
        null,
        signal(),
      ),
  },
  { name: 'column management', run: (api) => api.supportsColumnManagement(signal()) },
  {
    name: 'conversation messages',
    run: (api) => api.getAiConversationMessagesPage(9, 7, null, signal()),
  },
  { name: 'conversation quote', run: (api) => api.getAiConversationQuoteContext(9, 7) },
  { name: 'pending actions', run: (api) => api.getAiPendingActionsPage(9, 7, null, signal()) },
  { name: 'AI exchanges', run: (api) => api.supportsAiExchanges() },
  {
    name: 'new list',
    run: (api) => api.saveList(wireValue({ id: 0, name: 'Synthetic', sortOrder: 500 }), 7),
  },
];

describe.each([404, 200, 503])(
  'required capabilities HTTP %i with no supported collections',
  (status) => {
    test.each(requiredOperations)(
      '$name rejects without a legacy read or mutation fallback',
      async ({ run }) => {
        reply = () =>
          response(
            status === 200
              ? { version: 1, defaultPageSize: 50, maxPageSize: 100, collections: [] }
              : { detail: 'Synthetic unsupported contract' },
            status,
          );

        await expect(run(createApi())).rejects.toThrow();

        expect(requests.length).toBeGreaterThan(0);
        expect(
          requests.every(
            ({ url, method }) => method === 'GET' && url.pathname === '/api/v1/paging/capabilities',
          ),
        ).toBe(true);
      },
    );
  },
);

test.each(['read', 'owner', 'abort', 'mutation', 'billing'] as const)(
  'held auth headers recheck current admission for %s',
  async (mode) => {
    const entered = deferred<void>();
    const held = deferred<void>();
    let current = true;
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const headers = vi
      .fn(async () => ({}))
      .mockImplementationOnce(async () => {
        entered.resolve();
        await held.promise;
        return {};
      });
    const api = new KanbanApi({ getHeaders: headers }, crypto.randomUUID(), () => current);
    const controller = new AbortController();
    reply = (url) =>
      url.pathname === '/api/v1/workspaces/8'
        ? response({ detail: 'Synthetic shared read throttle' }, 429, { 'Retry-After': '60' })
        : response(url.pathname === '/api/v1/billing/plans' ? [] : { id: 9 });

    const first =
      mode === 'billing'
        ? api.getBillingPlans()
        : mode === 'mutation'
          ? api.deleteBoard(7, 9)
          : api.getWorkspace(7, controller.signal);
    const firstAssertion =
      mode === 'owner' || mode === 'abort'
        ? expect(first).rejects.toMatchObject({ name: 'AbortError' })
        : mode === 'read'
          ? expect(first).rejects.toMatchObject({ status: 429, code: 'read_rate_limited' })
          : expect(first).resolves.toEqual(mode === 'billing' ? [] : undefined);

    try {
      await entered.promise;
      await expect(api.getWorkspace(8, controller.signal)).rejects.toMatchObject({ status: 429 });

      if (mode === 'owner') current = false;
      if (mode === 'abort') controller.abort();
      held.resolve();
      await firstAssertion;

      expect(requests.filter(({ url }) => url.pathname === '/api/v1/workspaces/8')).toHaveLength(1);
      expect(requests.filter(({ url }) => url.pathname === '/api/v1/workspaces/7')).toHaveLength(0);
      if (mode === 'mutation' || mode === 'billing') {
        expect(
          requests.filter(
            ({ url, method }) => method === 'DELETE' || url.pathname === '/api/v1/billing/plans',
          ),
        ).toHaveLength(1);
      }

      if (mode !== 'owner' && mode !== 'abort') {
        await expect(api.getWorkspace(9, controller.signal)).rejects.toMatchObject({ status: 429 });
        expect(requests.filter(({ url }) => url.pathname === '/api/v1/workspaces/9')).toHaveLength(
          0,
        );

        now += 60_001;
        await expect(api.getWorkspace(9, controller.signal)).resolves.toBeDefined();

        expect(requests.filter(({ url }) => url.pathname === '/api/v1/workspaces/9')).toHaveLength(
          1,
        );
      }
    } finally {
      held.resolve();
      await firstAssertion;
    }
  },
);

test.each([true, false])('board preceding reads require anchored response %s', async (anchored) => {
  reply = (url) =>
    url.pathname === '/api/v1/paging/capabilities'
      ? response({
          version: 1,
          defaultPageSize: 50,
          maxPageSize: 100,
          collections: ['tasks', 'task-before-anchors'],
        })
      : response({
          items: [{ id: 77, boardId: 7, category: 'A' }],
          nextCursor: null,
          collectionVersion: 'one',
          isAnchoredWindow: anchored,
        });
  const api = createApi();
  const query = {
    query: 'filter',
    archive: 'active' as const,
    sort: 'title' as const,
    timeZoneId: 'UTC',
    beforeTaskId: 80,
  };

  const read = api.getBoardTaskPage(9, 7, 1, query, 'opaque-preceding', signal());
  if (anchored) await expect(read).resolves.toBeDefined();
  else await expect(read).rejects.toThrow();

  expect(requests).toHaveLength(2);
  expect(requests.every(({ method }) => method === 'GET')).toBe(true);
  const parameters = requests[1].url.searchParams;
  expect(parameters.get('beforeTaskId')).toBe('80');
  expect(parameters.get('effectiveColumnId')).toBe('1');
  expect(parameters.get('boardId')).toBe('7');
  expect(parameters.get('pageSize')).toBe('50');
  expect(parameters.get('cursor')).toBe('opaque-preceding');
  expect(parameters.get('sort')).toBe('title');
  expect(parameters.get('query')).toBe('filter');
  expect(parameters.has('anchorTaskId')).toBe(false);

  await expect(
    api.getBoardTaskPage(9, 7, 1, { ...query, anchorTaskId: 80 }, 'opaque-preceding', signal()),
  ).rejects.toThrow();
  expect(requests).toHaveLength(2);
});

test.each(['none', 'not-anchored', 'wrong-owner', 'contains-anchor', 'missing-count', 'oversized'])(
  'calendar preceding response validates %s',
  async (failure) => {
    reply = () =>
      response({
        items: Array.from({ length: failure === 'oversized' ? 51 : 1 }, (_, index) => ({
          id: failure === 'contains-anchor' ? 80 : index + 1,
          workspaceId: failure === 'wrong-owner' ? 10 : 9,
        })),
        nextCursor: null,
        collectionVersion: 'one',
        isAnchoredWindow: failure !== 'not-anchored',
        ...(failure === 'missing-count' ? {} : { totalCount: 1000 }),
      });
    const api = createApi();
    const query = { ...calendarQuery, collectionVersion: 'one', beforeTaskId: 80 };

    const read = api.getCalendarDayPage(query, '2026-10-01', null, signal());
    if (failure === 'none') await expect(read).resolves.toBeDefined();
    else await expect(read).rejects.toThrow();

    expect(requests).toHaveLength(1);
    expect(requests[0].url.pathname).toBe('/api/v1/agenda/calendar/days/2026-10-01/tasks');
    const parameters = requests[0].url.searchParams;
    expect(parameters.get('beforeTaskId')).toBe('80');
    expect(parameters.get('workspaceId')).toBe('9');
    expect(parameters.get('pageSize')).toBe('50');
    expect(parameters.get('collectionVersion')).toBe('one');
    expect(parameters.get('sort')).toBe('effective-due');
    expect(parameters.get('timeZoneId')).toBe('UTC');
    expect(parameters.has('anchorTaskId')).toBe(false);
    expect(parameters.has('cursor')).toBe(false);

    await expect(
      api.getCalendarDayPage({ ...query, beforeTaskId: 0 }, '2026-10-01', null, signal()),
    ).rejects.toThrow();
    expect(requests).toHaveLength(1);
  },
);
