import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PendingConversationActions } from '../../src/features/assistant/PendingConversationActions';
import type { AiConversationActionDto } from '../../src/models/kanban';
import type { CollectionPage } from '../../src/models/paging';
import { apiDouble, deferred } from '../support/transport';

const action = (id = 1, status = 'pending'): AiConversationActionDto => ({
  id, conversationMessageId: 1, name: 'create_task', description: `Create task ${id}`,
  arguments: {}, status, isAutoApplied: true, createdAt: '2026-11-03T12:00:00Z',
});
const page = (items: AiConversationActionDto[], nextCursor: string | null = null): CollectionPage<AiConversationActionDto> => ({
  items, nextCursor, totalCount: items.length, collectionVersion: 'v1',
});
const props = { workspaceId: 1, conversationId: 7, disabled: false, onApplied: vi.fn() };

it('shows nothing while discovering or when no unfinished actions exist', async () => {
  const read = deferred<CollectionPage<AiConversationActionDto>>();
  const getAiPendingActionsPage = vi.fn().mockReturnValue(read.promise);
  const executeAiConversationAction = vi.fn();
  const api = apiDouble({ getAiPendingActionsPage, executeAiConversationAction });
  const { container } = render(<PendingConversationActions {...props} api={api} />);
  expect(container.textContent).toBe('');
  await act(async () => read.resolve(page([])));
  expect(container.textContent).toBe('');
  expect(getAiPendingActionsPage).toHaveBeenCalledTimes(1);
  expect(executeAiConversationAction).not.toHaveBeenCalled();
});

it('shows a collapsed contextual notice and reads nothing extra on expand or collapse', async () => {
  const getAiPendingActionsPage = vi.fn().mockResolvedValue(page([action()]));
  const executeAiConversationAction = vi.fn();
  const api = apiDouble({ getAiPendingActionsPage, executeAiConversationAction });
  render(<PendingConversationActions {...props} api={api} />);
  await screen.findByText('This chat has unfinished actions.');
  expect(screen.queryByText('Create task 1')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Review' }));
  expect(screen.getByText('Create task 1')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Earlier actions' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'First actions' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Hide details' }));
  expect(screen.queryByText('Create task 1')).toBeNull();
  expect(getAiPendingActionsPage).toHaveBeenCalledTimes(1);
  expect(executeAiConversationAction).not.toHaveBeenCalled();
});

it('removes the notice after a confirmed resume leaves no unfinished actions', async () => {
  const getAiPendingActionsPage = vi.fn().mockResolvedValueOnce(page([action()])).mockResolvedValue(page([]));
  const executeAiConversationAction = vi.fn().mockResolvedValue({ action: action(1, 'applied'), result: { success: true } });
  const onApplied = vi.fn();
  const api = apiDouble({ getAiPendingActionsPage, executeAiConversationAction });
  const { container } = render(<PendingConversationActions {...props} api={api} onApplied={onApplied} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Review' }));
  fireEvent.click(screen.getByRole('button', { name: 'Resume saved action 1' }));
  await waitFor(() => expect(container.textContent).toBe(''));
  expect(executeAiConversationAction).toHaveBeenCalledExactlyOnceWith(7, 1, 1);
  expect(onApplied).toHaveBeenCalledExactlyOnceWith(action(1, 'applied'));
});

it('never re-enables an uncertain sent action after paging, collapsing or checking status', async () => {
  const first = page([action()], 'next');
  const getAiPendingActionsPage = vi.fn().mockResolvedValueOnce(first)
    .mockResolvedValueOnce(page([action(2)])).mockResolvedValue(first);
  const executeAiConversationAction = vi.fn().mockRejectedValue(new Error('Connection lost'));
  const api = apiDouble({ getAiPendingActionsPage, executeAiConversationAction });
  render(<PendingConversationActions {...props} api={api} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Review' }));
  fireEvent.click(screen.getByRole('button', { name: 'Resume saved action 1' }));
  await screen.findByText(/This request will not be repeated automatically/);
  fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
  await screen.findByText('Create task 2');
  fireEvent.click(screen.getByRole('button', { name: 'Earlier actions' }));
  await screen.findByText('Create task 1');
  fireEvent.click(screen.getByRole('button', { name: 'Hide details' }));
  fireEvent.click(screen.getByRole('button', { name: 'Review' }));
  fireEvent.click(screen.getByRole('button', { name: 'Check action status' }));
  await waitFor(() => expect(getAiPendingActionsPage).toHaveBeenCalledTimes(4));
  expect((screen.getByRole('button', { name: 'Resume saved action 1' }) as HTMLButtonElement).disabled).toBe(true);
  expect(executeAiConversationAction).toHaveBeenCalledTimes(1);
});

it.each(['executing', 'execution_unknown'])('never offers Resume for %s actions', async status => {
  const executeAiConversationAction = vi.fn();
  const api = apiDouble({ getAiPendingActionsPage: vi.fn().mockResolvedValue(page([action(1, status)])), executeAiConversationAction });
  render(<PendingConversationActions {...props} api={api} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Review' }));
  expect(screen.queryByRole('button', { name: /Resume/ })).toBeNull();
  expect(executeAiConversationAction).not.toHaveBeenCalled();
});

it('checks again after the parent request becomes idle without polling during the request', async () => {
  const getAiPendingActionsPage = vi.fn().mockResolvedValueOnce(page([])).mockResolvedValue(page([action()]));
  const api = apiDouble({ getAiPendingActionsPage });
  const { rerender } = render(<PendingConversationActions {...props} api={api} />);
  await waitFor(() => expect(getAiPendingActionsPage).toHaveBeenCalledTimes(1));
  rerender(<PendingConversationActions {...props} api={api} disabled />);
  expect(getAiPendingActionsPage).toHaveBeenCalledTimes(1);
  rerender(<PendingConversationActions {...props} api={api} />);
  await screen.findByText('This chat has unfinished actions.');
  expect(getAiPendingActionsPage).toHaveBeenCalledTimes(2);
});

it('discards an obsolete discovery response after changing conversations', async () => {
  const read = deferred<CollectionPage<AiConversationActionDto>>();
  const getAiPendingActionsPage = vi.fn().mockReturnValueOnce(read.promise).mockResolvedValue(page([]));
  const api = apiDouble({ getAiPendingActionsPage });
  const { rerender, container } = render(<PendingConversationActions {...props} api={api} />);
  rerender(<PendingConversationActions {...props} api={api} conversationId={8} />);
  await act(async () => read.resolve(page([action()])));
  expect(container.textContent).toBe('');
  expect(getAiPendingActionsPage).toHaveBeenCalledTimes(2);
});

it('keeps a failed discovery explicit and offers a read-only status check', async () => {
  const getAiPendingActionsPage = vi.fn().mockRejectedValueOnce(new Error('Service unavailable')).mockResolvedValue(page([]));
  const executeAiConversationAction = vi.fn();
  const api = apiDouble({ getAiPendingActionsPage, executeAiConversationAction });
  const { container } = render(<PendingConversationActions {...props} api={api} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Review' }));
  expect(screen.getByText('Service unavailable')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Check action status' }));
  await waitFor(() => expect(container.textContent).toBe(''));
  expect(executeAiConversationAction).not.toHaveBeenCalled();
});


it('shows processing rather than an uncertain-result warning while Resume is in flight', async () => {
  const response = deferred<{ action: AiConversationActionDto; result: { success: boolean } }>();
  const getAiPendingActionsPage = vi.fn().mockResolvedValueOnce(page([action()])).mockResolvedValue(page([]));
  const executeAiConversationAction = vi.fn().mockReturnValue(response.promise);
  const api = apiDouble({ getAiPendingActionsPage, executeAiConversationAction });
  const { container } = render(<PendingConversationActions {...props} api={api} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Review' }));
  fireEvent.click(screen.getByRole('button', { name: 'Resume saved action 1' }));
  await screen.findByText('Applying this action...');
  expect(screen.queryByText(/We couldn't confirm/)).toBeNull();
  expect((screen.getByRole('button', { name: 'Resume saved action 1' }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => response.resolve({ action: action(1, 'applied'), result: { success: true } }));
  expect(container.textContent).toBe('');
  expect(executeAiConversationAction).toHaveBeenCalledTimes(1);
});
