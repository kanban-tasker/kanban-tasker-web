import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { expect, it, vi } from 'vitest';
import { ChatBubble, formatPersistedAssistantContent } from '../../src/features/assistant/AiPage';
import { isKoraTaskLink } from '../../src/features/assistant/koraReadResults';
import type { AiConversationMessageDto } from '../../src/models/kanban';

it('renders recovered results with client-routed task links and safe external links', async () => {
  const content =
    '[Check results](/boards?workspaceId=42&taskId=61&boardId=7)\n\n[External](https://example.invalid/help)';
  const copy = vi.fn();

  render(
    <MemoryRouter>
      <Routes>
        <Route
          path="/"
          element={
            <ChatBubble
              copied={false}
              onCopy={copy}
              message={{
                id: 'result',
                role: 'assistant',
                content,
                createdAt: '2026-10-01T00:00:00Z',
                chargedCredits: 9,
              }}
            />
          }
        />
        <Route path="/boards" element={<h1>Opened task</h1>} />
      </Routes>
    </MemoryRouter>,
  );

  const external = screen.getByRole('link', { name: 'External' });

  expect(external.getAttribute('target')).toBe('_blank');
  expect(external.getAttribute('rel')).toBe('noopener noreferrer');

  const internal = screen.getByRole('link', { name: 'Check results' });

  expect(internal.getAttribute('target')).toBeNull();
  expect(screen.getByText('9 credits used')).toBeTruthy();

  await userEvent.click(screen.getByRole('button', { name: 'Copy response' }));

  expect(copy).toHaveBeenCalledTimes(1);

  await userEvent.click(internal);

  expect(screen.getByRole('heading', { name: 'Opened task' })).toBeTruthy();
});

it('only recognizes bounded, owner-qualified task routes', () => {
  expect(isKoraTaskLink('/boards?taskId=61&workspaceId=42')).toBe(true);

  for (const url of [
    '/boards?taskId=61',
    '/boards?workspaceId=0&taskId=1',
    '//evil.invalid/boards?workspaceId=1&taskId=1',
    '/boards?workspaceId=1&taskId=1&taskId=2',
    '/boards?workspaceId=1&taskId=1#fragment',
    '/boards?workspaceId=1&taskId=2147483648',
    '/boards?workspaceId=1&taskId=1&redirect=evil',
  ])
    expect(isKoraTaskLink(url)).toBe(false);
});

it('recovers completed lookup results, not pending actions or user text', () => {
  const result = 'Found task.';

  const message: AiConversationMessageDto = {
    id: 1,
    conversationId: 2,
    role: 'assistant',
    content: 'I will look.',
    createdAt: '2026-10-01T00:00:00Z',
    actions: [
      {
        id: 3,
        name: 'search_tasks',
        status: 'applied',
        resultContent: result,
        isAutoApplied: true,
        arguments: {},
        conversationMessageId: 1,
        createdAt: '2026-10-01T00:00:00Z',
      },
    ],
  };

  expect(formatPersistedAssistantContent(JSON.parse(JSON.stringify(message)))).toBe(result);
  expect(formatPersistedAssistantContent({ ...message, role: 'user' })).toBe('I will look.');
  expect(formatPersistedAssistantContent({ ...message, actions: [] })).toBe('I will look.');
});
