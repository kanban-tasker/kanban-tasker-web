import { act, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ConnectedAppsSection } from '../../src/features/account/ConnectedAppsSection';
import { apiBaseUrl } from '../../src/services/kanbanApi';
import { apiDouble, deferred } from '../support/transport';

it('shows management only after the server confirms availability', async () => {
  const pending = deferred<boolean>();
  const available = vi.fn(() => pending.promise);
  render(<ConnectedAppsSection api={apiDouble({ isMcpConnectionManagementAvailable: available })} />);

  expect(screen.queryByRole('link')).toBeNull();
  await act(async () => pending.resolve(true));

  const link = screen.getByRole('link', { name: 'Manage connected apps' });
  expect(link.getAttribute('href')).toBe(`${apiBaseUrl}/mcp/connections`);
  expect(link.getAttribute('referrerpolicy')).toBe('no-referrer');
  expect(available).toHaveBeenCalledOnce();
  expect(available.mock.calls[0]).toEqual([expect.any(AbortSignal)]);
});

it.each(['disabled', 'request failure'] as const)('hides management for %s', async state => {
  const available = state === 'disabled' ? vi.fn(async () => false) : vi.fn(async () => { throw new Error('Unavailable'); });
  render(<ConnectedAppsSection api={apiDouble({ isMcpConnectionManagementAvailable: available })} />);

  await waitFor(() => expect(available).toHaveBeenCalledOnce());
  expect(screen.queryByRole('link')).toBeNull();
});

it('does not expose an old account approval while the next account is loading', async () => {
  const oldPending = deferred<boolean>();
  const oldApi = apiDouble({ isMcpConnectionManagementAvailable: () => oldPending.promise });
  const nextApi = apiDouble({ isMcpConnectionManagementAvailable: async () => false });
  const { rerender } = render(<ConnectedAppsSection api={oldApi} />);

  rerender(<ConnectedAppsSection api={nextApi} />);
  await act(async () => oldPending.resolve(true));

  expect(screen.queryByRole('link')).toBeNull();
});

it('hides an already visible old account link immediately on account change', async () => {
  const pending = deferred<boolean>();
  const { rerender } = render(<ConnectedAppsSection api={apiDouble({ isMcpConnectionManagementAvailable: async () => true })} />);
  await screen.findByRole('link', { name: 'Manage connected apps' });

  rerender(<ConnectedAppsSection api={apiDouble({ isMcpConnectionManagementAvailable: () => pending.promise })} />);

  expect(screen.queryByRole('link')).toBeNull();
  await act(async () => pending.resolve(false));
});
