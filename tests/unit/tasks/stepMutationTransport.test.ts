import { afterEach, expect, it, vi } from 'vitest';
import { KanbanApi } from '../../../src/services/kanbanApi';

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
});

function setup(capable = true, status = 200) {
  vi.stubGlobal('window', { _env_: { VITE_API_BASE_URL: 'http://127.0.0.1:51470', VITE_AUTH_MODE: 'local-dev' },
    location: { origin: 'http://127.0.0.1:51470' }, localStorage: { getItem: () => null }, sessionStorage: { getItem: () => null } });
  const requests: { path: string; method?: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, options: RequestInit) => {
    const path = new URL(url, 'http://127.0.0.1:51470').pathname;
    requests.push({ path, method: options.method, body: options.body ? JSON.parse(String(options.body)) : null });
    const capability = path.endsWith('/capabilities');
    return new Response(JSON.stringify(capability ? { version: 1, defaultPageSize: 50, maxPageSize: 100,
      collections: capable ? ['task-step-field-mutations-v1'] : ['task-steps'] } :
      { id: 5, taskId: 7, title: 'Concurrent rename', isComplete: true, position: 3 }),
      { status: capability ? 200 : status, headers: { 'Content-Type': 'application/json' } });
  }));
  return { api: new KanbanApi({ getHeaders: async () => ({}) }, 'test-step-owner', () => true), requests };
}

it('completion sends only desired state and accepts the current server title', async () => {
  const { api, requests } = setup();

  const saved = await api.setStepCompletion(7, 5, true, 3);

  expect(saved.title).toBe('Concurrent rename');
  expect(requests.at(-1)).toEqual({ path: '/api/v1/workspaces/3/tasks/7/steps/5/completion', method: 'PATCH', body: { isComplete: true } });
  await api.setStepCompletion(7, 5, false, 3);
  expect(requests.at(-1)?.body).toEqual({ isComplete: false });
});

it('rename sends only title and original edit baseline', async () => {
  const { api, requests } = setup();

  await api.renameStep(7, 5, 'My draft', 'Original', 3);

  expect(requests.at(-1)).toEqual({ path: '/api/v1/workspaces/3/tasks/7/steps/5/title', method: 'PATCH', body: { title: 'My draft', expectedTitle: 'Original' } });
});

it('an older server cannot trigger a legacy write fallback', async () => {
  const { api, requests } = setup(false);

  await expect(api.setStepCompletion(7, 5, true, 3)).rejects.toThrow('unavailable');

  expect(requests.every(r => r.method === 'GET')).toBe(true);
});

it.each([400, 401, 403, 404, 409, 500, 503])('does not replay failed mutation %s', async status => {
  const { api, requests } = setup(true, status);

  await expect(api.renameStep(7, 5, 'Draft', 'Original', 3)).rejects.toThrow();

  expect(requests.filter(r => r.method === 'PATCH')).toHaveLength(1);
  expect(requests.some(r => r.method === 'POST')).toBe(false);
});
