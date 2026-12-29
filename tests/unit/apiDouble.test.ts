import { expect, it } from 'vitest';
import { apiDouble } from '../support/transport';

it('permits framework introspection without pretending to be a React element or promise', () => {
  const api = apiDouble({});

  for (const key of ['$$typeof', 'then', 'toJSON', Symbol.toStringTag])
    expect(Reflect.get(api, key)).toBeUndefined();

  expect(() =>
    api.getBoardsPage(1, { query: '', archive: 'active' }, null, new AbortController().signal),
  ).toThrow('Unexpected test API access: getBoardsPage');
});

it('preserves supplied method behavior', async () => {
  const api = apiDouble({
    getBoardsPage: async (workspaceId) => ({
      items: [{ id: 7, name: 'Board', workspaceId }],
      nextCursor: null,
    }),
  });

  expect(
    (
      await api.getBoardsPage(
        3,
        { query: '', archive: 'active' },
        null,
        new AbortController().signal,
      )
    ).items[0].workspaceId,
  ).toBe(3);
});
