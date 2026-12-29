import { CssBaseline, ThemeProvider } from '@mui/material';
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { createAppTheme } from '../../src/appTheme';
import { SchedulerPage } from '../../src/features/scheduler/SchedulerPage';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../src/services/kanbanApi';
import '../../src/styles.css';

function Fixture() {
  const [epoch, setEpoch] = useState(0);

  const api = useMemo(
    () => new KanbanApi(new LocalDevKanbanApiAuthProvider(), `schedule-window-${epoch}`),
    [epoch],
  );

  window.replaceScheduleOwner = () => setEpoch((value) => value + 1);
  window.scheduleOpened ??= [];
  window.scheduleDrafts ??= [];

  return (
    <ThemeProvider theme={createAppTheme('light')}>
      <CssBaseline />
      <SchedulerPage
        api={api}
        boards={[]}
        columnsByBoard={new Map()}
        tasks={[]}
        tagCatalog={[]}
        agendaAllWorkspaces={false}
        selectedWorkspaceId={1}
        onOpenTask={(task) => window.scheduleOpened.push(task)}
        onStartTask={(task) => window.scheduleDrafts.push(task)}
      />
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <Fixture />
  </BrowserRouter>,
);

declare global {
  interface Window {
    replaceScheduleOwner: () => void;
  }
}
