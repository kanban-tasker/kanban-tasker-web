import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { AuthBootstrapErrorPage } from '../../src/features/auth/AuthBootstrapErrorPage';
import { AuthBootstrapFailure } from '../../src/features/auth/authBootstrap';

it('offers a non-resetting retry for an unhandled callback', () => {
  render(<AuthBootstrapErrorPage error={new AuthBootstrapFailure('redirect', 'callback_unhandled')} />);

  expect(screen.getByRole('alert').textContent).toContain('Your sign-in could not be completed');
  expect(screen.getByRole('alert').textContent).toContain('KT-AUTH-CALLBACK');
  expect(screen.getByRole('button', { name: 'Try sign-in again' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Reset Microsoft/ })).toBeNull();
});

it('keeps the organization-approval explanation without provider details', () => {
  render(<AuthBootstrapErrorPage error={new Error('AADSTS650052: private-user private-tenant private-token')} />);

  expect(screen.getByRole('heading').textContent).toContain('organization needs to approve');
  expect(screen.getByRole('alert').textContent).toContain('AADSTS650052');
  expect(screen.getByRole('alert').textContent).not.toContain('private-');
});

it('never displays arbitrary exception messages or credentials', () => {
  render(<AuthBootstrapErrorPage error={new Error('private-token https://provider.example/?code=private-code')} />);

  expect(screen.getByRole('alert').textContent).toContain('KT-AUTH-START');
  expect(screen.getByRole('alert').textContent).not.toMatch(/private-|provider\.example/);
});
