import { afterEach, expect, test, vi } from 'vitest';
import { KanbanApi } from '../../../src/services/kanbanApi';

afterEach(() => vi.unstubAllGlobals());

test('default ensure uses the authenticated POST transport with no caller-selected name or identity', async () => {
  const workspace = { id: 19, name: 'Default Workspace' };
  const getHeaders = vi.fn(async () => ({ 'X-Kanban-Csrf': 'synthetic-test-csrf' }));
  const fetch = vi.fn(async () => Response.json(workspace));
  vi.stubGlobal('fetch', fetch);
  const controller = new AbortController();

  expect(await new KanbanApi({ getHeaders }).ensureDefaultWorkspace(controller.signal)).toEqual(workspace);

  expect(getHeaders).toHaveBeenCalledWith('POST');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0]).toEqual([
    expect.stringContaining('/api/v1/workspaces/default'),
    expect.objectContaining({ method: 'POST', body: undefined, credentials: 'include', signal: controller.signal,
      headers: { 'X-Kanban-Csrf': 'synthetic-test-csrf' } }),
  ]);
});

test('an already-aborted default ensure does not dispatch a mutation', async () => {
  const fetch = vi.fn();
  const getHeaders = vi.fn(async () => ({}));
  vi.stubGlobal('fetch', fetch);
  const controller = new AbortController();
  controller.abort();

  await expect(new KanbanApi({ getHeaders }).ensureDefaultWorkspace(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });

  expect(fetch).not.toHaveBeenCalled();
  expect(getHeaders).not.toHaveBeenCalled();
});
