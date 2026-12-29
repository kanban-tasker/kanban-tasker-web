import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { WorkspacesPage } from '../../src/features/workspaces/WorkspacesPage';
import type { WorkspaceExportJobDto } from '../../src/models/kanban';
import { apiDouble, deferred } from '../support/transport';
import { workspace } from '../support/models';

const queued: WorkspaceExportJobDto = {
  id: 'fixture', workspaceId: 1, status: 'queued', sizeBytes: 0, createdAt: '2026-12-20T10:00:00Z',
};

function renderPage(exportOnly: boolean, cancel: () => Promise<void>) {
  const result = deferred<WorkspaceExportJobDto>();
  const poll = vi.fn(() => result.promise);
  const link = vi.fn(async () => { throw new Error('Link expired'); });
  const api = apiDouble({
    getWorkspacesPage: async (filter, _cursor, _signal, _position, ownedOnly) => {
      expect(ownedOnly).toBe(exportOnly);
      const owner = workspace({ id: 1, name: 'Owned', role: 'Owner',
        archivedAt: filter.archive === 'archived' ? '2026-12-01T00:00:00Z' : undefined });
      const items = exportOnly ? [owner] : [owner, workspace({ id: 2, name: 'Shared', role: 'Member' })];
      return { items, totalCount: items.length, nextCursor: null, collectionVersion: 'v1',
        counts: { activeCount: items.length, archivedCount: 1 } };
    },
    createWorkspaceExport: async () => queued,
    getWorkspaceExport: poll,
    cancelWorkspaceExport: cancel,
    createWorkspaceExportDownloadLink: link,
  });
  render(<WorkspacesPage api={api} activeWorkspaces={[]} isBusy={false} revision={0} selectedWorkspaceId={1}
    exportOnly={exportOnly} onArchive={() => {}} onCreate={() => {}} onEdit={() => {}}
    onRestore={async () => {}} onSwitch={() => {}} onDeleted={async () => {}} />);
  return { user: userEvent.setup(), result, poll, link };
}

it('offers only downloads when locked, keeps polling after failed cancellation and allows link retry', async () => {
  const cancel = deferred<void>();
  const { user, result, poll, link } = renderPage(true, () => cancel.promise);
  await user.click(await screen.findByRole('tab', { name: 'Archived (1)' }));
  await user.click(await screen.findByRole('button', { name: 'Download ZIP' }));
  expect(screen.queryByRole('button', { name: /Restore|More actions|New workspace|Make current|Edit/ })).toBeNull();
  await user.click(await screen.findByRole('button', { name: 'Cancel export' }));
  await waitFor(() => expect(poll).toHaveBeenCalledOnce(), { timeout: 4000 });
  await act(async () => cancel.reject(new Error('Cancel failed')));
  await act(async () => result.resolve({ ...queued, status: 'completed' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Workspace ZIP is ready' }));
  expect(link).not.toHaveBeenCalled();
  await user.click(dialog.getByRole('button', { name: 'Download ZIP' }));
  await dialog.findByText(/Could not start the download/);
  await user.click(dialog.getByRole('button', { name: 'Download ZIP' }));
  expect(link).toHaveBeenCalledTimes(2);
});

it('hides member actions and ignores late poll completion after successful cancellation', async () => {
  const { user, result, poll } = renderPage(false, async () => {});
  await screen.findByText('Shared');
  await user.click(screen.getByRole('button', { name: 'Download ZIP' }));
  await waitFor(() => expect(poll).toHaveBeenCalledOnce(), { timeout: 4000 });
  await user.click(screen.getByRole('button', { name: 'Cancel export' }));
  await act(async () => result.resolve({ ...queued, status: 'completed' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('button', { name: 'Download ZIP' }).hasAttribute('disabled')).toBe(false);
});
