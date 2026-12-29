import { appSessionHtml, emptyCollection, installAppSession } from '../../support/appSession';
import { expect, test, type Route } from '../../support/playwright';
import { deferred } from '../../support/transport';

const pageOf = <T>(...items: T[]) => ({ ...emptyCollection, items, totalCount: items.length });
const capabilities = {
  version: 1, defaultPageSize: 50, maxPageSize: 100,
  collections: ['workspaces', 'workspace-anchors', 'workspace-before-anchors',
    'boards', 'tasks', 'tags', 'lists', 'configured-columns', 'effective-board-columns',
    'ai-conversations', 'ai-messages', 'ai-conversation-anchors', 'ai-conversation-before-anchors',
    'ai-message-anchors', 'ai-message-before-anchors', 'ai-pending-actions', 'ai-pending-action-anchors',
    'ai-pending-action-before-anchors', 'ai-workspace-context', 'ai-exchanges'],
};
const disabled = (ai: boolean) => ({
  billingEnabled: false, status: { subscriptionStatus: 'disabled', managementMode: 'disabled' },
  entitlements: { features: { workspace_access: true, ai_assistant: ai } }, plans: [],
});
const metered = {
  billingEnabled: true,
  status: { productCode: 'fixture', accountId: '1', subscriptionStatus: 'none', planCode: 'free',
    managementMode: 'checkout', accessSource: 'free', cancelAtPeriodEnd: false },
  entitlements: { productCode: 'fixture', accountId: '1', planCode: 'free', subscriptionStatus: 'none',
    features: { workspace_access: true, ai_assistant: false } },
  plans: [{ planCode: 'free', displayName: 'Trial', billingInterval: 'none' },
    { planCode: 'studio', displayName: 'Studio', billingInterval: 'month', unitAmount: 500, currency: 'USD', checkoutAvailable: true }],
};
const respond = (json: unknown) => (route: Route) => route.fulfill({ json });
const conversation = { id: 55, workspaceId: 6, title: 'Historic chat', updatedAt: '2025-01-01T00:00:00Z' };
const historicReply = {
  id: 101, conversationId: 55, createdAt: conversation.updatedAt,
  role: 'assistant', content: 'Synthetic reply', actions: [], chargedCredits: 9,
};

for (const mode of ['oidc', 'direct'] as const) {
  test(mode + ' holds Kora, ignores credit returns and retains history without payments', async ({ page, context, vite, origin }) => {
    const gate = deferred<void>();
    let overviewReads = 0;
    let sends = 0;
    const history: unknown[] = [historicReply];
    const unexpected = await installAppSession(context, origin, await vite.transformIndexHtml('/', appSessionHtml), {
      '/api/v1/paging/capabilities': respond(capabilities),
      '/api/v1/billing/overview': async route => {
        overviewReads++;
        await gate.promise;
        await route.fulfill({ json: disabled(true) });
      },
      '/api/v1/workspaces/6/ai/conversations': respond(pageOf(conversation)),
      '/api/v1/workspaces/6/ai/conversations/55/messages': route => route.fulfill({ json: pageOf(...history) }),
      '/api/v1/workspaces/6/ai/workspace-context': respond({ workspaceId: 6, workspaceName: 'Fixture workspace',
        profile: 'web-v1', collectionVersion: '1', activeTaskCount: 0, boards: [], tasks: [] }),
      '/api/v1/workspaces/6/ai/conversations/55/messages/send': async route => {
        const { clientMessageId, content } = route.request().postDataJSON();
        const common = { clientMessageId, conversationId: 55, createdAt: conversation.updatedAt, actions: [] };
        const userMessage = { ...common, id: 102, role: 'user', content };
        const assistantMessage = { ...common, id: 103, role: 'assistant', content: 'Independent result' };
        // Sending refreshes the newest page. The fixture must persist the pair.
        history.unshift(assistantMessage, userMessage);
        sends++;
        await route.fulfill({ json: { conversation, userMessage, assistantMessage } });
      },
      '/api/v1/workspaces/6/ai/conversations/55/pending-actions': respond(emptyCollection),
    }, mode);
    await page.goto(origin + '/ai?checkout=success&kind=topup&provider=stripe&session_id=fixture');
    await expect.poll(() => overviewReads).toBeGreaterThan(0);
    await expect(page.locator('.ai-credits-card, button[data-page="ai"]')).toHaveCount(0);
    gate.resolve();
    await page.getByText('Historic chat', { exact: true }).first().click();
    await expect(page.getByText('Synthetic reply', { exact: true })).toBeVisible();
    await page.getByRole('textbox', { name: 'Ask Kora' }).fill('New request');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('Independent result', { exact: true })).toBeVisible();
    await expect(page.locator('body')).not.toContainText(/credits|estimate cost|checkout|stripe/i);
    // Reload replays the stored return and must still leave it unconfirmed.
    await page.reload();
    await expect(page.getByText('Historic chat', { exact: true }).first()).toBeVisible();
    expect(sends).toBe(1);
    expect(unexpected).toEqual([]);
  });

  test(mode + ' cannot buy from a cached plan while Account is rechecking the installation', async ({ page, context, vite, origin }) => {
    const gate = deferred<void>();
    let overviewReads = 0;
    const unexpected = await installAppSession(context, origin, await vite.transformIndexHtml('/', appSessionHtml), {
      '/api/v1/billing/overview': async route => {
        if (++overviewReads === 1) return route.fulfill({ json: metered });
        await gate.promise;
        await route.fulfill({ json: disabled(false) });
      },
    }, mode);
    await page.goto(origin + '/boards');
    await expect(page.getByText('Fixture workspace', { exact: true }).first()).toBeAttached();
    await page.locator('button[data-page="account"]').first().click();
    await expect.poll(() => overviewReads).toBeGreaterThan(1);
    await expect(page.locator('#account-billing')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Subscribe to/ })).toHaveCount(0);
    gate.resolve();
    await expect(page.locator('button[data-page="ai"]')).toHaveCount(0);
    await expect(page.locator('#account-billing')).toHaveCount(0);
    expect(unexpected).toEqual([]);
  });
}

test('workspace reads wait for access and independent limits never advertise a purchase', async ({ page, context, vite, origin }) => {
  const gate = deferred<void>();
  let checking = false;
  let reads = 0;
  const unexpected = await installAppSession(context, origin, await vite.transformIndexHtml('/', appSessionHtml), {
    '/api/v1/paging/capabilities': respond(capabilities),
    '/api/v1/billing/overview': async route => {
      checking = true;
      await gate.promise;
      await route.fulfill({ json: disabled(false) });
    },
    '/api/v1/workspaces': async route => {
      if (route.request().method() === 'POST') {
        return route.fulfill({ status: 402, json: { error: 'Your current plan allows one workspace.', feature: 'max_workspaces' } });
      }
      reads++;
      const archived = new URL(route.request().url()).searchParams.get('archive') === 'archived';
      return route.fulfill({ json: pageOf(archived
        ? { id: 9, name: 'Archived Fixture', role: 'Owner', archivedAt: '2025-01-01T00:00:00Z' }
        : { id: 6, name: 'Fixture workspace', role: 'Owner', isArchived: false }) });
    },
    '/api/v1/workspaces/9/deletion-impact': respond({ memberCount: 1, boardCount: 0, taskCount: 0, listCount: 0,
      listItemCount: 0, attachmentCount: 0, attachmentBytes: 0, aiConversationCount: 0, reminderCount: 0 }),
  }, 'direct');
  await page.goto(origin + '/workspaces');
  await expect.poll(() => checking).toBe(true);
  expect(reads).toBe(0);
  gate.resolve();
  await page.getByRole('button', { name: 'New workspace' }).click();
  await page.getByRole('textbox', { name: 'Workspace name' }).fill('Synthetic workspace');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('workspace limit');
  await expect(dialog).not.toContainText(/your current plan|upgrade|subscribe/i);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('tab', { name: /Archived/ }).click();
  await page.getByRole('button', { name: 'More actions for Archived Fixture' }).click();
  await page.getByRole('menuitem', { name: 'Delete permanently' }).click();
  await expect(dialog).toContainText('Feedback is detached');
  await expect(dialog).not.toContainText('Billing history');
  expect(unexpected).toEqual([]);
});

test('a server without an assistant entitlement never opens Kora on a credit return', async ({ page, context, vite, origin }) => {
  const unexpected = await installAppSession(context, origin, await vite.transformIndexHtml('/', appSessionHtml), {
    '/api/v1/billing/overview': respond({ ...disabled(false), entitlements: { features: { workspace_access: true } } }),
  }, 'oidc');
  await page.goto(origin + '/ai?checkout=success&provider=stripe&kind=topup&session_id=fixture');
  await expect(page.getByText('AI is disabled by your server administrator.')).toBeVisible();
  await expect(page.locator('.ai-credits-card, button[data-page="ai"]')).toHaveCount(0);
  expect(unexpected).toEqual([]);
});

for (const mode of ['direct', 'providers'] as const) {
  test(mode + ' confirms an authorized top-up once after access and reconciles credits', async ({ page, context, vite, origin }) => {
    const gate = deferred<void>();
    let overviewReads = 0;
    let confirmations = 0;
    const unexpected = await installAppSession(context, origin, await vite.transformIndexHtml('/', appSessionHtml), {
      '/api/v1/paging/capabilities': respond(capabilities),
      '/api/v1/billing/overview': async route => {
        overviewReads++;
        await gate.promise;
        await route.fulfill({ json: { ...metered,
          entitlements: { ...metered.entitlements, features: { workspace_access: true, ai_assistant: true } },
        } });
      },
      '/api/v1/workspaces/6/ai/conversations': respond(emptyCollection),
      '/api/v1/billing/checkout/finalize': async route => {
        confirmations++;
        expect(route.request().postDataJSON()).toEqual({ provider: 'stripe', providerSessionId: 'fixture' });
        await route.fulfill({ json: { fulfilled: true, checkoutMode: 'payment',
          creditGrant: { grantType: 'purchased_topup', creditsGranted: 100 } } });
      },
    }, mode);
    await page.goto(origin + '/ai?checkout=success&provider=stripe&kind=topup&session_id=fixture');
    await expect.poll(() => overviewReads).toBeGreaterThan(0);
    expect(confirmations).toBe(0);
    gate.resolve();
    await expect.poll(() => confirmations).toBe(1);
    await expect.poll(() => overviewReads).toBeGreaterThan(1);
    await expect(page.locator('.ai-credits-card')).toBeVisible();
    await page.reload();
    await expect(page.locator('.ai-credits-card')).toBeVisible();
    expect(confirmations).toBe(1);
    expect(unexpected).toEqual([]);
  });
}
