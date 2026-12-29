import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useTaskAttachments } from '../../src/hooks/useTaskAttachments';
import { describeTaskLinkFailure } from '../../src/features/boards/taskLinkFailure';
import { KanbanApiError } from '../../src/services/kanbanApi';
import { apiDouble } from '../support/transport';
import { task } from '../support/models';

vi.mock('../../src/config/env', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/config/env')>(),
  independent: true,
}));

const denied = new KanbanApiError('Subscribe to use attachments.', 402, 'attachments_not_included');
const attachment = {
  taskId: 7, workspaceId: 3, id: 2, fileName: 'example.txt', originalFileName: 'example.txt',
  contentType: 'text/plain', sizeBytes: 4, sha256: '', storageProvider: 'fixture',
  uploadStatus: 'active', createdAt: '2026-10-01T00:00:00Z',
};

it('describes a denied independent task link without suggesting a paid plan', () => {
  expect(describeTaskLinkFailure(denied)).toMatchObject({
    message: expect.stringContaining('server administrator'), canRetry: false,
  });
});

it.each(['upload', 'download', 'delete'])('retires %s access without an upsell on a stale server denial', async action => {
  const reject = vi.fn(async () => { throw denied; });
  const onBillingDenied = vi.fn();
  const api = apiDouble({
    getAttachmentPage: async () => ({ items: [attachment], nextCursor: null, collectionVersion: 'v1' }),
    uploadAttachment: reject, downloadAttachment: reject, deleteAttachment: reject,
  });
  const { result } = renderHook(() => useTaskAttachments({
    api, selectedTask: task({ id: 7 }), selectedTaskWorkspaceId: 3, onBillingDenied,
  }));
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(async () => {
    if (action === 'upload') await result.current.uploadAttachments([new File(['test'], 'example.txt')]);
    if (action === 'download') await result.current.downloadAttachment(attachment);
    if (action === 'delete') await result.current.deleteAttachment(attachment);
  });
  expect(reject).toHaveBeenCalledTimes(1);
  expect(onBillingDenied).toHaveBeenCalledWith(denied);
  expect(result.current.accessDenied).toBe(true);
  const message = action === 'upload' ? result.current.uploadItems[0]?.errorMessage : result.current.error;
  expect(message).toContain('server does not allow');
});
