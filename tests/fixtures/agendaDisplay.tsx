import { CssBaseline, ThemeProvider } from '@mui/material';
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { OverviewPage } from '../../src/features/overview/OverviewPage';
import { AgendaDisplaySelect } from '../../src/features/agenda/AgendaDisplaySelect';
import { DescriptionPreviewSettings } from '../../src/features/shared/DescriptionPreviewSettings';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../src/services/kanbanApi';
import '../../src/styles.css';
import '../../src/features/account/accountPage.css';

function Fixture() {
  const api = useMemo(() => new KanbanApi(new LocalDevKanbanApiAuthProvider(), 'agenda-display'), []);
  const [selected, setSelected] = useState('');
  const [draft, setDraft] = useState('');
  const [revision, setRevision] = useState(0);
  const theme = new URLSearchParams(location.search).get('theme') === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  return <ThemeProvider theme={createAppTheme(theme)}><CssBaseline />
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, padding: 12 }}>
      <AgendaDisplaySelect page="overview" label="Overview preference" />
      <AgendaDisplaySelect page="today" label="Today preference" />
      <AgendaDisplaySelect page="calendar" label="Calendar preference" />
      <button onClick={() => setRevision(value => value + 1)}>Refresh agenda after editor save</button>
    </div>
    <div style={{ containerType: 'inline-size', containerName: 'account-page', margin: 16 }}>
      <div className="account-card" data-testid="description-settings"><div style={{ minWidth: 0 }}><DescriptionPreviewSettings /></div></div>
    </div>
    {selected && <input aria-label="Independent task draft" value={draft} onChange={event => setDraft(event.target.value)} />}
    <OverviewPage api={api} agendaRefreshKey={revision} agendaAllWorkspaces={false} selectedWorkspaceId={1} boards={[]}
      columnsByBoard={new Map()} tasks={[]} tagCatalog={[]} selectedOpenTaskKey={selected}
      onOpenTask={task => { setSelected(`1:${task.id}`); setDraft(task.title); }} />
  </ThemeProvider>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
