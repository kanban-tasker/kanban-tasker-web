import { CssBaseline, ThemeProvider } from '@mui/material';
import { useLayoutEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { createAppTheme } from '../../src/appTheme';
import { SchedulerPage } from '../../src/features/scheduler/SchedulerPage';
import { SchedulerFilterDestinations } from '../../src/features/scheduler/components/SchedulerFilterDestinations';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../src/services/kanbanApi';
import '../../src/styles.css';

window.schedulerFixture = {
  opened: [],
  drafts: [],
  immediateSnapshots: [],
} as unknown as Window['schedulerFixture'];

function Fixture() {
  const [account, setAccount] = useState(1);
  const [workspace, setWorkspace] = useState(1);
  const [refreshKey, setRefreshKey] = useState(0);

  const api = useMemo(
    () => new KanbanApi(new LocalDevKanbanApiAuthProvider(), `filter-fixture-${account}`),
    [account],
  );

  window.schedulerFixture.replaceOwner = () => setAccount((value) => value + 1);
  window.schedulerFixture.refreshAgenda = () => setRefreshKey(value => value + 1);
  window.schedulerFixture.setWorkspace = setWorkspace;
  window.schedulerFixture.tags = (query: string) =>
    api.getTagsPage(workspace, query, null, new AbortController().signal);
  window.schedulerFixture.schedule = () =>
    api.getSchedulePage(
      {
        scope: 'current',
        workspaceId: workspace,
        from: '2026-09-01T00:00:00-04:00',
        to: '2026-09-08T00:00:00-04:00',
      },
      null,
      null,
      new AbortController().signal,
    );
  // Parent layout runs after descendant DOM commit but before their passive effects reset state.
  useLayoutEffect(() => {
    window.schedulerFixture.immediateSnapshots.push({
      account,
      workspace,
      text: document.body.textContent,
      actions: [...document.querySelectorAll<HTMLElement>('button')].map(
        (button) => button.textContent,
      ),
    });
  }, [account, workspace]);

  return (
    <ThemeProvider theme={createAppTheme('dark')}>
      <CssBaseline />
      <input aria-label="Existing task draft" defaultValue="Keep my latest draft" />
      <SchedulerPage
        agendaRefreshKey={refreshKey}
        api={api}
        boards={[{ id: 999, name: 'Stale startup board' }]}
        columnsByBoard={new Map()}
        tasks={[]}
        tagCatalog={[{ id: 999, name: 'Stale startup tag', colorHex: '#123456' }]}
        agendaAllWorkspaces={false}
        selectedWorkspaceId={workspace}
        onOpenTask={(task) => window.schedulerFixture.opened.push(task)}
        onStartTask={(task) => window.schedulerFixture.drafts.push(task)}
      />
    </ThemeProvider>
  );
}

function ColumnFixture() {
  const api = useMemo(
    () => new KanbanApi(new LocalDevKanbanApiAuthProvider(), 'column-fixture'),
    [],
  );

  const [columnName, setColumnName] = useState('First column');

  window.schedulerFixture.replaceColumn = () => setColumnName('Off-page column');
  useLayoutEffect(() => {
    window.schedulerFixture.immediateSnapshots.push({
      text: document.body.textContent,
      actions: [...document.querySelectorAll<HTMLElement>('button')].map(
        (button) => button.textContent,
      ),
    });
  }, [columnName]);

  return (
    <ThemeProvider theme={createAppTheme('dark')}>
      <CssBaseline />
      <SchedulerFilterDestinations
        api={api}
        workspaceId={1}
        filters={{
          boardId: 77,
          columnName,
          query: '',
          tag: '',
          priority: 'All',
          excludeCompleted: false,
        }}
        onChange={() => {}}
        onBoardName={() => {}}
      />
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    {new URLSearchParams(location.search).has('columnOwner') ? <ColumnFixture /> : <Fixture />}
  </BrowserRouter>,
);
