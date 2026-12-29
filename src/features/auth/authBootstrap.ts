import { AuthError, type IPublicClientApplication } from '@azure/msal-browser';

type BootstrapClient = Pick<IPublicClientApplication,
  'initialize' | 'handleRedirectPromise' | 'getActiveAccount' | 'getAllAccounts' | 'setActiveAccount'>;

export type AuthBootstrapStage = 'initialization' | 'redirect' | 'account_selection';
export type AuthBootstrapReason = 'callback_unhandled' | 'organization_approval_required' |
  'provider_rejected' | 'state_invalid' | 'network_unavailable' | 'storage_unavailable' | 'unexpected';

const sdkFailureReasons: Readonly<Record<string, AuthBootstrapReason>> = {
  state_mismatch: 'state_invalid',
  no_state_in_hash: 'state_invalid',
  unable_to_parse_state: 'state_invalid',
  state_interaction_type_mismatch: 'state_invalid',
  no_token_request_cache_error: 'state_invalid',
  unable_to_parse_token_request_cache_error: 'state_invalid',
  no_network_connectivity: 'network_unavailable',
  post_request_failed: 'network_unavailable',
  get_request_failed: 'network_unavailable',
  timed_out: 'network_unavailable',
  database_unavailable: 'storage_unavailable',
  database_not_open: 'storage_unavailable',
};

export class AuthBootstrapFailure extends Error {
  readonly stage: AuthBootstrapStage;
  readonly reason: AuthBootstrapReason;
  readonly technicalCode: string;

  constructor(
    stage: AuthBootstrapStage,
    reason: AuthBootstrapReason,
    providerCode?: string,
  ) {
    super('Microsoft sign-in could not finish.');
    this.name = 'AuthBootstrapFailure';
    this.stage = stage;
    this.reason = reason;
    this.technicalCode = providerCode && /^AADSTS\d{4,8}$/.test(providerCode)
      ? providerCode : reason === 'callback_unhandled' ? 'KT-AUTH-CALLBACK' : 'KT-AUTH-START';
  }
}

export function hasMicrosoftRedirectResponse(location: Pick<Location, 'pathname' | 'hash'>): boolean {
  // Microsoft returns to the origin root. Apple/Google and integration callbacks
  // have their own routes and must remain outside this bootstrap guard.
  if (location.pathname !== '/') return false;

  const response = new URLSearchParams(location.hash.replace(/^#/, ''));
  return response.has('code') || response.has('error');
}

export function classifyAuthBootstrapFailure(error: unknown, stage: AuthBootstrapStage): AuthBootstrapFailure {
  if (error instanceof AuthBootstrapFailure) return error;

  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const providerCode = /\bAADSTS\d{4,8}\b/.exec(message)?.[0];
  if (providerCode) {
    return new AuthBootstrapFailure(stage,
      providerCode === 'AADSTS650052' ? 'organization_approval_required' : 'provider_rejected', providerCode);
  }

  const reason = error instanceof AuthError && Object.hasOwn(sdkFailureReasons, error.errorCode)
    ? sdkFailureReasons[error.errorCode] : undefined;
  return new AuthBootstrapFailure(stage, reason ?? 'unexpected');
}

export async function bootstrapMicrosoftAuthentication(
  client: BootstrapClient,
  location: Pick<Location, 'pathname' | 'hash'>,
): Promise<void> {
  const callbackPresent = hasMicrosoftRedirectResponse(location);
  let stage: AuthBootstrapStage = 'initialization';

  try {
    await client.initialize();
    stage = 'redirect';
    const result = await client.handleRedirectPromise({ navigateToLoginRequestUrl: false });

    // Never substitute a cached account for an unmatched authentication response.
    if (callbackPresent && !result?.account) {
      throw new AuthBootstrapFailure(stage, 'callback_unhandled');
    }

    stage = 'account_selection';
    if (result?.account) {
      client.setActiveAccount(result.account);
    } else if (!client.getActiveAccount()) {
      const [cachedAccount] = client.getAllAccounts();
      if (cachedAccount) client.setActiveAccount(cachedAccount);
    }
  } catch (error) {
    const failure = classifyAuthBootstrapFailure(error, stage);
    // Browser-console diagnostics only. Never pass the original exception,
    // response, URL, account or arbitrary provider error code to the logger.
    console.warn('Kanban Tasker sign-in bootstrap failed.', {
      event: 'auth_bootstrap_failed', stage: failure.stage, reason: failure.reason,
    });
    throw failure;
  }
}
