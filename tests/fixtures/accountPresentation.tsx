import { CssBaseline, ThemeProvider } from '@mui/material';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { createAppTheme } from '../../src/appTheme';
import { AccountPage } from '../../src/features/account/AccountPage';
import type { BillingSnapshot } from '../../src/features/billing/billingUi';
import type { BillingStatus } from '../../src/models/kanban';
import '../../src/styles.css';
import { apiDouble } from '../support/transport';

const mode = new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light';

document.documentElement.dataset.theme = mode;

const noop = async () => {};

window.accountFixture = { reads: 0, changes: [], mutations: [] } as Window['accountFixture'];

const snapshot: BillingSnapshot & { status: BillingStatus } = {
  status: {
    productCode: 'kanban_tasker',
    accountId: 'synthetic',
    cancelAtPeriodEnd: false,
    planCode: 'free',
    subscriptionStatus: 'none',
    managementMode: 'checkout',
    accessSource: 'free',
  },
  entitlements: {
    productCode: 'kanban_tasker',
    accountId: 'synthetic',
    subscriptionStatus: 'none',
    features: { workspace_access: true, max_boards: 3, max_tasks: 75, ai_assistant: false },
  },
  plans: [
    {
      planCode: 'free',
      displayName: 'Free Cloud',
      billingInterval: 'none',
      features: { max_boards: 3, max_tasks: 75 },
    },
    {
      planCode: 'personal_monthly',
      displayName: 'Personal Monthly',
      billingInterval: 'month',
      unitAmount: 799,
      currency: 'USD',
      checkoutAvailable: true,
    },
  ],
  usageSummary: null,
  aiCredits: {
    aiEnabled: false,
    monthlyIncludedRemaining: 0,
    bonusRemaining: 0,
    otherRemaining: 0,
    totalRemaining: 500,
    purchasedRemaining: 500,
    monthlyIncludedAmount: 0,
    used: 10,
    reserved: 0,
  },
  storageUsage: {
    availableBytes: 0,
    attachmentsEnabled: false,
    usedBytes: 0,
    reservedBytes: 0,
    limitBytes: 0,
    percentUsed: 0,
  },
};

const billingState = new URLSearchParams(location.search).get('billingState');

if (new URLSearchParams(location.search).get('creditOffers') === 'true') {
  snapshot.entitlements!.features.ai_assistant = true;
  snapshot.aiCredits!.aiEnabled = true;
  snapshot.plans!.push({
    planCode: 'ai_credits_500',
    displayName: '500 AI credits',
    billingInterval: 'once',
    unitAmount: 499,
    currency: 'USD',
    checkoutAvailable: true,
    features: { 'usage.ai_credits.topup': 500 },
  });
}

if (billingState && ['paid', 'trial', 'canceling', 'past-due', 'blocked-cancel'].includes(billingState)) {
  snapshot.status = {
    ...snapshot.status,
    planCode: 'personal_monthly',
    subscriptionStatus: billingState === 'trial' ? 'trialing' : billingState === 'past-due' ? 'past_due' : 'active',
    provider: 'stripe',
    managementMode: 'portal',
    accessSource: 'provider_subscription',
    currentPeriodEnd: '2099-01-26T12:00:00Z',
    cancelAtPeriodEnd: billingState === 'canceling' || billingState === 'blocked-cancel',
  };
  if (billingState === 'blocked-cancel') snapshot.entitlements!.features.workspace_access = false;
} else if (billingState && ['stale-cancel', 'stale-renewal', 'past-due-free', 'unpaid-free', 'store-free', 'trial-free'].includes(billingState)) {
  snapshot.status = {
    ...snapshot.status,
    planCode: 'personal_monthly',
    subscriptionStatus: billingState === 'past-due-free' ? 'past_due'
      : billingState === 'unpaid-free' ? 'unpaid'
      : billingState === 'trial-free' ? 'trialing' : 'active',
    provider: billingState === 'store-free' ? 'google_play' : 'stripe',
    managementMode: billingState === 'store-free' ? 'play_store' : 'portal',
    accessSource: billingState === 'stale-renewal' ? 'free' : 'provider_subscription',
    currentPeriodEnd: '2099-01-26T12:00:00Z',
    cancelAtPeriodEnd: billingState !== 'stale-renewal',
  };
  if (billingState !== 'stale-renewal') snapshot.entitlements!.planCode = 'free';
} else if (billingState === 'lapsed-free') {
  snapshot.status.subscriptionStatus = 'canceled';
} else if (billingState === 'unknown') {
  snapshot.status = {
    ...snapshot.status,
    planCode: 'free',
    subscriptionStatus: 'unknown',
    managementMode: 'checkout',
  };
} else if (billingState === 'complimentary') {
  snapshot.status = {
    ...snapshot.status,
    planCode: 'personal_monthly',
    subscriptionStatus: 'active',
    managementMode: 'complimentary',
    accessSource: 'complimentary',
  };
}

const store = new URLSearchParams(location.search).get('store');
if (store === 'apple' || store === 'google_play') {
  snapshot.status.provider = store;
  snapshot.status.managementMode = store === 'google_play' ? 'play_store' : 'app_store';
}

if (new URLSearchParams(location.search).get('catalog') === 'studio') {
  snapshot.billingEnabled = billingState !== 'disabled';
  snapshot.plans = [
    { planCode: 'free', displayName: 'Preview', billingInterval: 'free', features: { max_tasks: 2 } },
    {
      planCode: 'club', displayName: 'Club', billingInterval: 'month', currency: 'USD', unitAmount: 300,
      features: { max_tasks: 22 }, checkoutAvailable: false, checkoutUnavailableReason: 'Contact the operator.',
    },
    {
      planCode: 'studio_yearly', displayName: 'Studio', billingInterval: 'year', unitAmount: 7200, currency: 'USD',
      entitlements: { max_boards: null, max_tasks: 44, max_lists: 0, max_list_items: -1, 'attachments.storage_bytes': 1048576 },
      checkoutAvailable: true,
    },
    { planCode: 'other', billingInterval: 'one_time', displayName: 'One-off product', checkoutAvailable: true },
  ];
  if (billingState === 'paid' || billingState === 'complimentary') {
    snapshot.status.planCode = 'studio_yearly';
    snapshot.entitlements!.planCode = 'studio_yearly';
    snapshot.entitlements!.features.max_boards = null;
    snapshot.entitlements!.features.max_tasks = -1;
  }
  if (billingState === 'disabled') snapshot.status.subscriptionStatus = 'disabled';
}

const api = apiDouble({
  checkoutOwner: 'fixture-account',
  createBillingCheckout: async planCode => {
    if (new URLSearchParams(location.search).get('catalog') !== 'studio') throw new Error('Unexpected billing checkout');
    window.accountFixture.mutations.push('checkout:' + planCode);
    return { checkoutUrl: '#synthetic-checkout' };
  },
  isMcpConnectionManagementAvailable: async () => new URLSearchParams(location.search).get('connectedApps') === 'true',
  getAiAvailability: async () => {
    const reason = new URLSearchParams(location.search).get('region');
    return { available: !reason, reason, policyVersion: 'synthetic-test' };
  },
  getBillingOverview: async (refresh) => {
    window.accountFixture.reads++;

    if (refresh && billingState === 'stale-cancel') {
      return {
        ...snapshot,
        entitlements: snapshot.entitlements!,
        storageUsage: snapshot.storageUsage!,
        status: {
          productCode: snapshot.status.productCode,
          accountId: snapshot.status.accountId,
          subscriptionStatus: 'canceled',
          planCode: 'free',
          accessSource: 'free',
          managementMode: 'checkout',
          cancelAtPeriodEnd: false,
        },
      };
    }

    return {
      ...snapshot,
      entitlements: snapshot.entitlements!,
      storageUsage: snapshot.storageUsage!,
    };
  },
  getNotificationPushConfig: async () => ({
    webPushEnabled: false,
    webPushReady: false,
    webPushPublicKey: '',
    serviceWorkerPath: '/push-sw.js',
    apnsEnabled: false,
  }),
  getNotificationPreferences: async () => ({ dueRemindersPushEnabled: true }),
  getNotificationPushEndpoints: async () => [],
  getFeedbackConfig: async () => ({ enabled: true, attachmentsEnabled: false }),
  getAccountDeletionSummary: async () => ({
    workspaceCount: 1,
    boardCount: 1,
    taskCount: 2,
    listCount: 1,
    retainedData: [],
    confirmationText: 'DELETE',
  }),
});

createRoot(document.getElementById('root')!).render(
  <ThemeProvider theme={createAppTheme(mode)}>
    <CssBaseline />
    <MemoryRouter>
      <AccountPage
        accountName="presentation-review@example.test"
        api={api}
        agendaAllWorkspaces={false}
        authError=""
        checkoutSearch=""
        initialSnapshot={snapshot}
        kanbanUser={{
          displayName: 'Fixture user',
          billingEmail: 'presentation-review@example.test',
          billingDisplayName: 'Fixture user',
          id: 1,
          currentIdentityId: 1,
          email: 'presentation-review@example.test',
          identities: [
            {
              id: 1,
              provider: 'microsoft',
              issuer: 'fixture',
              subject: 'fixture',
              tenantId: 'fixture',
              displayName: 'Fixture user',
              emailVerified: true,
              createdAt: '2026-10-01T00:00:00Z',
              lastUsedAt: '2026-10-01T00:00:00Z',
              email: 'presentation-review@example.test',
            },
          ],
        }}
        onAgendaAllWorkspacesChanged={(value) => window.accountFixture.changes.push(value)}
        onBillingChanged={noop}
        onBillingContactChanged={noop}
        onDeleteAccount={async () => {
          window.accountFixture.mutations.push('delete');
        }}
        onAuthorizeDeletion={async () => {
          window.accountFixture.mutations.push('authorize-deletion');
        }}
        deletionAppleReady={false}
        onLinkApple={noop}
        getGoogleLinkChallenge={async () => {
          throw new Error('Linking is outside this presentation fixture');
        }}
        onLinkGoogleCredential={noop}
        onGoogleReauthorizeAndUnlink={noop}
        onLinkMicrosoft={async () => null}
        onUnlinkIdentity={noop}
        onSignInAgain={noop}
        onSignOut={() => window.accountFixture.mutations.push('signout')}
      />
    </MemoryRouter>
  </ThemeProvider>,
);
