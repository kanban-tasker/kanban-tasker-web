import { CssBaseline, ThemeProvider } from '@mui/material';
import { useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { ListsPage } from '../../src/features/lists/ListsPage';
import type { ListCardSummary } from '../../src/models/collectionSummaries';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../src/services/kanbanApi';
import '../../src/styles.css';

const mode = new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light';

document.documentElement.dataset.theme = mode;

function Fixture() {
  const api = useMemo(() => {
    const client = new KanbanApi(new LocalDevKanbanApiAuthProvider(), 'list-paging-fixture');

    client.setWorkspaceId(6);

    return client;
  }, []);

  window.tryCreatePagedList = () =>
    api.saveList({ id: 0, name: 'New at true end', colorHex: '', iconKey: '', sortOrder: 1 }, 6);

  const summary: ListCardSummary = {
    readKind: 'summary',
    id: 1,
    name: 'Preview',
    colorHex: '',
    iconKey: '',
    sortOrder: 0,
    notesPreview: 'Truncated',
    itemCount: 0,
    completedItemCount: 0,
    createdAt: '2026-10-01T00:00:00Z',
  };

  window.trySaveListSummary = () => api.saveList(summary, 6);

  return (
    <ThemeProvider theme={createAppTheme(mode)}>
      <CssBaseline />
      <ListsPage
        api={api}
        workspaceId={6}
        boards={[]}
        columnsByBoard={new Map()}
        onTaskCopied={async () => {}}
      />
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);

declare global {
  interface Window {
    tryCreatePagedList: () => Promise<import('../../src/models/kanban').TaskListDto>;
    trySaveListSummary: () => Promise<import('../../src/models/kanban').TaskListDto>;
  }
}
