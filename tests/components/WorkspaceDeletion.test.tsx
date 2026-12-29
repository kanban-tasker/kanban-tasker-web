import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { WorkspacesPage } from '../../src/features/workspaces/WorkspacesPage';
import type { WorkspaceDto } from '../../src/models/kanban';
import { apiDouble, deferred } from '../support/transport';
import { workspace } from '../support/models';

it('keeps acknowledged deletions removed across held parent refreshes and preserves rejected drafts', async () => {
  const removed = new Set<number>();
  const pending: { id: number; gate: ReturnType<typeof deferred<void>> }[] = [];
  let failThird = true;
  const active: WorkspaceDto[] = [];

  const api = apiDouble({
    getWorkspacesPage: async (filter) => {
      const items =
        filter.archive === 'archived'
          ? [1, 2, 3]
              .filter((id) => !removed.has(id))
              .map((id) => workspace({ id, name: `Row ${id}`, archivedAt: '2026-10-01T00:00:00Z' }))
          : [];

      return {
        items,
        totalCount: items.length,
        nextCursor: null,
        collectionVersion: 'v' + removed.size,
        counts: { activeCount: 0, archivedCount: 3 - removed.size },
      };
    },
    getWorkspaceDeletionImpact: async () => ({
      memberCount: 0,
      boardCount: 0,
      taskCount: 0,
      listCount: 0,
      listItemCount: 0,
      attachmentCount: 0,
      attachmentBytes: 0,
      aiConversationCount: 0,
      reminderCount: 0,
    }),
    deleteWorkspacePermanently: async (id) => {
      if (id === 3 && failThird) {
        failThird = false;

        throw new Error('Deletion rejected');
      }

      removed.add(id);
    },
  });

  const { container } = render(
    <WorkspacesPage
      api={api}
      activeWorkspaces={active}
      isBusy={false}
      revision={0}
      selectedWorkspaceId={900}
      onArchive={() => {}}
      onCreate={() => {}}
      onEdit={() => {}}
      onRestore={async () => {}}
      onSwitch={() => {}}
      onDeleted={(id) => {
        const gate = deferred<void>();

        pending.push({ id, gate });

        return gate.promise;
      }}
    />,
  );

  const user = userEvent.setup();

  await user.click(await screen.findByRole('tab', { name: 'Archived (3)' }));

  async function remove(id: number) {
    await user.click(await screen.findByRole('button', { name: `More actions for Row ${id}` }));
    await user.click(screen.getByRole('menuitem', { name: 'Delete permanently' }));

    const dialog = within(
      await screen.findByRole('dialog', { name: 'Delete workspace permanently?' }),
    );

    await user.type(dialog.getByRole('textbox', { name: 'Workspace name' }), `Row ${id}`);
    await waitFor(() =>
      expect(
        (dialog.getByRole('button', { name: 'Delete permanently' }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    await user.click(dialog.getByRole('button', { name: 'Delete permanently' }));

    return dialog;
  }

  for (const id of [1, 2]) {
    await remove(id);
    await waitFor(() => expect(container.querySelector(`[data-catalog-id="${id}"]`)).toBeNull());

    expect(container.querySelector('[data-catalog-id="1"]')).toBeNull();
  }

  expect(pending.map((item) => item.id)).toEqual([1, 2]);

  await act(async () => pending[0].gate.reject(new Error('Parent refresh rejected')));
  await screen.findByRole('tab', { name: 'Archived (1)' });

  expect(container.querySelectorAll('[data-catalog-id]')).toHaveLength(1);

  await act(async () => pending[1].gate.resolve());

  const dialog = await remove(3);

  await dialog.findByText('Deletion rejected');

  expect((dialog.getByRole('textbox', { name: 'Workspace name' }) as HTMLInputElement).value).toBe(
    'Row 3',
  );
  expect(container.querySelector('[data-catalog-id="3"]')).not.toBeNull();

  await user.click(dialog.getByRole('button', { name: 'Delete permanently' }));
  await waitFor(() => expect(container.querySelector('[data-catalog-id="3"]')).toBeNull());
  await act(async () => pending[2].gate.resolve());
});
