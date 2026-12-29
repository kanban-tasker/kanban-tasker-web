import { beforeEach, expect, test, vi } from 'vitest';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../../src/services/kanbanApi';

const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

let api: KanbanApi;
let capabilityStatus: number;
let collections: string[];
let contextStatus: number;
let context: { workspaceId: number; profile: string; activeTaskCount: number };
let requests: { url: URL; method: string; body: unknown }[];

beforeEach(() => {
  api = new KanbanApi(new LocalDevKanbanApiAuthProvider(), 'synthetic-context-owner');
  api.setWorkspaceId(1);
  capabilityStatus = 200;
  collections = ['ai-workspace-context'];
  contextStatus = 200;
  context = { workspaceId: 1, profile: 'web-v1', activeTaskCount: 300 };
  requests = [];

  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, options) => {
      const url = new URL(input instanceof Request ? input.url : input);
      const method = options?.method ?? 'GET';
      const body: unknown = options?.body ? JSON.parse(String(options.body)) : undefined;
      requests.push({ url, method, body });

      if (url.pathname.endsWith('/paging/capabilities')) {
        return response(
          { version: 1, defaultPageSize: 50, maxPageSize: 100, collections },
          capabilityStatus,
        );
      }
      if (url.pathname === '/api/v1/workspaces/1/ai/workspace-context') {
        return response(
          contextStatus === 200
            ? context
            : { code: contextStatus === 403 ? 'forbidden' : 'ai_context_scope_too_large' },
          contextStatus,
        );
      }
      if (url.pathname === '/api/v1/billing/usage/ai-chat/quote') return response({});
      throw new Error(`Unexpected context transport: ${method} ${url.pathname}`);
    }),
  );
});

test.each([undefined, 120])(
  'reads authoritative context with optional board %s',
  async (boardId) => {
    const result = await api.getAiWorkspaceContext(1, boardId);

    expect(result.activeTaskCount).toBe(300);
    expect(requests).toHaveLength(2);
    expect(requests[1].method).toBe('GET');
    expect(requests[1].url.searchParams.get('profile')).toBe('web-v1');
    expect(requests[1].url.searchParams.get('timeZoneId')).toBe(
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
    expect(requests[1].url.searchParams.get('boardId')).toBe(boardId?.toString() ?? null);
  },
);

test.each([
  { name: 'missing endpoint', status: 404, supported: true },
  { name: 'unavailable endpoint', status: 503, supported: true },
  { name: 'unsupported collection', status: 200, supported: false },
])(
  'does not fall back to visible cards when capabilities have $name',
  async ({ status, supported }) => {
    capabilityStatus = status;
    if (!supported) collections = ['ai-conversations'];

    await expect(api.getAiWorkspaceContext(1)).rejects.toThrow();

    expect(requests).toHaveLength(1);
    expect(requests[0].url.pathname).toBe('/api/v1/paging/capabilities');
  },
);

test.each([403, 422])(
  'propagates context HTTP %s instead of using visible-page data',
  async (status) => {
    contextStatus = status;

    await expect(api.getAiWorkspaceContext(1)).rejects.toMatchObject({ status });

    expect(requests).toHaveLength(2);
  },
);

test.each([
  { workspaceId: 2, profile: 'web-v1' },
  { workspaceId: 1, profile: 'unsupported' },
])('rejects mismatched context %j', async (selection) => {
  context = { ...context, ...selection };

  await expect(api.getAiWorkspaceContext(1)).rejects.toThrow('belongs to another selection');
});

test.each([undefined, 120])(
  'serializes quote scope without inventing board %s',
  async (boardId) => {
    const messages = [{ role: 'user' as const, content: 'Synthetic quote only' }];

    await api.quoteAiChatUsage(messages, boardId);

    expect(requests).toHaveLength(1);
    expect(requests[0].method).toBe('POST');
    expect(requests[0].body).toEqual({
      messages,
      workspaceId: '1',
      ...(boardId === undefined ? {} : { boardId: '120' }),
    });
  },
);
