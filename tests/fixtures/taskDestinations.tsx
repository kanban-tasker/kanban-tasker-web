import { CssBaseline, ThemeProvider } from '@mui/material';
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { TaskCopyDestination } from '../../src/features/shared/TaskCopyDestination';
import { TaskDestinationFields } from '../../src/features/shared/TaskDestinationFields';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../src/services/kanbanApi';
import '../../src/styles.css';

function Fixture() {
  const [owner, setOwner] = useState('a');
  const [destination, setDestination] = useState({ boardId: 900, category: 'Existing orphan' });
  const [draft, setDraft] = useState('Keep my task draft');
  const api = useMemo(() => new KanbanApi(new LocalDevKanbanApiAuthProvider(), owner), [owner]);

  window.taskDestinations ??= { changes: [], copies: [] };
  window.taskDestinations.changeOwner = () => setOwner('b');

  return (
    <ThemeProvider theme={createAppTheme('dark')}>
      <CssBaseline />
      <input
        aria-label="Unsaved task draft"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      <TaskDestinationFields
        api={api}
        workspaceId={1}
        {...destination}
        disabled={false}
        onChange={(boardId, category) => {
          window.taskDestinations.changes.push({ boardId, category });
          setDestination({ boardId, category });
        }}
      />
      <TaskCopyDestination
        api={api}
        workspaceId={1}
        disabled={false}
        onCount={() => {}}
        onCopy={(id) => window.taskDestinations.copies.push(id)}
      />
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
