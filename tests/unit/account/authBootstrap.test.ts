import { AuthError, type AccountInfo, type AuthenticationResult, type IPublicClientApplication } from '@azure/msal-browser';
import { describe, expect, it, vi } from 'vitest';
import { AuthBootstrapFailure, bootstrapMicrosoftAuthentication,
  classifyAuthBootstrapFailure, hasMicrosoftRedirectResponse } from '../../../src/features/auth/authBootstrap';

const account: AccountInfo = {
  homeAccountId: 'synthetic-home', localAccountId: 'synthetic-local',
  environment: 'login.microsoftonline.com', tenantId: 'synthetic-tenant', username: 'fixture@example.test',
};

const result: AuthenticationResult = {
  authority: 'https://login.microsoftonline.com/common', uniqueId: 'synthetic-local',
  tenantId: 'synthetic-tenant', scopes: [], account, idToken: 'private-id-token',
  idTokenClaims: {}, accessToken: 'private-access-token', fromCache: false,
  expiresOn: null, tokenType: 'Bearer', correlationId: 'private-correlation',
};

function clientDouble() {
  return {
    initialize: vi.fn<IPublicClientApplication['initialize']>().mockResolvedValue(),
    handleRedirectPromise: vi.fn<IPublicClientApplication['handleRedirectPromise']>().mockResolvedValue(null),
    getActiveAccount: vi.fn<IPublicClientApplication['getActiveAccount']>().mockReturnValue(null),
    getAllAccounts: vi.fn<IPublicClientApplication['getAllAccounts']>().mockReturnValue([]),
    setActiveAccount: vi.fn<IPublicClientApplication['setActiveAccount']>(),
  };
}

describe('Microsoft authentication bootstrap', () => {
  it('waits for initialization and keeps a verified redirect account', async () => {
    const client = clientDouble();
    let initialize!: () => void;
    client.initialize.mockImplementation(() => new Promise<void>(resolve => { initialize = resolve; }));
    client.handleRedirectPromise.mockResolvedValue(result);
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const pending = bootstrapMicrosoftAuthentication(client, { pathname: '/', hash: '#code=synthetic' });
    expect(client.handleRedirectPromise).not.toHaveBeenCalled();
    initialize();
    await pending;

    expect(client.handleRedirectPromise).toHaveBeenCalledWith({ navigateToLoginRequestUrl: false });
    expect(client.setActiveAccount).toHaveBeenCalledExactlyOnceWith(account);
    expect(client.getAllAccounts).not.toHaveBeenCalled();
    expect(warning).not.toHaveBeenCalled();
  });

  it('rejects unmatched responses without choosing a cached account', async () => {
    const client = clientDouble();
    client.getAllAccounts.mockReturnValue([account]);
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await expect(bootstrapMicrosoftAuthentication(client, { pathname: '/', hash: '#code=private-code&state=private-state' }))
      .rejects.toMatchObject({ stage: 'redirect', reason: 'callback_unhandled', technicalCode: 'KT-AUTH-CALLBACK' });

    expect(client.setActiveAccount).not.toHaveBeenCalled();
    expect(client.getAllAccounts).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledExactlyOnceWith('Kanban Tasker sign-in bootstrap failed.', {
      event: 'auth_bootstrap_failed', stage: 'redirect', reason: 'callback_unhandled',
    });
    expect(JSON.stringify(warning.mock.calls)).not.toMatch(/private-|fixture@example/);
  });

  it('preserves ordinary cached-account selection without starting sign-in', async () => {
    const client = clientDouble();
    client.getAllAccounts.mockReturnValue([account]);

    await bootstrapMicrosoftAuthentication(client, { pathname: '/', hash: '' });

    expect(client.setActiveAccount).toHaveBeenCalledExactlyOnceWith(account);
  });

  it.each([
    { pathname: '/auth/callback', hash: '#code=apple-code' },
    { pathname: '/microsoft-todo', hash: '#error=integration-error' },
    { pathname: '/account', hash: '#account-billing' },
    { pathname: '/', hash: '#section' },
  ])('does not reinterpret another route or ordinary fragment: %j', async location => {
    const client = clientDouble();
    expect(hasMicrosoftRedirectResponse(location)).toBe(false);
    await bootstrapMicrosoftAuthentication(client, location);
    expect(client.setActiveAccount).not.toHaveBeenCalled();
  });

  it.each([
    ['initialization', 'initialize'],
    ['redirect', 'handleRedirectPromise'],
  ] as const)('sanitizes %s exceptions', async (stage, method) => {
    const client = clientDouble();
    client[method].mockRejectedValue(new Error('private-token https://provider.example/?code=private-code'));
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await expect(bootstrapMicrosoftAuthentication(client, { pathname: '/', hash: '' }))
      .rejects.toMatchObject({ stage, reason: 'unexpected' });

    expect(warning).toHaveBeenCalledExactlyOnceWith('Kanban Tasker sign-in bootstrap failed.', {
      event: 'auth_bootstrap_failed', stage, reason: 'unexpected',
    });
  });

  it('maps only known provider and SDK failures to safe categories', () => {
    expect(classifyAuthBootstrapFailure(new Error('AADSTS650052: private tenant detail'), 'redirect'))
      .toMatchObject({ reason: 'organization_approval_required', technicalCode: 'AADSTS650052' });
    expect(classifyAuthBootstrapFailure(new AuthError('state_mismatch', 'private state'), 'redirect'))
      .toMatchObject({ reason: 'state_invalid' });
    expect(classifyAuthBootstrapFailure(new AuthError('constructor', 'private message'), 'redirect'))
      .toMatchObject({ reason: 'unexpected', technicalCode: 'KT-AUTH-START' });
    expect(classifyAuthBootstrapFailure(new AuthError('private-token', 'private message'), 'redirect'))
      .toMatchObject({ reason: 'unexpected', technicalCode: 'KT-AUTH-START' });
  });

  it('retains the controlled callback failure category', () => {
    const failure = new AuthBootstrapFailure('redirect', 'callback_unhandled');
    expect(classifyAuthBootstrapFailure(failure, 'initialization')).toBe(failure);
    expect(new AuthBootstrapFailure('redirect', 'unexpected', 'private-provider-code').technicalCode)
      .toBe('KT-AUTH-START');
  });
});
