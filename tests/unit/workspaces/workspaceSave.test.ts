import { apiDouble, wireValue, failure } from '../../support/transport';

import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  saveWorkspaceEdit,
  WorkspaceCreateUncertainError,
} from '../../../src/features/workspaces/saveWorkspaceEdit';

describe('workspace save', () => {
  const saved = {
    id: 71,
    name: 'Confirmed once',
    description: 'Keep description',
    slug: '',
    role: 'Owner',
    createdAt: '2026-09-27',
  };

  test('checkpoints a known creation before refresh and reopens it as an edit', async () => {
    let posts = 0;
    let checkpoint!: import('../../../src/models/kanban').WorkspaceDto;

    const api = apiDouble({
      saveWorkspace: async (draft) => {
        posts++;

        assert.equal(draft.id, undefined);

        return saved;
      },
      getWorkspacesPage: async () => {
        assert.equal(
          checkpoint,
          saved,
          'Confirmed identity must publish before any follow-up read',
        );

        throw Object.assign(new Error('The Query field is required.'), { status: 400 });
      },
      getWorkspace: async () => wireValue(saved),
    });

    const result = await saveWorkspaceEdit(
      api,
      { name: saved.name, description: saved.description },
      (value) => {
        checkpoint = value;
      },
      () => {},
    );

    assert.equal(result.saved.id, 71);
    assert.equal(result.window, null);
    assert.match(result.refreshError, /Query/);
    assert.equal(posts, 1);

    api.saveWorkspace = async (draft) => {
      posts++;

      assert.equal(draft.id, 71, 'Reopened confirmed editor must update known identity');

      return { ...saved, name: draft.name };
    };

    api.getWorkspacesPage = async () =>
      wireValue({ items: [saved], totalCount: 1, nextCursor: null });

    await saveWorkspaceEdit(
      api,
      { ...checkpoint, name: 'Explicit edit', description: checkpoint.description ?? '' },
      () => {},
      () => {},
    );

    assert.equal(posts, 2);
  });

  test.each([400, 401, 402, 403, 409, 422, 429])(
    'does not checkpoint a definite rejection HTTP %s',
    async (status) => {
      const api = apiDouble({});
      api.saveWorkspace = async () => {
        throw Object.assign(new Error('Definite rejection'), { status });
      };

      await assert.rejects(
        saveWorkspaceEdit(
          api,
          { name: 'Denied', description: '' },
          () => assert.fail('No checkpoint on rejection'),
          () => {},
        ),
        (error) => failure(error).message === 'Definite rejection',
      );
    },
  );

  test.each([
    new TypeError('Network lost'),
    Object.assign(new Error('Upstream failed'), { status: 500 }),
  ])('marks an uncertain create as non-replayable: %s', async (failure) => {
    const api = apiDouble({});
    api.saveWorkspace = async () => {
      throw failure;
    };

    await assert.rejects(
      saveWorkspaceEdit(
        api,
        { name: 'Unknown', description: '' },
        () => assert.fail('No unknown checkpoint'),
        () => {},
      ),
      WorkspaceCreateUncertainError,
    );
  });

  test.each([null, undefined, { ...saved, id: 0 }])(
    'does not checkpoint a malformed acknowledgement %j',
    async (malformed) => {
      const api = apiDouble({});
      api.saveWorkspace = async () => wireValue(malformed);

      await assert.rejects(
        saveWorkspaceEdit(
          api,
          { name: 'Malformed', description: '' },
          () => assert.fail('No malformed checkpoint'),
          () => {},
        ),
        WorkspaceCreateUncertainError,
      );
    },
  );

  test('rejects a create acknowledgement after owner replacement', async () => {
    const api = apiDouble({});
    let owned = true;

    api.saveWorkspace = async () => {
      owned = false;

      return saved;
    };

    await assert.rejects(
      saveWorkspaceEdit(
        api,
        { name: 'Old owner', description: '' },
        () => assert.fail('No changed-owner checkpoint'),
        () => {
          if (!owned) throw new Error('Owner changed');
        },
      ),
      /Owner changed/,
    );
  });
});
