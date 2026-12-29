import { test as base } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';

export const test = base.extend<{}, { vite: ViteDevServer; origin: string }>({
  vite: [
    async ({}, use) => {
      const cacheDir = await mkdtemp(join(tmpdir(), 'kanban-playwright-vite-'));
      let vite: ViteDevServer | undefined;

      try {
        vite = await createServer({
          mode: 'test',
          cacheDir,
          logLevel: 'error',
          // A qualification runs fixed sources; watching generated traces and
          // dependency files wastes handles without providing hot reload.
          server: { host: '127.0.0.1', hmr: false, watch: null },
        });

        const server = vite.httpServer;

        if (!server) throw new Error('The browser fixture needs its own HTTP server.');

        await new Promise<void>((resolve, reject) => {
          server.once('error', reject);
          server.listen(0, '127.0.0.1', () => {
            server.off('error', reject);
            resolve();
          });
        });
        await use(vite);
      } finally {
        await vite?.close();
        await rm(cacheDir, { recursive: true, force: true });
      }
    },
    { scope: 'worker' },
  ],
  origin: [
    async ({ vite }, use) => {
      const address = vite.httpServer?.address();

      if (!address || typeof address === 'string' || address.address !== '127.0.0.1')
        throw new Error('Expected an ephemeral loopback fixture listener.');

      await use('http://127.0.0.1:' + address.port);
    },
    { scope: 'worker' },
  ],
});

export { expect } from '@playwright/test';

export type { Browser, BrowserContext, Locator, Page, Route } from '@playwright/test';
