import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test, vi } from 'vitest';
import { KanbanApi } from '../../../src/services/kanbanApi.ts';
import { failure } from '../../support/transport';

describe('owned tag transport', () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let now = 1000;

  let requests: {
    path: string;
    method: string | undefined;
    query: string;
    body: BodyInit | null | undefined;
  }[] = [];

  let mode = 'ready';
  let held: ((value?: void) => void) | undefined;
  let entered!: (value?: void) => void;
  let holdMethod: string | null;
  let current = true;
  const row = { id: 900, workspaceId: 1, name: 'Canonical', colorHex: '#123456' };

  const response = (json: unknown, status = 200, headers = {}) =>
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
    holdMethod = null;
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

      requests.push({
        path: path.pathname,
        method: options!.method,
        query: path.search,
        body: options!.body,
      });

      if (path.pathname.endsWith('/paging/capabilities'))
        return response({
          version: 1,
          defaultPageSize: 50,
          maxPageSize: 100,
          collections: ['tags', 'tag-catalog-anchors'],
        });

      if (path.pathname.endsWith('/selection'))
        return response({
          collectionVersion: 'v1',
          items: [
            ...new Set(
              JSON.parse(String(options!.body))
                .tags.split(',')
                .map((name: string) => name.trim())
                .filter(Boolean),
            ),
          ].map((name) => ({ name, selected: name === 'unknown' ? null : row })),
        });

      if (options!.method === 'PATCH') return response(row);

      if (mode === 'throttle')
        return response({ code: 'rate_limited' }, 429, { 'Retry-After': '12' });

      if (mode === 'failure') return response({ code: 'dependency_unavailable' }, 503);

      return response({
        items: [{ ...row, ...(mode === 'wrong-owner' ? { workspaceId: 2 } : {}) }],
        nextCursor: null,
        totalCount: 1000,
        collectionVersion: 'v1',
        isAnchoredWindow:
          path.searchParams.has('anchorTagId') || path.searchParams.has('beforeTagId'),
      });
    };

    const provider = {
      getHeaders: async (method: string | null) => {
        if (holdMethod === method) {
          holdMethod = null;
          entered();
          await new Promise((resolve) => {
            held = resolve;
          });
        }

        return {};
      },
    };

    api = new KanbanApi(provider, 'synthetic-tag-owner', () => current);
    signal = new AbortController().signal;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();

    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');

    held?.();
  });

  test('discovers capabilities and sends bounded before-anchor queries', async () => {
    assert.equal(await api.supportsTagPaging(signal), true);

    await api.getTagsPage(1, 'Canonical', null, signal, { beforeTagId: 900 });

    const before = requests.at(-1);

    assert.ok(before!.query.includes('pageSize=50') && before!.query.includes('beforeTagId=900'));
  });

  test('rejects invalid seeks before dispatch', async () => {
    const count = requests.length;

    for (const seek of [{ beforeTagId: 0 }, { anchorTagId: 900, beforeTagId: 900 }])
      await assert.rejects(api.getTagsPage(1, '', null, signal, seek));

    assert.equal(requests.length, count, 'Invalid seeks never dispatch');
  });

  test('rejects a tag page for another workspace', async () => {
    mode = 'wrong-owner';
    await assert.rejects(api.getTagsPage(1, '', null, signal), /owned workspace/);
  });

  test('preserves exact tag names and validates selection size', async () => {
    const selected = await api.getTagSelection(1, ' i, I, unknown ', signal);

    assert.deepEqual(
      selected.items.map((item) => item.name),
      ['i', 'I', 'unknown'],
    );

    assert.equal(selected.items[2].selected, null);

    await assert.rejects(api.getTagSelection(1, 'x'.repeat(2001), signal), /2,000/);
  });

  test('blocks a held selection when cooldown begins during auth headers', async () => {
    let enteredPromise = new Promise((resolve) => {
      entered = resolve;
    });

    holdMethod = 'POST';

    const selection = api.getTagSelection(1, 'i', signal).then(
      () => assert.fail('Held read must be blocked'),
      (error) => error,
    );

    await enteredPromise;
    mode = 'throttle';

    await assert.rejects(
      api.getTagsPage(1, '', null, signal),
      (error) => failure(error).status === 429,
    );

    const selectionCount = requests.filter((request) => request.path.endsWith('/selection')).length;

    held!();

    assert.equal((await selection).status, 429);

    assert.equal(
      requests.filter((request) => request.path.endsWith('/selection')).length,
      selectionCount,
      'Selection POST is a read: cooldown beginning during auth headers blocks dispatch',
    );

    now += 12001;
    mode = 'ready';
    await api.getTagSelection(1, 'i', signal);

    assert.equal(
      requests.filter((request) => request.path.endsWith('/selection')).length,
      selectionCount + 1,
    );
  });

  test.each(['intent', 'owner', 'abort'])(
    'fences a tag write after %s replacement',
    async (replacement) => {
      let enteredPromise: Promise<unknown>;
      let admitted = true;
      const request = new AbortController();

      enteredPromise = new Promise((resolve) => {
        entered = resolve;
      });
      holdMethod = 'PATCH';

      const pending = api.saveTag(row, 1, { signal: request.signal, current: () => admitted }).then(
        () => assert.fail('Replaced write must not dispatch'),
        (error) => error,
      );

      await enteredPromise;

      if (replacement === 'intent') admitted = false;
      else if (replacement === 'owner') current = false;
      else request.abort();

      const writes = requests.filter((request) => request.method === 'PATCH').length;

      held!();
      await pending;

      assert.equal(requests.filter((request) => request.method === 'PATCH').length, writes);

      current = true;
    },
  );

  test('never replays an acknowledged tag write after a read failure', async () => {
    const saved = await api.saveTag(row, 1, { signal, current: () => true });

    assert.equal(saved.id, row.id);

    mode = 'failure';

    await assert.rejects(
      api.getTagsPage(1, '', null, signal),
      (error) => failure(error).status === 503,
    );

    assert.equal(
      requests.filter((request) => request.method === 'PATCH').length,
      1,
      'A failed read never replays a receipt',
    );
  });
});
