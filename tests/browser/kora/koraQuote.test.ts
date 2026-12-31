import { expect, test } from '../../support/playwright';

test('Kora estimates trim trailing fractional zeroes while preserving significant digits', async ({
  context, page, vite, origin,
}) => {
  const html = await vite.transformIndexHtml('/estimate',
    '<!doctype html><div id="root"></div><script type="module" src="/tests/fixtures/koraPaging.tsx"></script>');
  await context.addInitScript(value => {
    window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: value };
  }, origin);
  let estimates = 0;
  await context.route('**/*', async route => {
    const request = route.request();
    const { origin: source, pathname } = new URL(request.url());
    if (source !== origin) return route.abort();
    if (request.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
    if (!pathname.startsWith('/api/')) return route.continue();
    if (pathname === '/api/v1/billing/usage/ai-chat/quote') {
      estimates++;
      return route.fulfill({ json: {
        allowed: false, estimatedQuantity: 3, availableQuantity: 0, insufficientQuantity: 3,
        breakdown: {
          baseCredits: 1, freshInputTokens: 4, cachedInputTokens: 5, cachedInputWeight: 0.5,
          estimatedOutputTokens: 20, outputTokenWeight: 1.999, weightedTokens: 47,
          weightedTokenUnit: 25, variableCredits: 2,
        },
      } });
    }
    expect(request.method()).toBe('GET');
    if (pathname.endsWith('/ai/availability'))
      return route.fulfill({ json: { available: true, reason: null, policyVersion: 'test' } });
    if (pathname.endsWith('/paging/capabilities')) return route.fulfill({ json: {
      version: 1, defaultPageSize: 50, maxPageSize: 100,
      collections: ['ai-workspace-context', 'ai-conversations', 'ai-conversation-anchors', 'ai-conversation-before-anchors'],
    } });
    if (pathname.endsWith('/ai/conversations'))
      return route.fulfill({ json: { items: [], nextCursor: null, collectionVersion: '1', totalCount: 0 } });
    if (pathname.endsWith('/ai/workspace-context')) return route.fulfill({ json: {
      workspaceId: 1, workspaceName: 'Fixture', profile: 'web-v1', collectionVersion: '1',
      activeTaskCount: 0, boards: [], tasks: [],
    } });
    throw new Error('Unexpected request ' + pathname);
  });
  await page.goto(origin + '/estimate?plan=personal');
  await page.getByRole('textbox', { name: 'Ask Kora' }).fill('Estimate only');
  await page.getByRole('button', { name: 'Estimate cost' }).click();
  const costs = page.getByLabel('Credit estimate breakdown');
  await expect(costs.getByText('5 x 0.5', { exact: true })).toBeVisible();
  await expect(costs.getByText('20 x 2', { exact: true })).toBeVisible();
  expect(estimates).toBe(1);
});
