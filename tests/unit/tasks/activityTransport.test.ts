import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test, vi } from 'vitest';
import { KanbanApi } from '../../../src/services/kanbanApi.ts';
import { failure } from '../../support/transport';

describe('activity transport', () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let now = 1000;
  let mode = 'ready';
  let current = true;
  let held: ((value?: void) => void) | undefined;
  let entered!: (value?: void) => void;
  let holdMethod: string | undefined;
  const requests: { path: string; method: string | undefined; query: string }[] = [];

  const row = {
    id: 900,
    taskId: 61,
    authorDisplayName: 'Fixture',
    body: 'Owned activity',
    createdAt: '2026-10-03T00:00:00Z',
  };

  const response = (
    json: {
      version?: number;
      defaultPageSize?: number;
      maxPageSize?: number;
      collections?: string[];
      id?: number;
      taskId?: number;
      authorDisplayName?: string;
      body?: string;
      createdAt?: string;
      code?: string;
      detail?: string;
      items?: {
        id: number;
        taskId: number;
        authorDisplayName: string;
        body: string;
        createdAt: string;
      }[];
      totalCount?: number;
      collectionVersion?: string;
      nextCursor?: null;
      isAnchoredWindow?: boolean;
    },
    status = 200,
    headers = {},
  ) =>
    new Response(JSON.stringify(json), {
      status,
      headers: { 'Content-Type': 'application/json', ...headers },
    });
  let api: KanbanApi;
  let signal: AbortSignal;

  beforeEach(() => {
    now = 1000;
    mode = 'ready';
    current = true;
    held = undefined;
    holdMethod = undefined;
    requests.length = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => now);

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        _env_: { VITE_API_BASE_URL: 'http://127.0.0.1:51470', VITE_AUTH_MODE: 'local-dev' },
        location: { origin: 'http://127.0.0.1:51470' },
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      },
    });

    globalThis.fetch = async (url, options) => {
      const path = new URL(url instanceof Request ? url.url : url, 'http://127.0.0.1:51470');

      requests.push({ path: path.pathname, method: options!.method, query: path.search });

      if (path.pathname.endsWith('/paging/capabilities'))
        return response({
          version: 1,
          defaultPageSize: 50,
          maxPageSize: 100,
          collections: ['task-activity', 'task-activity-anchors', 'task-activity-before-anchors'],
        });

      if (options!.method !== 'GET')
        return options!.method === 'DELETE' ? response({}) : response(row);

      if (mode === 'throttle')
        return response({ code: 'rate_limited' }, 429, { 'Retry-After': '1' });

      if (mode === 'transient') return response({ detail: 'Read unavailable' }, 503);

      const item = {
        ...row,
        ...(mode === 'wrong-task' ? { taskId: 62 } : {}),
        ...(mode === 'deleted' ? { deletedAt: '2026-10-03T00:00:01Z' } : {}),
        ...(mode === 'before-included' ? { id: 901 } : {}),
        ...(mode === 'bad-time' ? { createdAt: 'invalid' } : {}),
      };

      return response({
        items:
          mode === 'oversized'
            ? Array.from({ length: 51 }, (_, index) => ({ ...row, id: index + 1 }))
            : [item],
        totalCount: mode === 'small-count' ? 0 : 1000,
        collectionVersion: 'v1',
        nextCursor: null,
        isAnchoredWindow:
          mode !== 'unanchored' &&
          (path.searchParams.has('anchorActivityId') || path.searchParams.has('beforeActivityId')),
      });
    };

    const provider = {
      getHeaders: async (method: string | undefined) => {
        if (method === holdMethod) {
          holdMethod = undefined;
          entered();
          await new Promise((resolve) => {
            held = resolve;
          });
        }

        return {};
      },
    };

    api = new KanbanApi(provider, 'activity-transport-owner', () => current);
    signal = new AbortController().signal;
  });

  afterEach(() => {
    held?.();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();

    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  });

  test('sends owned bounded anchor and before-anchor queries', async () => {
    await api.getActivityPage(61, 6, null, signal, 900, undefined, true);

    assert.equal(new URLSearchParams(requests.at(-1)!.query).get('anchorActivityId'), '900');

    await api.getActivityPage(61, 6, null, signal, undefined, 901, true);

    const query = new URLSearchParams(requests.at(-1)!.query);

    assert.equal(query.get('beforeActivityId'), '901');
    assert.equal(query.get('pageSize'), '50');
    assert.equal(requests.at(-1)!.path, '/api/v1/workspaces/6/tasks/61/activity');
  });

  test('rejects invalid seeks before dispatch', async () => {
    const count = requests.length;

    for (const [anchor, before] of [
      [0, undefined],
      [900, 901],
      [undefined, -1],
    ])
      await assert.rejects(api.getActivityPage(61, 6, null, signal, anchor, before, true));

    assert.equal(requests.length, count, 'Invalid seeks do not dispatch.');
  });

  test.each([
    'wrong-task',
    'deleted',
    'small-count',
    'before-included',
    'bad-time',
    'unanchored',
    'oversized',
  ])('rejects an invalid activity page: %s', async (invalid) => {
    mode = invalid;

    await assert.rejects(
      api.getActivityPage(61, 6, null, signal, undefined, 901, true),
      /requested task window/,
    );
  });

  test.each(['POST', 'PATCH', 'DELETE'])(
    'fences a %s mutation while auth headers are held',
    async (method) => {
      let admitted = true;
      const observed = new Promise((resolve) => {
        entered = resolve;
      });

      holdMethod = method;

      const pending = (
        method === 'POST'
          ? api.addActivity(61, 'New', 6, () => admitted)
          : method === 'PATCH'
            ? api.updateActivity(61, 900, 'Edited', 6, () => admitted)
            : api.deleteActivity(61, 900, 6, () => admitted)
      ).then(
        () => assert.fail('Retired mutation dispatched.'),
        (error) => error,
      );

      await observed;
      admitted = false;

      const dispatched = requests.filter((request) => request.method === method).length;

      held!();

      assert.equal((await pending).name, 'AbortError');
      assert.equal(requests.filter((request) => request.method === method).length, dispatched);
    },
  );

  test('never replays an acknowledged write after a read failure', async () => {
    const acknowledged = await api.addActivity(61, 'Known', 6, () => true);

    assert.equal(acknowledged.id, 900);

    mode = 'transient';

    await assert.rejects(
      api.getActivityPage(61, 6, null, signal),
      (error) => failure(error).status === 503,
    );

    assert.equal(
      requests.filter((request) => request.method === 'POST').length,
      1,
      'Read failure never replays a known write.',
    );
  });

  test('enforces read cooldown until server expiry', async () => {
    mode = 'throttle';

    await assert.rejects(
      api.getActivityPage(61, 6, null, signal),
      (error) => failure(error).status === 429,
    );

    const throttled = requests.length;

    await assert.rejects(
      api.getActivityPage(61, 6, null, signal),
      (error) => failure(error).status === 429,
    );

    assert.equal(requests.length, throttled);

    now += 1100;
    mode = 'ready';
    await api.getActivityPage(61, 6, null, signal);
  });

  test('rejects a read after owner retirement', async () => {
    current = false;
    await assert.rejects(api.getActivityPage(61, 6, null, signal));
  });
});
