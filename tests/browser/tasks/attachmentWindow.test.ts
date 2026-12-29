import assert from 'node:assert/strict';

import { test, type Route } from '../../support/playwright';

for (const width of [390, 1280]) {
  test(`attachment window @scale (${width})`, async ({ context, page, vite, origin }) => {
    test.setTimeout(900_000);

    const html = await vite.transformIndexHtml(
      '/',
      '<!doctype html><html><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/tests/fixtures/attachmentWindow.tsx"></script></body></html>',
    );

    const attachment = (id: number, workspace = 6) => ({
      id,
      taskId: 61,
      workspaceId: workspace,
      fileName: `File ${id}.txt`,
      originalFileName: `File ${id}.txt`,
      contentType: 'text/plain',
      sizeBytes: 4,
      uploadStatus: 'active',
      createdAt: '2026-10-03T00:00:00Z',
    });

    const deadline = async (promise: Promise<unknown>, label: string) => {
      let timer!: NodeJS.Timeout;

      try {
        return await Promise.race([
          promise,
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`Timed out: ${label}`)), 8000);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    };

    await page.setViewportSize({ width, height: 1000 });

    await context.addInitScript((origin) => {
      window._env_ = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: origin };
    }, origin);

    let mode = 'ready';
    let version = 1;
    let held!: (value?: void) => void;
    let release!: (value?: void) => void;
    let missing = false;
    let uploadWithBlob = false;
    const removed = new Set();
    const uploaded = new Map();

    const reads: {
      workspace: number;
      cursor: string | null;
      anchor: number | undefined;
      before: number | undefined;
    }[] = [];

    const writes: { path: string; method: string; body: unknown }[] = [];
    const errors: string[] = [];
    const revision = () => `v${version}`;

    const all = (workspace: number) =>
      workspace === 7
        ? [2000]
        : [...uploaded.values()]
            .reverse()
            .concat(Array.from({ length: 1000 }, (_, i) => 1000 - i))
            .filter((id) => !removed.has(id));

    await context.route('**/*', async (route: Route) => {
      const request = route.request();
      const url = new URL(request.url());

      if (url.origin !== origin) return route.abort();

      if (request.resourceType() === 'document')
        return route.fulfill({ contentType: 'text/html', body: html });

      if (url.pathname.startsWith('/fixture/blob/')) {
        if (mode === 'held-blob') {
          held?.();
          await new Promise((resolve) => {
            release = resolve;
          });
        }

        return route.fulfill({ status: 201, headers: { ETag: '"fixture"' }, body: '' });
      }

      if (url.pathname.startsWith('/fixture/download/')) {
        if (mode === 'held-download') {
          held?.();
          await new Promise((resolve) => {
            release = resolve;
          });
        }

        return route.fulfill({ contentType: 'text/plain', body: 'file' });
      }

      if (!url.pathname.startsWith('/api/')) return route.continue();

      if (url.pathname.endsWith('/paging/capabilities'))
        return route.fulfill({
          json: {
            version: 1,
            defaultPageSize: 50,
            maxPageSize: 100,
            collections: [
              'task-attachments',
              'task-attachment-anchors',
              'task-attachment-before-anchors',
              'boards',
              'configured-columns',
              'lists',
            ],
          },
        });

      const workspace = Number(url.pathname.split('/')[4]);

      if (url.pathname.endsWith('/metadata'))
        return route.fulfill({ json: { id: 22, name: 'Board', workspaceId: workspace } });

      if (url.pathname.endsWith('/selection'))
        return route.fulfill({
          json: {
            selected: { id: 1, boardId: 22, columnName: 'Open' },
            collectionVersion: revision(),
          },
        });

      if (url.pathname.endsWith('/lists'))
        return route.fulfill({
          json: { items: [], totalCount: 0, collectionVersion: revision(), nextCursor: null },
        });

      if (request.method() !== 'GET') {
        writes.push({
          path: url.pathname,
          method: request.method(),
          body: request.postData() ? request.postDataJSON() : null,
        });

        if (url.pathname.endsWith('/download-link'))
          return route.fulfill({
            json: { downloadUrl: `${origin}/fixture/download/1`, fileName: 'file.txt' },
          });

        if (mode === 'held-delete') {
          held?.();
          await new Promise((resolve) => {
            release = resolve;
          });
        }

        if (request.method() === 'DELETE') removed.add(Number(url.pathname.split('/').at(-1)));
        else if (url.pathname.endsWith('/uploads')) {
          const body = request.postDataJSON();

          if (!uploaded.has(body.clientUploadId)) {
            uploaded.set(body.clientUploadId, 2001 + uploaded.size);
            version++;
          }

          if (mode === 'ack-failure') mode = 'transient';

          return route.fulfill({
            json: {
              attachment: attachment(uploaded.get(body.clientUploadId), workspace),
              uploadUrl: uploadWithBlob
                ? `${origin}/fixture/blob/${uploaded.get(body.clientUploadId)}`
                : null,
              requiredHeaders: {},
            },
          });
        } else if (url.pathname.endsWith('/complete'))
          return route.fulfill({
            json: attachment(Number(url.pathname.split('/').at(-2)), workspace),
          });
        else if (url.pathname.endsWith('/cancel')) return route.fulfill({ json: {} });
        else throw new Error(`Unexpected attachment mutation ${url.pathname}`);

        version++;

        if (mode === 'ack-failure') mode = 'transient';

        return route.fulfill({ json: {} });
      }

      assert.ok(url.pathname.endsWith('/attachments'), url.pathname);
      assert.equal(url.searchParams.get('pageSize'), '50');

      const cursor = url.searchParams.get('cursor');
      const anchor = Number(url.searchParams.get('anchorAttachmentId')) || undefined;
      const before = Number(url.searchParams.get('beforeAttachmentId')) || undefined;

      assert.ok(!anchor || !before);

      reads.push({ workspace, cursor, anchor, before });

      if (mode === 'held' || mode === 'held-owner') {
        held?.();
        await new Promise((resolve) => {
          release = resolve;
        });
      }

      if (mode === 'denied')
        return route.fulfill({ status: 403, json: { detail: 'Attachment authority removed.' } });

      if (mode === 'transient')
        return route.fulfill({
          status: 503,
          json: { detail: 'Attachments temporarily unavailable.' },
        });

      if (mode === 'cooldown')
        return route.fulfill({
          status: 429,
          headers: { 'Retry-After': '1' },
          json: { detail: 'Wait before retry.' },
        });

      if (mode === 'ambiguous' && (anchor || before)) {
        missing = true;

        return route.fulfill({ status: 404, json: { code: 'paging_resource_not_found' } });
      }

      if (mode === 'ambiguous' && missing)
        return route.fulfill({ status: 503, json: { detail: 'Authority proof unavailable.' } });

      if (mode === 'stale-once') {
        mode = 'ready';
        version++;

        return route.fulfill({ status: 409, json: { code: 'paging_collection_changed' } });
      }

      if (mode === 'stale' || (cursor && cursor.split(':')[1] !== revision()))
        return route.fulfill({ status: 409, json: { code: 'paging_collection_changed' } });

      const ids = all(workspace);

      if (anchor && !ids.includes(anchor))
        return route.fulfill({ status: 404, json: { code: 'paging_resource_not_found' } });

      const start = cursor
        ? Number(cursor.split(':')[0])
        : before
          ? Math.max(0, ids.indexOf(before) - 50)
          : anchor
            ? ids.indexOf(anchor)
            : 0;

      const end = before ? ids.indexOf(before) : start + 50;
      const page = ids.slice(start, end);

      return route.fulfill({
        json: {
          items: page.map((id) => attachment(id, workspace)),
          collectionVersion: revision(),
          totalCount: cursor ? null : ids.length,
          isAnchoredWindow: Boolean(anchor || before),
          nextCursor: before
            ? start > 0
              ? `${Math.max(0, start - 50)}:${revision()}`
              : null
            : start + page.length < ids.length
              ? `${start + page.length}:${revision()}`
              : null,
        },
      });
    });

    page.setDefaultTimeout(10000);
    page.on('pageerror', (error) => errors.push(error.message));

    const rows = page.locator('[data-attachment-id]');
    const panel = page.getByRole('group', { name: 'Saved attachments', exact: true });

    const idle = () =>
      page.waitForFunction(
        () =>
          window.attachmentWindow &&
          !window.attachmentWindow.isLoading &&
          (window.attachmentWindow.ready || window.attachmentWindow.error),
      );

    const refresh = async () => {
      await page.evaluate(() => window.attachmentWindow.loadAttachments(61, 6));
      await idle();
    };

    const first = async () => Number(await rows.first().getAttribute('data-attachment-id'));
    const last = async () => Number(await rows.last().getAttribute('data-attachment-id'));

    const move = async (direction: string) => {
      const previous = direction === 'forward' ? await last() : await first();

      await panel.evaluate((node, direction) => {
        node.scrollTop = direction === 'forward' ? node.scrollHeight : 0;
      }, direction);
      await page
        .getByRole('button', {
          name: direction === 'forward' ? 'More attachments' : 'Earlier attachments',
          exact: true,
        })
        .click();
      await page.waitForFunction(
        ({ direction, previous }) => {
          const state = window.attachmentWindow;

          return (
            state.ready &&
            !state.isLoading &&
            (direction === 'forward' ? state.attachments.at(-1)?.id : state.attachments[0]?.id) !==
              previous
          );
        },
        { direction, previous },
      );

      assert.ok((await rows.count()) <= 300);
    };

    await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await idle();
    await panel.scrollIntoViewIfNeeded();

    assert.equal(await first(), 1000);
    assert.equal(await rows.count(), 50);

    assert.equal(
      await rows
        .first()
        .getByRole('button', { name: 'Download File 1000.txt', exact: true })
        .count(),
      1,
    );

    assert.equal(
      await rows.first().getByRole('button', { name: 'Delete File 1000.txt', exact: true }).count(),
      1,
    );

    assert.equal(
      await panel.evaluate(
        (node) => node.clientHeight <= 320 && getComputedStyle(node).overflowY === 'auto',
      ),
      true,
    );

    const description = page.getByRole('textbox', { name: 'Description', exact: true });

    await description.fill('Independent attachment task draft');

    const budget = reads.length;

    for (let turn = 0; turn < 30 && (await last()) !== 1; turn++) await move('forward');

    assert.equal(await last(), 1);
    assert.ok(reads.length - budget <= 30);

    for (let turn = 0; turn < 30 && (await first()) !== 1000; turn++) await move('backward');

    assert.equal(await first(), 1000);
    assert.equal(await description.inputValue(), 'Independent attachment task draft');
    assert.equal(await page.evaluate(() => window.attachmentWindow.totalCount), 1000);

    await panel.scrollIntoViewIfNeeded();
    await panel.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
      node.dispatchEvent(new WheelEvent('wheel', { deltaY: 700, bubbles: true }));
    });
    await page.waitForFunction(
      () =>
        !window.attachmentWindow.isLoading && window.attachmentWindow.attachments.at(-1)!.id < 701,
    );
    await panel.focus();
    await panel.evaluate((node) => {
      node.scrollTop = 0;
    });
    await panel.press('PageUp');
    await page.waitForFunction(
      () =>
        !window.attachmentWindow.isLoading && window.attachmentWindow.attachments[0].id === 1000,
    );

    mode = 'held';

    const entered = new Promise((resolve) => {
      held = resolve;
    });

    await panel.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await page.getByRole('button', { name: 'More attachments', exact: true }).click();
    await deadline(entered, 'held forward');
    await panel.evaluate((node) => {
      node.scrollTop = 7;
      node.dispatchEvent(new WheelEvent('wheel', { deltaY: -700, bubbles: true }));
    });

    const latest = await rows.first().boundingBox();

    mode = 'ready';
    release();
    await idle();

    assert.ok(
      Math.abs((await rows.first().boundingBox())!.y - latest!.y) <= 2,
      'Latest held upward pixel is preserved',
    );

    for (let turn = 0; turn < 8 && (await first()) > 700; turn++) await move('forward');

    const deepFirst = await first();
    const beforeUpload = writes.length;

    mode = 'ack-failure';
    await page
      .locator('input[type=file]')
      .setInputFiles({ name: 'known.txt', mimeType: 'text/plain', buffer: Buffer.from('file') });
    await page.getByText('Attachments temporarily unavailable.', { exact: true }).waitFor();

    assert.equal(writes.length, beforeUpload + 1);
    assert.equal(await first(), deepFirst);
    assert.equal(await page.evaluate(() => window.attachmentWindow.totalCount), 1001);

    await page
      .getByRole('group', { name: 'Recently uploaded attachments', exact: true })
      .getByText('File 2001.txt', { exact: true })
      .waitFor();
    mode = 'ready';
    await page.getByRole('button', { name: 'Retry attachments', exact: true }).click();
    await idle();

    assert.equal(writes.length, beforeUpload + 1, 'Read Retry never replays upload');
    assert.equal(await first(), deepFirst);

    // A confirmed delete samples the latest live neighbor, not the pre-write bookmark.
    await panel.scrollIntoViewIfNeeded();

    const deleted = (await first()) - 9;
    const neighbor = deleted - 1;

    await panel.evaluate((node, id) => {
      const row = node.querySelector<HTMLElement>(`[data-attachment-id="${id}"]`);

      node.scrollTop += row!.getBoundingClientRect().top - node.getBoundingClientRect().top;
    }, deleted);
    mode = 'held-delete';

    const deleteEntered = new Promise((resolve) => {
      held = resolve;
    });

    await page
      .locator(`[data-attachment-id="${deleted}"]`)
      .getByRole('button', { name: `Delete File ${deleted}.txt`, exact: true })
      .click();
    await page
      .getByRole('dialog', { name: 'Delete attachment?', exact: true })
      .getByRole('button', { name: 'Delete', exact: true })
      .click();
    await deadline(deleteEntered, 'held delete');
    await page.locator('.task-attachment-list').evaluate((node) => {
      node.scrollTop += 12;
      node.dispatchEvent(new WheelEvent('wheel', { deltaY: 40, bubbles: true }));
    });

    const latestNeighbor = await page.locator(`[data-attachment-id="${neighbor}"]`).boundingBox();

    mode = 'ready';
    release();
    await page.locator(`[data-attachment-id="${deleted}"]`).waitFor({ state: 'detached' });
    await idle();

    const acceptedNeighbor = await page.locator(`[data-attachment-id="${neighbor}"]`).boundingBox();

    assert.ok(
      Math.abs(acceptedNeighbor!.y - latestNeighbor!.y) <= 2,
      `Held-delete neighbor before=${latestNeighbor!.y}, after=${acceptedNeighbor!.y}, ${JSON.stringify(
        await page.evaluate(() => ({
          restoration: window.attachmentWindow.restoration,
          busy: window.attachmentWindow.isLoading,
          top: document.querySelector<HTMLElement>('.task-attachment-list')!.scrollTop,
          panelY: document
            .querySelector<HTMLElement>('.task-attachment-list')!
            .getBoundingClientRect().top,
        })),
      )}`,
    );

    assert.equal(writes.length, beforeUpload + 2);
    assert.equal(await page.evaluate(() => window.attachmentWindow.totalCount), 1000);

    uploadWithBlob = true;

    const beforeComplete = writes.length;

    await page.locator('input[type=file]').setInputFiles({
      name: 'complete.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('file'),
    });
    await page.waitForFunction(
      () =>
        !window.attachmentWindow.isUploading &&
        !window.attachmentWindow.isLoading &&
        window.attachmentWindow.receipts.some((item: { id: number }) => item.id === 2002),
    );

    assert.equal(
      writes.length,
      beforeComplete + 2,
      'One reservation and one completion preserve the existing upload protocol',
    );

    assert.equal(await page.evaluate(() => window.attachmentWindow.totalCount), 1001);

    mode = 'stale-once';

    const staleBudget = reads.length;

    await refresh();

    assert.ok(reads.length - staleBudget <= 7);

    mode = 'stale';

    const rejectedBudget = reads.length;

    await refresh();

    assert.equal(reads.length - rejectedBudget, 2);

    assert.equal(
      await page
        .locator('.task-attachment-dropzone')
        .evaluate((node) => node.classList.contains('disabled')),
      true,
    );

    mode = 'ready';
    await page.getByRole('button', { name: 'Refresh attachments', exact: true }).click();
    await idle();
    mode = 'cooldown';
    await refresh();

    const cooling = reads.length;

    await panel.evaluate((node) =>
      node.dispatchEvent(new WheelEvent('wheel', { deltaY: 700, bubbles: true })),
    );

    assert.equal(reads.length, cooling);

    mode = 'ready';
    await page.getByRole('button', { name: 'Retry attachments', exact: true }).click();
    await idle();
    mode = 'ambiguous';
    await panel.evaluate((node) => {
      node.scrollTop = 0;
    });
    await page.getByRole('button', { name: 'Earlier attachments', exact: true }).click();
    await page
      .getByText('Attachment access could not be confirmed. Retry attachments.', { exact: true })
      .waitFor();

    assert.equal(await rows.count(), 0);
    assert.equal(await page.evaluate(() => window.attachmentWindow.receipts.length), 0);

    mode = 'ready';
    missing = false;
    await page.getByRole('button', { name: 'Retry attachments', exact: true }).click();
    await idle();
    mode = 'denied';
    await refresh();

    assert.equal(await rows.count(), 0);

    mode = 'ready';
    await refresh();

    mode = 'held-owner';

    const ownerEntered = new Promise((resolve) => {
      held = resolve;
    });

    await panel.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await page.getByRole('button', { name: 'More attachments', exact: true }).click();
    await deadline(ownerEntered, 'held owner');
    mode = 'ready';
    await page.evaluate(() => window.attachmentWindow.setWorkspace(7));
    await page.waitForFunction(() => window.attachmentWindow.attachments[0]?.id === 2000);
    release();
    await idle();

    assert.equal(await first(), 2000);

    await page.evaluate(() => {
      window.holdAttachmentHeaders = true;
    });

    const beforeDispatch = writes.length;

    await page
      .locator('input[type=file]')
      .setInputFiles({ name: 'held.txt', mimeType: 'text/plain', buffer: Buffer.from('file') });
    await page.waitForFunction(() => window.attachmentHeadersHeld);
    await page.evaluate(() => {
      window.holdAttachmentHeaders = false;
      window.attachmentWindow.replaceOwner();
    });
    await idle();
    await page.evaluate(() => window.releaseAttachmentHeaders());
    await page.waitForFunction(() => !window.attachmentWindow.isUploading);

    assert.equal(
      writes.length,
      beforeDispatch,
      'Held auth owner replacement prevents reservation dispatch',
    );

    // Real reservation/Blob/complete dispatch is separately fenced; a closed drawer
    // cannot complete an old upload under a new accepted presentation.
    uploadWithBlob = true;
    mode = 'held-blob';

    const blobEntered = new Promise((resolve) => {
      held = resolve;
    });
    const beforeBlob = writes.length;

    await page
      .locator('input[type=file]')
      .setInputFiles({ name: 'blob.txt', mimeType: 'text/plain', buffer: Buffer.from('file') });
    await deadline(blobEntered, 'held upload Blob');
    await page.evaluate(() => window.attachmentWindow.setOpen(false));
    mode = 'ready';
    release();
    await page.waitForFunction(() => !window.attachmentWindow.isUploading);

    assert.equal(
      writes.slice(beforeBlob).filter((write) => write.path.endsWith('/complete')).length,
      0,
    );

    await page.evaluate(() => window.attachmentWindow.setOpen(true));
    await idle();
    mode = 'held-download';

    const downloadEntered = new Promise((resolve) => {
      held = resolve;
    });
    let downloads = 0;

    page.on('download', () => {
      downloads++;
    });

    const downloadedResponse = page.waitForResponse((response) =>
      response.url().includes('/fixture/download/'),
    );

    await rows
      .first()
      .getByRole('button', { name: `Download File ${await first()}.txt`, exact: true })
      .click();
    await deadline(downloadEntered, 'held download');
    await page.evaluate(() => window.attachmentWindow.setOpen(false));
    mode = 'ready';
    release();
    await (await downloadedResponse).finished();
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await page.waitForFunction(() => window.attachmentWindow.busyAttachmentId === null);

    assert.equal(downloads, 0, 'Closed owner cannot save a completed Blob');
    assert.deepEqual(errors, []);

    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true,
    );

    console.log(
      `Actual attachment window passed ${width}px: bounded1000 roundtrip, pixels, receipts, owner and authority`,
    );
  });
}

declare global {
  interface Window {
    holdAttachmentHeaders: boolean;
  }
}
