import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import { TaskDrawer } from '../../src/components/TaskDrawer';
import type { TaskStepDto } from '../../src/models/kanban';
import { task } from '../support/models';
import { apiDouble, deferred } from '../support/transport';
afterEach(cleanup);

const original: TaskStepDto = { id: 5, taskId: 7, title: 'Original', position: 0, isComplete: false };

function show(overrides: Partial<ComponentProps<typeof TaskDrawer>> = {}) {
  const noop = async () => {};
  const props: ComponentProps<typeof TaskDrawer> = {
    open: true, workspaceId: 3, task: task({ id: 7 }), boards: [], columnsByBoard: new Map(), isBusy: false,
    attachments: [], attachmentUploadItems: [], activityEntries: [], tagCatalog: [], taskLists: [], steps: [original],
    onArchive: noop, onClose: () => {}, onCopyToList: noop, onDelete: noop, onCancelAttachmentUpload: () => {},
    onDeleteAttachment: noop, onDeleteActivity: noop, onDownloadAttachment: noop, onDeleteStep: noop, onDeleteTag: noop,
    onRemoveAttachmentUpload: () => {}, onRetryAttachmentUpload: () => {}, onSave: noop, onSaveActivity: noop,
    onSaveStep: async step => step, onSaveTag: noop, onUploadAttachments: noop, ...overrides,
  };
  return render(<TaskDrawer {...props} />);
}

it('keeps the original rename baseline when a checkbox receipt contains another user title', async () => {
  const save = vi.fn(async (step: TaskStepDto, _anchor?: unknown, _mutation?: unknown) => ({ ...step, title: 'Other user title' }));
  show({ onSaveStep: save });

  fireEvent.change(screen.getByLabelText('Step 1 title'), { target: { value: 'My draft' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Complete step: My draft' }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  await waitFor(() => expect((screen.getByLabelText('Step 1 title') as HTMLInputElement).value).toBe('My draft'));
  fireEvent.blur(screen.getByLabelText('Step 1 title'));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(save.mock.calls[1][2]).toEqual({ kind: 'title', expectedTitle: 'Original' });
});

it('retains typing during an in-flight rename and advances only its own confirmed baseline', async () => {
  const held = deferred<TaskStepDto>();
  const save = vi.fn().mockReturnValueOnce(held.promise).mockImplementation(async step => step);
  show({ onSaveStep: save });
  const title = screen.getByLabelText('Step 1 title');
  fireEvent.change(title, { target: { value: 'First draft' } });
  fireEvent.blur(title);
  fireEvent.change(title, { target: { value: 'Second draft' } });
  fireEvent.blur(title);
  expect(save).toHaveBeenCalledTimes(1);
  held.resolve({ ...original, title: 'First draft', isComplete: true });
  await waitFor(() => expect((screen.getByRole('checkbox', { name: 'Complete step: Second draft' }) as HTMLInputElement).checked).toBe(true));
  await screen.findByText('Your newer title draft has not been saved. Save it when ready.');
  fireEvent.click(screen.getByRole('button', { name: 'Retry unsaved steps' }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(save.mock.calls[1][2]).toEqual({ kind: 'title', expectedTitle: 'First draft' });
});

it('reconciles an uncertain completion before allowing a separate retry, without issuing a rename', async () => {
  const save = vi.fn().mockRejectedValueOnce(new Error('Connection lost')).mockImplementation(async step => step);
  const read = vi.fn(async () => ({ ...original, isComplete: true, title: 'Other title' }));
  show({ onSaveStep: save, api: apiDouble({ getOwnedStep: read, getBoardMetadata: async () => ({ id: 7, workspaceId: 3, name: 'Board', notes: '' }), getConfiguredColumnSelection: async () => ({ collectionVersion: '1', selected: null }) }) });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Complete step: Original' }));
  await screen.findByText('Connection lost');
  fireEvent.click(screen.getByRole('button', { name: 'Retry unsaved steps' }));
  await waitFor(() => expect(read).toHaveBeenCalledWith(7, 3, 5));
  expect(save).toHaveBeenCalledTimes(1);
});

it('a rejected checkbox restores its prior state and keeps an unrelated title draft', async () => {
  const save = vi.fn().mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403 }));
  show({ onSaveStep: save });
  fireEvent.change(screen.getByLabelText('Step 1 title'), { target: { value: 'Keep draft' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Complete step: Keep draft' }));
  await screen.findByText('Forbidden');
  expect((screen.getByRole('checkbox', { name: 'Complete step: Keep draft' }) as HTMLInputElement).checked).toBe(false);
  expect((screen.getByLabelText('Step 1 title') as HTMLInputElement).value).toBe('Keep draft');
});

it('repeated checkbox input during a held save submits only once', async () => {
  const held = deferred<TaskStepDto>();
  const save = vi.fn(() => held.promise);
  show({ onSaveStep: save });
  const checkbox = screen.getByRole('checkbox', { name: 'Complete step: Original' });
  fireEvent.click(checkbox);
  fireEvent.click(checkbox);
  expect(save).toHaveBeenCalledTimes(1);
  held.resolve({ ...original, isComplete: true });
  await waitFor(() => expect((checkbox as HTMLInputElement).checked).toBe(true));
});

it('requires explicit review before replacing a concurrent rename', async () => {
  const save = vi.fn().mockRejectedValueOnce(Object.assign(new Error('Renamed elsewhere'),
    { status: 409, code: 'step_title_changed' })).mockImplementation(async step => step);
  const read = vi.fn(async () => ({ ...original, title: 'Their title', isComplete: true }));
  show({ onSaveStep: save, api: apiDouble({ getOwnedStep: read,
    getBoardMetadata: async () => ({ id: 7, workspaceId: 3, name: 'Board', notes: '' }),
    getConfiguredColumnSelection: async () => ({ collectionVersion: '1', selected: null }) }) });
  const title = screen.getByLabelText('Step 1 title');
  fireEvent.change(title, { target: { value: 'My title' } });
  fireEvent.blur(title);
  await screen.findByText('Renamed elsewhere');
  fireEvent.click(screen.getByRole('button', { name: 'Retry unsaved steps' }));
  await screen.findByText(/Current saved title:.*Their title/);
  fireEvent.blur(title);
  expect(save).toHaveBeenCalledTimes(1);
  expect((title as HTMLInputElement).value).toBe('My title');
  expect((screen.getByRole('checkbox', { name: 'Complete step: My title' }) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Save my title instead' }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(save.mock.calls[1][2]).toEqual({ kind: 'title', expectedTitle: 'Their title' });
  await waitFor(() => expect(screen.queryByText(/Current saved title:/)).toBeNull());
});
