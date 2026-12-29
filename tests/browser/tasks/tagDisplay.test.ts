import assert from 'node:assert/strict';
import { test, type Route } from '../../support/playwright';

test('real transport and chips publish inline colors without display requests across moves and owners', async ({
  context,
  page,
  vite,
  origin,
}) => {
  const html = await vite.transformIndexHtml(
    '/',
    '<html><body><div id="root"></div><script type="module" src="/tests/fixtures/tagDisplay.tsx"></script></body></html>',
  );

  await context.addInitScript((origin) => {
    window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: origin };
  }, origin);

  const requests: string[] = [];

  const task = (workspaceId: number, created = false) => ({
    id: created ? 100 : 99,
    boardId: 22,
    title: created ? 'Created tag task' : 'Inline task',
    tags: created ? 'New' : 'Exact,Unknown',
    category: 'Open',
    positionKey: 1,
    description: '',
    descriptionPreview: '',
    priority: 'None',
    colorKey: 'None',
    isArchived: false,
    stepCount: 0,
    completedStepCount: 0,
    tagDisplay: [
      {
        workspaceId,
        rawName: created ? 'New' : 'Exact',
        tagId: 3,
        name: created ? 'NEW' : workspaceId === 1 ? 'EXACT' : 'Exact two',
        colorHex: workspaceId === 1 ? '#123456' : '#abcdef',
      },
      ...(created
        ? []
        : [{ workspaceId, rawName: 'Unknown', tagId: null, name: 'Unknown', colorHex: null }]),
    ],
  });

  let created = false;
  let allowSelection = false;
  let selectedColor: string | null = '#fedcba';
  let selectedName = 'Recovered label';
  let legacy = false;

  await context.route('**/*', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (url.origin !== origin) return route.abort();

    if (request.resourceType() === 'document')
      return route.fulfill({ contentType: 'text/html', body: html });

    if (!url.pathname.startsWith('/api/')) return route.continue();

    requests.push(`${request.method()} ${url.pathname}`);

    const workspaceId = Number(url.pathname.match(/workspaces\/(\d+)/)?.[1]);

    if (url.pathname.endsWith('/capabilities'))
      return route.fulfill({
        json: {
          version: 1,
          defaultPageSize: 50,
          maxPageSize: 100,
          collections: ['tags', 'tag-catalog-anchors'],
        },
      });

    if (url.pathname.endsWith('/tags/selection')) {
      if (!allowSelection)
        return route.fulfill({ status: 403, json: { message: 'Denied access for acceptance' } });

      const tags = request.postDataJSON().tags.split(',');

      return route.fulfill({
        json: {
          collectionVersion: 'v2',
          items: tags.map((name: string) => ({
            name,
            selected:
              selectedColor === null
                ? null
                : { id: 3, workspaceId, name: selectedName, colorHex: selectedColor },
          })),
        },
      });
    }

    if (url.pathname.endsWith('/move'))
      return route.fulfill({ json: { task: task(workspaceId, created), affectedTasks: [] } });

    if (request.method() === 'POST' && url.pathname.endsWith('/tasks')) {
      created = true;

      return route.fulfill({ json: task(workspaceId, true) });
    }

    if (request.method() === 'GET' && url.pathname.endsWith('/tasks')) {
      const { tagDisplay, ...row } = task(workspaceId);

      return route.fulfill({
        json: {
          items: [row, { ...row, id: 101 }],
          ...(legacy ? {} : { tagDisplay }),
          nextCursor: null,
          collectionVersion: 'v1',
          totalCount: 2,
        },
      });
    }

    return route.fulfill({ status: 500, json: { message: 'Unexpected display lookup' } });
  });

  const errors: string[] = [];

  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 30_000 });

  const chip = page.locator('.tag-display-card .kt-tags span').first();
  const listChip = page.locator('.tag-display-list .task-row-tag .MuiChip-label').first();

  const expectLabel = async (label: string) => {
    await chip.filter({ hasText: new RegExp(`^${label}$`) }).waitFor();
    await listChip.filter({ hasText: new RegExp(`^${label}$`) }).waitFor();
  };

  const expectColor = async (color: string) => {
    await page.waitForFunction(
      (color) =>
        ['.tag-display-card .kt-tags span', '.tag-display-list .task-row-tag'].every(
          (selector) =>
            (
              document.querySelector<HTMLElement>(selector) as HTMLElement | null
            )?.style.getPropertyValue('--tag-bg') === color,
        ),
      color,
    );

    assert.notEqual(await chip.getAttribute('aria-busy'), 'true');
  };

  await expectColor('#123456');
  await expectLabel('EXACT');

  assert.equal(
    await page.getByLabel('Raw task tags', { exact: true }).textContent(),
    'Exact,Unknown',
  );

  assert.equal(
    await page.locator('.tag-display-card .kt-tags span').nth(1).textContent(),
    'Unknown',
  );

  await page.getByLabel('Completed loads').filter({ hasText: /^1$/ }).waitFor();

  for (let move = 0; move < 8; move++) {
    await page.getByRole('button', { name: 'Move', exact: true }).click();
    await page
      .getByLabel('Completed moves')
      .filter({ hasText: new RegExp(`^${move + 1}$`) })
      .waitFor();
    await expectColor('#123456');
    await expectLabel('EXACT');
  }

  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.locator('.tag-display-card').getByText('Created tag task', { exact: true }).waitFor();
  await expectColor('#123456');
  await expectLabel('NEW');

  assert.equal(await page.getByLabel('Raw task tags', { exact: true }).textContent(), 'New');

  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await page.getByLabel('Completed moves').filter({ hasText: /^9$/ }).waitFor();
  await expectColor('#123456');
  await expectLabel('NEW');
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  await page.getByLabel('Completed loads').filter({ hasText: /^2$/ }).waitFor();
  await expectColor('#abcdef');
  await expectLabel('Exact two');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByLabel('Completed loads').filter({ hasText: /^3$/ }).waitFor();
  await expectColor('#abcdef');
  await expectLabel('Exact two');

  assert.deepEqual(errors, []);
  assert.equal(await page.getByRole('alert').count(), 0);
  assert.equal(requests.filter((path) => path.includes('/tags')).length, 0);
  assert.equal(requests.filter((path) => path.endsWith('/move')).length, 9);

  await page.getByRole('button', { name: 'Retire authority', exact: true }).click();
  await page.getByRole('alert').waitFor();
  await page.waitForFunction(
    () =>
      document
        .querySelector<HTMLElement>('.tag-display-card .kt-tags span')
        ?.style.getPropertyValue('--tag-bg') !== '#abcdef',
  );

  assert.notEqual(await chip.getAttribute('aria-busy'), 'true');

  await expectLabel('Exact');

  await page.getByRole('button', { name: 'Retry tag colors', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'Denied access for acceptance' }).waitFor();

  assert.notEqual(
    await chip.evaluate((element) => (element as HTMLElement).style.getPropertyValue('--tag-bg')),
    '#abcdef',
  );

  allowSelection = true;
  await page.getByRole('button', { name: 'Retry tag colors', exact: true }).click();
  await page.getByRole('alert').waitFor({ state: 'hidden' });
  await expectColor('#fedcba');
  await expectLabel('Recovered label');

  const retainedChip = page.locator('.tag-display-retained .kt-tags span').first();

  await page.getByRole('button', { name: 'Toggle retained card', exact: true }).click();
  await retainedChip.waitFor();

  assert.equal(
    await retainedChip.evaluate((element) =>
      (element as HTMLElement).style.getPropertyValue('--tag-bg'),
    ),
    '#fedcba',
  );

  assert.equal(await retainedChip.textContent(), 'Recovered label');

  await page.getByRole('button', { name: 'Toggle retained card', exact: true }).click();
  await retainedChip.waitFor({ state: 'detached' });

  await page.getByRole('button', { name: 'Toggle overlay', exact: true }).click();

  const overlayChip = page.locator('.tag-display-overlay .kt-tags span').first();

  await overlayChip.waitFor();

  assert.equal(
    await overlayChip.evaluate((element) =>
      (element as HTMLElement).style.getPropertyValue('--tag-bg'),
    ),
    '#fedcba',
  );

  assert.equal(await overlayChip.textContent(), 'Recovered label');

  await page.getByRole('button', { name: 'Toggle overlay', exact: true }).click();
  await overlayChip.waitFor({ state: 'detached' });

  await page.getByRole('button', { name: 'Remount card', exact: true }).click();
  await page.getByLabel('Card mount').filter({ hasText: /^1$/ }).waitFor();

  assert.notEqual(
    await chip.evaluate((element) => (element as HTMLElement).style.getPropertyValue('--tag-bg')),
    '#abcdef',
  );

  await expectColor('#fedcba');
  await expectLabel('Recovered label');

  selectedColor = null;
  await page.getByRole('button', { name: 'Retire authority', exact: true }).click();
  await page.getByRole('alert').waitFor();
  await page.getByRole('button', { name: 'Retry tag colors', exact: true }).click();
  await page.getByRole('alert').waitFor({ state: 'hidden' });

  const unresolved = await chip.evaluate((element) =>
    (element as HTMLElement).style.getPropertyValue('--tag-bg'),
  );

  assert.notEqual(unresolved, '#abcdef');
  assert.notEqual(unresolved, '#fedcba');

  await expectLabel('Exact');

  await page.getByRole('button', { name: 'Toggle retained card', exact: true }).click();
  await retainedChip.waitFor();

  const retainedUnresolved = await retainedChip.evaluate((element) =>
    (element as HTMLElement).style.getPropertyValue('--tag-bg'),
  );

  assert.notEqual(retainedUnresolved, '#abcdef');
  assert.notEqual(retainedUnresolved, '#fedcba');

  await page.getByRole('button', { name: 'Toggle retained card', exact: true }).click();
  await retainedChip.waitFor({ state: 'detached' });

  await page.getByRole('button', { name: 'Toggle overlay', exact: true }).click();
  await overlayChip.waitFor();

  const overlayUnresolved = await overlayChip.evaluate((element) =>
    (element as HTMLElement).style.getPropertyValue('--tag-bg'),
  );

  assert.notEqual(overlayUnresolved, '#abcdef');
  assert.notEqual(overlayUnresolved, '#fedcba');

  await page.getByRole('button', { name: 'Toggle overlay', exact: true }).click();
  await overlayChip.waitFor({ state: 'detached' });

  await page.getByRole('button', { name: 'Remount card', exact: true }).click();
  await page.getByLabel('Card mount').filter({ hasText: /^2$/ }).waitFor();

  assert.notEqual(
    await chip.evaluate((element) => (element as HTMLElement).style.getPropertyValue('--tag-bg')),
    '#abcdef',
  );

  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByLabel('Completed loads').filter({ hasText: /^4$/ }).waitFor();
  await expectColor('#abcdef');
  await expectLabel('Exact two');

  assert.equal(
    requests.filter((path) => path.endsWith('/tags/selection')).length,
    3,
    'Three explicit retries coalesce card/list ownership; retained list chips avoid redundant remount lookups',
  );

  legacy = true;
  selectedName = 'Legacy label';
  selectedColor = '#fedcba';
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByLabel('Completed loads').filter({ hasText: /^5$/ }).waitFor();
  await expectColor('#fedcba');
  await expectLabel('Legacy label');

  assert.equal(
    await page.getByLabel('Raw task tags', { exact: true }).textContent(),
    'Exact,Unknown',
  );

  assert.deepEqual(errors, []);
});
