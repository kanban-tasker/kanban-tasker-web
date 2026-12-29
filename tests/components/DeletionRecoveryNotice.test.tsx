import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DeletionRecoveryNotice } from '../../src/features/account/DeletionRecoveryNotice';
import type { useDeletionRecovery } from '../../src/features/account/useDeletionRecovery';

afterEach(() => vi.useRealTimers());

it('starts the retry countdown from the current time after an idle page and refreshed status', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-04T20:00:00Z'));
  const recovery: ReturnType<typeof useDeletionRecovery> = {
    operation: null,
    marker: null,
    error: 'Status check temporarily unavailable.',
    busy: false,
    appleReady: false, discoveryStatus: 'checked', retryDiscovery: vi.fn(),
    check: vi.fn(async () => {}),
    begin: vi.fn(async () => {}),
    authorizeApple: vi.fn(async () => {}),
    resume: vi.fn(async () => {}),
  };
  const view = render(<DeletionRecoveryNotice recovery={recovery} signedIn />);

  act(() => vi.advanceTimersByTime(19_000));
  recovery.marker = {
    accountKey: 'test-account',
    backend: 'http://localhost',
    operationId: 'deletion-operation',
    startedAt: Date.now(),
    retryAt: Date.now() + 5_000,
  };
  view.rerender(<DeletionRecoveryNotice recovery={recovery} signedIn />);
  expect(screen.getByRole('button', { name: 'Check status (5s)' })).toBeDefined();

  act(() => vi.advanceTimersByTime(1_000));
  expect(screen.getByRole('button', { name: 'Check status (4s)' })).toBeDefined();

  // A new status can arrive between clock ticks, including after a throttled tab resumes.
  vi.setSystemTime(Date.now() + 20_000);
  recovery.marker = { ...recovery.marker, retryAt: Date.now() + 5_000 };
  view.rerender(<DeletionRecoveryNotice recovery={recovery} signedIn />);
  expect(screen.getByRole('button', { name: 'Check status (5s)' })).toBeDefined();

  act(() => vi.advanceTimersByTime(5_000));
  expect((screen.getByRole('button', { name: 'Check status' }) as HTMLButtonElement).disabled).toBe(false);
});

it('shows automatic checking without a resetting countdown during pending deletion', () => {
  vi.useFakeTimers();
  const recovery: ReturnType<typeof useDeletionRecovery> = {
    operation: { operationId: 'operation', state: 'pending', deleted: false,
      failureCode: null, retryAfterSeconds: 5, statusReceipt: null },
    marker: { accountKey: 'account', backend: 'http://localhost', operationId: 'operation',
      startedAt: Date.now(), retryAt: Date.now() + 5_000 },
    error: '', busy: false, appleReady: false, discoveryStatus: 'checked', retryDiscovery: vi.fn(),
    check: vi.fn(async () => {}), begin: vi.fn(async () => {}),
    authorizeApple: vi.fn(async () => {}), resume: vi.fn(async () => {}),
  };
  const view = render(<DeletionRecoveryNotice recovery={recovery} signedIn />);
  expect((screen.getByRole('button', { name: 'Checking automatically…' }) as HTMLButtonElement).disabled).toBe(true);
  act(() => vi.advanceTimersByTime(5_000));
  recovery.busy = true;
  recovery.marker = { ...recovery.marker!, retryAt: Date.now() + 5_000 };
  view.rerender(<DeletionRecoveryNotice recovery={recovery} signedIn />);
  expect(screen.getByRole('button', { name: 'Checking automatically…' })).toBeDefined();
  expect(screen.queryByRole('button', { name: /Check status/ })).toBeNull();

  act(() => vi.advanceTimersByTime(60_000));
  recovery.busy = false;
  view.rerender(<DeletionRecoveryNotice recovery={recovery} signedIn />);
  expect((screen.getByRole('button', { name: 'Check status' }) as HTMLButtonElement).disabled).toBe(false);
});
