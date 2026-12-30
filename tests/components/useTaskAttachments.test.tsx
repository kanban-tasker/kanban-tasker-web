import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useTaskAttachments } from '../../src/hooks/useTaskAttachments';
import type { TaskAttachmentDto } from '../../src/models/kanban';
import { apiDouble, deferred } from '../support/transport';
import { attachmentFileLimit } from '../../src/utils/attachments';
import { task } from '../support/models';

function attachment(id: number, taskId = 7, workspaceId = 3): TaskAttachmentDto {
  return {
    id,
    taskId,
    workspaceId,
    fileName: 'test.txt',
    originalFileName: 'test.txt',
    contentType: 'text/plain',
    sizeBytes: 4,
    sha256: '',
    storageProvider: 'fixture',
    uploadStatus: 'active',
    createdAt: '2026-10-01T00:00:00Z',
  };
}

it('reuses an uncertain upload identity only on explicit retry, without replaying an accepted intent', async () => {
  let fail = true;

  const upload = vi.fn(async () => {
    if (fail) throw new Error('Response lost');

    return attachment(81);
  });

  const api = apiDouble({
    uploadAttachment: upload,
    getAttachmentPage: async () => ({ items: [], nextCursor: null, collectionVersion: 'v1' }),
  });

  const billingDenied = vi.fn();

  const { result } = renderHook(() =>
    useTaskAttachments({
      api,
      selectedTask: task({ id: 7 }),
      selectedTaskWorkspaceId: 3,
      onBillingDenied: billingDenied,
    }),
  );

  await waitFor(() => expect(result.current.ready).toBe(true));

  const file = new File(['test'], 'test.txt', { type: 'text/plain' });

  await act(() => result.current.uploadAttachments([file]));

  expect(upload).toHaveBeenCalledTimes(1);
  expect(result.current.uploadItems[0].status).toBe('failed');

  const intent = result.current.uploadItems[0];

  await act(() => result.current.retryUpload(intent));

  expect(upload).toHaveBeenCalledTimes(2);

  fail = false;
  await act(() => result.current.retryUpload(result.current.uploadItems[0]));

  expect(upload).toHaveBeenCalledTimes(3);

  const calls = vi.mocked(api.uploadAttachment).mock.calls;

  expect(new Set(calls.map((call) => call[2])).size).toBe(1);
  expect(result.current.uploadItems).toEqual([]);

  await act(() => result.current.retryUpload(intent));

  expect(upload).toHaveBeenCalledTimes(3);

  await act(() => result.current.uploadAttachments([file]));

  expect(upload).toHaveBeenCalledTimes(4);
  expect(vi.mocked(api.uploadAttachment).mock.calls[3][2]).not.toBe(calls[0][2]);
});

it('ignores a held upload after its task owner is replaced', async () => {
  const held = deferred<TaskAttachmentDto>();
  const upload = vi.fn(() => held.promise);
  const changed = vi.fn();
  const billingDenied = vi.fn();

  const api = apiDouble({
    uploadAttachment: upload,
    getAttachmentPage: async () => ({ items: [], nextCursor: null, collectionVersion: 'v1' }),
  });

  const { result, rerender } = renderHook(
    ({ taskId }) =>
      useTaskAttachments({
        api,
        selectedTask: task({ id: taskId }),
        selectedTaskWorkspaceId: 3,
        onBillingDenied: billingDenied,
        onAttachmentsChanged: changed,
      }),
    { initialProps: { taskId: 7 } },
  );

  await waitFor(() => expect(result.current.ready).toBe(true));

  let pending!: Promise<void>;

  act(() => {
    pending = result.current.uploadAttachments([new File(['test'], 'test.txt')]);
  });
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
  rerender({ taskId: 9 });
  await act(async () => {
    held.resolve(attachment(81));
    await pending;
  });

  expect(result.current.uploadItems).toEqual([]);
  expect(result.current.receipts).toEqual([]);
  expect(changed).not.toHaveBeenCalled();
});

it('respects the managed upload guard and only honors safe independent hints', () => {
  for (const hint of [undefined, 0, null, -1, '100', Number.POSITIVE_INFINITY, 0.1]) {
    expect(attachmentFileLimit(true, hint)).toBeNull();
    expect(attachmentFileLimit(false, hint)).toBe(150 * 1024 * 1024);
  }
  expect(attachmentFileLimit(false, 800_000_000)).toBe(150 * 1024 * 1024);
  expect(attachmentFileLimit(true, 800_000_000)).toBe(800_000_000);
});

it.each([
  { name: 'managed', fileLimitBytes: undefined, size: 150 * 1024 * 1024 + 1, allowed: false },
  { name: 'managed boundary', fileLimitBytes: undefined, size: 150 * 1024 * 1024, allowed: true },
  { name: 'server decides', fileLimitBytes: null, size: 150 * 1024 * 1024 + 1, allowed: true },
  { name: 'operator cap', fileLimitBytes: 40, size: 41, allowed: false },
  { name: 'operator cap boundary', fileLimitBytes: 40, size: 40, allowed: true },
  { name: 'empty file', fileLimitBytes: null, size: 0, allowed: false },
])('checks the $name file size before requesting a transfer', async ({ fileLimitBytes, size, allowed }) => {
  const onBillingDenied = vi.fn();
  const upload = vi.fn(async () => attachment(81));
  const api = apiDouble({
    uploadAttachment: upload,
    getAttachmentPage: async () => ({ items: [], nextCursor: null, collectionVersion: 'v1' }),
  });
  const { result } = renderHook(() =>
    useTaskAttachments({ api, selectedTask: task({ id: 7 }), selectedTaskWorkspaceId: 3, onBillingDenied, fileLimitBytes }),
  );
  await waitFor(() => expect(result.current.ready).toBe(true));
  const file = new File(['a'], 'dummy.bin');
  Object.defineProperty(file, 'size', { value: size });
  await act(() => result.current.uploadAttachments([file]));
  expect(upload).toHaveBeenCalledTimes(allowed ? 1 : 0);
  if (!allowed && size > 0) expect(result.current.error).toMatch(/larger than/);
});

it('keeps the skipped-file warning when another file finishes and refreshes the attachment list', async () => {
  const onBillingDenied = vi.fn();
  const upload = vi.fn(async () => attachment(81));
  const api = apiDouble({
    uploadAttachment: upload,
    getAttachmentPage: async () => ({ items: [], nextCursor: null, collectionVersion: 'v1' }),
  });
  const { result, rerender } = renderHook(
    (id: number) => useTaskAttachments({ api, selectedTask: task({ id }), selectedTaskWorkspaceId: 3, onBillingDenied, fileLimitBytes: 4 }),
    { initialProps: 7 },
  );
  await waitFor(() => expect(result.current.ready).toBe(true));
  const allowed = new File(['abcd'], 'ok.txt');
  const skipped = new File(['abcde'], 'too-big.txt');
  await act(() => result.current.uploadAttachments([allowed, skipped]));
  expect(upload).toHaveBeenCalledTimes(1);
  expect(result.current.error).toContain('too-big.txt');
  await act(() => result.current.uploadAttachments([allowed]));
  expect(result.current.error).toBe('');
  await act(() => result.current.uploadAttachments([skipped]));
  expect(result.current.error).toContain('too-big.txt');
  rerender(8);
  await waitFor(() => expect(result.current.ready).toBe(true));
  expect(result.current.error).toBe('');
});
