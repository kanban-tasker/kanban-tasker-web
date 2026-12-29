import { afterEach, expect, it, vi } from 'vitest';
import { KanbanApi } from '../../../src/services/kanbanApi';
import { uploadAzureBlobDirect } from '../../../src/utils/azureBlobUpload';
import { deferred } from '../../support/transport';

vi.mock('../../../src/utils/azureBlobUpload', () => ({ uploadAzureBlobDirect: vi.fn() }));
afterEach(() => vi.mocked(uploadAzureBlobDirect).mockReset());

const row = { id: 51, taskId: 7, workspaceId: 3, uploadStatus: 'active', fileName: 'test.txt' };

it('validates attachment ownership, bounded pages and seek capabilities through the actual transport', async () => {
  let items: unknown[] = [row];

  let collections = [
    'task-attachments',
    'task-attachment-anchors',
    'task-attachment-before-anchors',
  ];

  const reads: URL[] = [];

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));

      if (url.pathname.endsWith('/capabilities'))
        return Response.json({ version: 1, defaultPageSize: 50, maxPageSize: 100, collections });

      reads.push(url);

      return Response.json({
        items,
        totalCount: items.length,
        collectionVersion: 'v1',
        nextCursor: null,
        isAnchoredWindow: true,
      });
    }),
  );

  const api = () => new KanbanApi({ getHeaders: async () => ({}) });
  const signal = new AbortController().signal;

  await api().getAttachmentPage(7, 3, null, signal, 51);

  expect(reads[0].searchParams.get('pageSize')).toBe('50');
  expect(reads[0].searchParams.get('anchorAttachmentId')).toBe('51');

  for (const invalid of [
    [{ ...row, taskId: 8 }],
    [{ ...row, workspaceId: 4 }],
    [{ ...row, deletedAt: '2026-10-01' }],
    [{ ...row, uploadStatus: 'pending' }],
    [row, row],
    Array.from({ length: 51 }, (_, i) => ({ ...row, id: i + 1 })),
  ]) {
    items = invalid;

    await expect(api().getAttachmentPage(7, 3, null, signal)).rejects.toThrow(
      'requested task window',
    );
  }

  const count = reads.length;

  await expect(api().getAttachmentPage(7, 3, null, signal, 51, 70)).rejects.toThrow(
    'one valid attachment seek',
  );

  collections = ['task-attachments'];

  await expect(api().getAttachmentPage(7, 3, null, signal, 51)).rejects.toThrow('server update');
  expect(reads).toHaveLength(count);
});

it('does not dispatch upload cleanup after ownership retires while auth headers are held', async () => {
  const held = deferred<Record<string, string>>();
  const entered = deferred<void>();
  let current = true;
  let headers = 0;
  const calls: string[] = [];

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      calls.push(String(input));

      return Response.json({ attachment: row, uploadUrl: 'https://blob.invalid/upload' });
    }),
  );

  const blobFailure = new Error('Synthetic blob failure');

  vi.mocked(uploadAzureBlobDirect).mockRejectedValue(blobFailure);

  const api = new KanbanApi({
    getHeaders: async () => {
      if (++headers === 2) {
        entered.resolve();

        return held.promise;
      }

      return {};
    },
  });

  const upload = api.uploadAttachment(
    7,
    new File(['test'], 'test.txt'),
    'intent',
    3,
    undefined,
    undefined,
    () => current,
  );

  const rejected = expect(upload).rejects.toBe(blobFailure);

  await entered.promise;
  current = false;
  held.resolve({});
  await rejected;

  expect(headers).toBe(2);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatch(/attachments\/uploads$/);
});

it('refuses retired cancellation before headers and sends a current cancellation once', async () => {
  const headers = vi.fn(async () => ({}));

  const fetch = vi.fn(
    async (_input: string | URL | Request, _init?: RequestInit) =>
      new Response(null, { status: 204 }),
  );

  vi.stubGlobal('fetch', fetch);

  const api = new KanbanApi({ getHeaders: headers });

  await expect(api.cancelAttachmentUpload(7, 51, 3, () => false)).rejects.toThrow();
  expect(headers).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();

  await api.cancelAttachmentUpload(7, 51, 3);

  expect(fetch).toHaveBeenCalledTimes(1);
  expect(String(fetch.mock.calls[0][0])).toMatch(
    /workspaces\/3\/tasks\/7\/attachments\/51\/cancel$/,
  );
  expect(fetch.mock.calls[0][1]?.method).toBe('POST');
  expect(headers).toHaveBeenCalledWith('POST');
});
