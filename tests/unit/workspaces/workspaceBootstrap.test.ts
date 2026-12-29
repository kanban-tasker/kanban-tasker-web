import type { WorkspaceWindowApi } from '../../../src/features/workspaces/workspaceBootstrap';
import { wireValue, failure } from '../../support/transport';

import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  loadOrCreateInitialWorkspaces,
  loadWorkspaceWindow,
} from '../../../src/features/workspaces/workspaceBootstrap.ts';

type FixtureWorkspace = { id: number; name?: string; archivedAt?: string | null };

describe('workspace bootstrap', () => {
  function fixture() {
    const existing = { id: 1, name: 'Existing' };
    const signal = new AbortController().signal;
    const firstPage = { items: [existing], totalCount: 1000, nextCursor: 'more' };
    const calls: unknown[][] = [];

    const windowApi: WorkspaceWindowApi<FixtureWorkspace> = {
      async getWorkspacesPage(filters, cursor) {
        calls.push(['page', cursor]);

        assert.equal(filters.archive, 'active');

        return firstPage;
      },
      async getWorkspace(id) {
        calls.push(['detail', id]);

        return { id, name: `Workspace ${id}` };
      },
      async ensureDefaultWorkspace() {
        throw Error('Must not create while any authorized workspace exists');
      },
      async saveWorkspace() {
        throw Error('Bootstrap must never use manual workspace creation');
      },
    };
    return { existing, firstPage, windowApi, signal, calls };
  }

  test('does not create when an authorized workspace exists', async () => {
    const existing = { id: 1, name: 'Existing' };
    let saveCalls = 0;

    assert.deepEqual(
      await loadOrCreateInitialWorkspaces({
        async getWorkspaces() {
          return [existing];
        },
        async ensureDefaultWorkspace() {
          saveCalls += 1;

          throw new Error('save should not run');
        },
      }),
      [existing],
    );

    assert.equal(saveCalls, 0);
  });

  test('creates a workspace only when discovery is empty', async () => {
    const created = { id: 2, name: 'Default Workspace' };

    assert.deepEqual(
      await loadOrCreateInitialWorkspaces({
        async getWorkspaces() {
          return [];
        },
        async ensureDefaultWorkspace() {
          return created;
        },
      }),
      [created],
    );
  });

  test('uses a concurrent winner after creation is rejected', async () => {
    const winner = { id: 3, name: 'Default Workspace' };
    let reads = 0;

    assert.deepEqual(
      await loadOrCreateInitialWorkspaces({
        async getWorkspaces() {
          reads += 1;

          return reads === 1 ? [] : [winner];
        },
        async ensureDefaultWorkspace() {
          throw new Error('workspace limit reached');
        },
      }),
      [winner],
    );

    assert.equal(reads, 2);
  });

  test('preserves the creation failure when no winner exists', async () => {
    const createFailure = new Error('provider unavailable');

    await assert.rejects(
      loadOrCreateInitialWorkspaces({
        async getWorkspaces() {
          return [];
        },
        async ensureDefaultWorkspace() {
          throw createFailure;
        },
      }),
      (error) => error === createFailure,
    );
  });

  test('preserves the creation failure when recovery discovery also fails', async () => {
    const failedRecoveryCreateError = new Error('workspace create unavailable');
    let failedRecoveryReads = 0;

    await assert.rejects(
      loadOrCreateInitialWorkspaces({
        async getWorkspaces() {
          failedRecoveryReads += 1;

          if (failedRecoveryReads === 1) {
            return [];
          }

          throw new Error('workspace refetch unavailable');
        },
        async ensureDefaultWorkspace() {
          throw failedRecoveryCreateError;
        },
      }),
      (error) => error === failedRecoveryCreateError,
    );

    assert.equal(failedRecoveryReads, 2);
  });

  test('selects an off-page workspace without enumerating continuations', async () => {
    const { windowApi, signal, calls } = fixture();
    const offPage = await loadWorkspaceWindow<FixtureWorkspace>(windowApi, [900], signal, true);

    assert.equal(offPage.selected!.id, 900);
    assert.equal(offPage.totalCount, 1000);

    assert.deepEqual(
      offPage.items.map((item) => item.id),
      [1, 900],
    );

    assert.deepEqual(
      calls,
      [
        ['page', null],
        ['detail', 900],
      ],
      'No continuation is enumerated to select a stored workspace',
    );
  });

  test('falls back from a deleted stored workspace', async () => {
    const { windowApi, signal } = fixture();

    const removed = await loadWorkspaceWindow<FixtureWorkspace>(
      {
        ...windowApi,
        getWorkspace: async () => {
          throw { status: 404 };
        },
      },
      [900],
      signal,
    );

    assert.equal(removed.selected!.id, 1);
  });

  test('falls back from an archived stored workspace', async () => {
    const { windowApi, signal } = fixture();

    const archived = await loadWorkspaceWindow<FixtureWorkspace>(
      { ...windowApi, getWorkspace: async (id) => wireValue({ id, archivedAt: '2026-09-27' }) },
      [900],
      signal,
    );

    assert.equal(archived.selected!.id, 1);
  });

  test('propagates transient exact-read failure rather than falling back', async () => {
    const { windowApi, signal } = fixture();

    await assert.rejects(
      loadWorkspaceWindow<FixtureWorkspace>(
        {
          ...windowApi,
          getWorkspace: async () => {
            throw { status: 503 };
          },
        },
        [900],
        signal,
      ),
      (error) => failure(error).status === 503,
    );
  });

  test('rejects incomplete discovery', async () => {
    const { windowApi, signal } = fixture();

    await assert.rejects(
      loadWorkspaceWindow<FixtureWorkspace>(
        {
          ...windowApi,
          getWorkspacesPage: async () =>
            wireValue({ items: [], totalCount: 1000, nextCursor: 'more' }),
        },
        [],
        signal,
        true,
      ),
      /incomplete/,
    );
  });

  test('rejects an exact read for the wrong identity', async () => {
    const { windowApi, signal } = fixture();

    await assert.rejects(
      loadWorkspaceWindow<FixtureWorkspace>(
        { ...windowApi, getWorkspace: async () => wireValue({ id: 777 }) },
        [900],
        signal,
      ),
      /unexpected target/,
    );
  });

  test('uses a fresh discovery after concurrent creation wins', async () => {
    const { firstPage, windowApi, signal } = fixture();
    const createFailure = new Error('provider unavailable');
    let initialReads = 0;

    const concurrent = await loadWorkspaceWindow<FixtureWorkspace>(
      {
        ...windowApi,
        getWorkspacesPage: async () =>
          wireValue(
            ++initialReads === 1 ? { items: [], totalCount: 0, nextCursor: null } : firstPage,
          ),
        ensureDefaultWorkspace: async () => {
          throw createFailure;
        },
      },
      [],
      signal,
      true,
    );

    assert.equal(concurrent.selected!.id, 1);
    assert.equal(initialReads, 2);
  });

  test('uses the whole-dataset count after creation', async () => {
    const { firstPage, windowApi, signal } = fixture();
    let createdReads = 0;

    const newWorkspace = await loadWorkspaceWindow<FixtureWorkspace>(
      {
        ...windowApi,
        getWorkspacesPage: async () =>
          wireValue(
            ++createdReads === 1 ? { items: [], totalCount: 0, nextCursor: null } : firstPage,
          ),
        ensureDefaultWorkspace: async () => wireValue({ id: 900 }),
      },
      [],
      signal,
      true,
    );

    assert.equal(newWorkspace.selected!.id, 900);

    assert.equal(
      newWorkspace.totalCount,
      1000,
      'Post-create guard uses a fresh whole-dataset count, not loaded length',
    );
  });

  test('rejects workspace metadata completed after cancellation', async () => {
    const { windowApi } = fixture();
    const controller = new AbortController();

    await assert.rejects(
      loadWorkspaceWindow<FixtureWorkspace>(
        {
          ...windowApi,
          getWorkspace: async (id) => {
            controller.abort();

            return { id };
          },
        },
        [900],
        controller.signal,
      ),
      (error) => failure(error).name === 'AbortError',
    );
  });

  test('two empty-window callers select the same server-resolved workspace without manual creates', async () => {
    const { windowApi } = fixture();
    const canonical = { id: 12, name: 'Default Workspace' };
    let initialReads = 0;
    let releaseInitialReads!: () => void;
    const bothEmpty = new Promise<void>(resolve => { releaseInitialReads = resolve; });
    let ensures = 0;
    let manualCreates = 0;
    const api = {
      ...windowApi,
      async getWorkspacesPage() {
        if (++initialReads <= 2) {
          if (initialReads === 2) releaseInitialReads();
          await bothEmpty;
          return { items: [], totalCount: 0, nextCursor: null };
        }
        return { items: [canonical], totalCount: 1, nextCursor: null };
      },
      async ensureDefaultWorkspace(signal?: AbortSignal) {
        assert.ok(signal);
        signal.throwIfAborted();
        ensures++;
        return canonical;
      },
      async saveWorkspace() {
        manualCreates++;
        throw new Error('The manual create route must not bootstrap');
      },
    };

    const windows = await Promise.all([
      loadWorkspaceWindow<FixtureWorkspace>(api, [], new AbortController().signal, true),
      loadWorkspaceWindow<FixtureWorkspace>(api, [], new AbortController().signal, true),
    ]);

    assert.equal(ensures, 2, 'Each tab may ensure; only the server provides cross-tab serialization');
    assert.equal(manualCreates, 0);
    assert.equal(initialReads, 4);
    assert.deepEqual(windows.map(window => window.selected!.id), [canonical.id, canonical.id]);
  });

  test('aborted ensure results cannot select a workspace or begin a recovery read', async () => {
    const { windowApi } = fixture();
    const controller = new AbortController();
    let reads = 0;
    const api = {
      ...windowApi,
      async getWorkspacesPage() {
        reads++;
        return { items: [], totalCount: 0, nextCursor: null };
      },
      async ensureDefaultWorkspace(signal?: AbortSignal) {
        assert.equal(signal, controller.signal);
        controller.abort();
        return { id: 12 };
      },
    };

    await assert.rejects(loadWorkspaceWindow(api, [], controller.signal, true),
      error => failure(error).name === 'AbortError');
    assert.equal(reads, 1);
  });

  test('an uncertain ensure response only recovers by discovery without a second mutation', async () => {
    const { windowApi } = fixture();
    const winner = { id: 12, name: 'Default Workspace' };
    let reads = 0;
    let ensures = 0;
    const api = {
      ...windowApi,
      async getWorkspacesPage() {
        return ++reads === 1
          ? { items: [], totalCount: 0, nextCursor: null }
          : { items: [winner], totalCount: 1, nextCursor: null };
      },
      async ensureDefaultWorkspace() {
        ensures++;
        throw new TypeError('Synthetic response lost after server commit');
      },
    };

    const window = await loadWorkspaceWindow<FixtureWorkspace>(api, [], new AbortController().signal, true);

    assert.equal(window.selected!.id, winner.id);
    assert.equal(ensures, 1);
    assert.equal(reads, 2);
  });

  test('a failed ensure retains its original error when recovery remains empty', async () => {
    const { windowApi } = fixture();
    const original = new Error('Synthetic ensure failure');
    let ensures = 0;
    const api = {
      ...windowApi,
      getWorkspacesPage: async () => ({ items: [], totalCount: 0, nextCursor: null }),
      async ensureDefaultWorkspace() {
        ensures++;
        throw original;
      },
    };

    await assert.rejects(loadWorkspaceWindow(api, [], new AbortController().signal, true), error => error === original);
    assert.equal(ensures, 1);
  });

});
