import { CssBaseline, ThemeProvider } from '@mui/material';
import React, { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { TaskCalendarPage } from '../../src/features/calendar/TaskCalendarPage';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../src/services/kanbanApi';
import '../../src/styles.css';
import { task as taskFixture } from '../support/models';

function Fixture() {
  const [workspaceId, setWorkspaceId] = useState(1);
  const [selected, setSelected] = useState('');

  const api = useMemo(
    () => new KanbanApi(new LocalDevKanbanApiAuthProvider(), 'calendar-fixture'),
    [],
  );

  window.selectCalendarWorkspace = setWorkspaceId;

  return (
    <ThemeProvider theme={createAppTheme('dark')}>
      <CssBaseline />
      <input aria-label="Unsaved task draft" defaultValue="Keep this draft" />
      <output aria-label="Selected task">{selected}</output>
      <TaskCalendarPage
        api={api}
        agendaAllWorkspaces={false}
        selectedWorkspaceId={workspaceId}
        boards={[]}
        columnsByBoard={new Map()}
        tasks={[
          taskFixture({
            id: 999,
            title: 'Partial loaded fallback must not appear',
            dueAt: new Date().toISOString(),
          }),
        ]}
        tagCatalog={[]}
        onStartTask={() => {}}
        onOpenTask={(task) => setSelected(String(task.id))}
      />
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);

declare global {
  interface Window {
    selectCalendarWorkspace: React.Dispatch<React.SetStateAction<number>>;
  }
}
