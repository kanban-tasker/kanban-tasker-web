import { CssBaseline, ThemeProvider } from '@mui/material';
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { OverviewPage } from '../../src/features/overview/OverviewPage';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../src/services/kanbanApi';
import '../../src/styles.css';

declare global {
  interface Window {
    plateFixture: {
      refresh(): void;
      replaceOwner(): void;
      closeEditor(): void;
      selected: string;
      draft: string;
    };
  }
}

function Fixture() {
  const [epoch, setEpoch] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState('');
  const [draft, setDraft] = useState('');

  const api = useMemo(
    () => new KanbanApi(new LocalDevKanbanApiAuthProvider(), `plate-window-${epoch}`),
    [epoch],
  );

  window.plateFixture = {
    refresh: () => setRefresh((value) => value + 1),
    replaceOwner: () => {
      setSelected('');
      setDraft('');
      setEpoch((value) => value + 1);
    },
    closeEditor: () => setSelected(''),
    selected,
    draft,
  };

  return (
    <ThemeProvider theme={createAppTheme('dark')}>
      <CssBaseline />
      {selected && (
        <input
          aria-label="Independent task draft"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      )}
      <OverviewPage
        api={api}
        agendaAllWorkspaces={false}
        selectedWorkspaceId={1}
        agendaRefreshKey={refresh}
        boards={[]}
        columnsByBoard={new Map()}
        tasks={[]}
        tagCatalog={[]}
        selectedOpenTaskKey={selected}
        onOpenTask={(task) => {
          setSelected(`${'workspaceId' in task ? task.workspaceId : 1}:${task.id}`);
          setDraft(`Original task ${task.id}`);
        }}
      />
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
