import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { McpConnectPage } from '../../src/features/auth/McpConnectPage';

const props = {
  apiBase: 'https://api.example',
  request: { handle: 'a'.repeat(43), expiresAt: Date.now() + 600_000 },
  account: 'fixture@example.test',
  developmentAuth: false,
  onContinue: vi.fn(),
  onCancel: vi.fn(),
};

it('offers review rather than approval and suppresses referrer disclosure', () => {
  render(<McpConnectPage {...props} />);

  const review = screen.getByRole('link', { name: 'Review connection' });
  expect(review.getAttribute('href')).toBe(`https://api.example/connect/authorize?kanban_request=${props.request.handle}`);
  expect(review.getAttribute('referrerpolicy')).toBe('no-referrer');
  expect(screen.getByText(/Signing in does not approve/)).toBeTruthy();
  expect(screen.getByRole('heading', { level: 1, name: 'Connect an app' })).toBeTruthy();
  expect(screen.getByText('fixture@example.test')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Return to Kanban' }));
  expect(props.onCancel).toHaveBeenCalledOnce();
});

it.each([null, { handle: 'a'.repeat(43), expiresAt: 1 }])('does not navigate with a missing or expired request', request => {
  render(<McpConnectPage {...props} request={request} />);

  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.getByRole('alert').textContent).toContain('Start a new connection');
});

it('never uses development authentication to resume a connection', () => {
  render(<McpConnectPage {...props} developmentAuth />);

  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.getByRole('alert').textContent).toContain('Development authentication');
});

it('does not expose request handles or create an approval action', () => {
  render(<McpConnectPage {...props} />);

  expect(screen.queryByText(props.request.handle)).toBeNull();
  expect(screen.queryByRole('button', { name: /approve/i })).toBeNull();
  const review = screen.getByRole('link', { name: 'Review connection' });
  review.addEventListener('click', event => event.preventDefault());
  fireEvent.click(review);
  expect(props.onContinue).toHaveBeenCalledOnce();
});
