import { CssBaseline, ThemeProvider } from '@mui/material';
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { MicrosoftTodoPage } from '../../src/features/microsoftTodo/MicrosoftTodoPage';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../src/services/kanbanApi';
import '../../src/styles.css';

function Fixture() {
  const [owner, setOwner] = useState('a');
  // Deliberately retain this client to prove cache isolation depends on explicit account identity too.
  const api = useMemo(() => new KanbanApi(new LocalDevKanbanApiAuthProvider(), 'fixture'), []);

  window.changeTodoOwner = () => setOwner('b');
  window.todoTransportRace = async (stage: string) => {
    let release!: (value: Record<string, string>) => void;
    let current = true;

    const headers =
      stage === 'headers'
        ? new Promise<Record<string, string>>((resolve) => {
            release = resolve;
          })
        : Promise.resolve({});

    const recover =
      stage === 'recovery'
        ? () =>
            new Promise<boolean>((resolve) => {
              window.todoRecoveryStarted = true;
              window.finishTodoRecovery = () => {
                current = false;
                resolve(true);
              };
            })
        : undefined;

    const originalFetch = window.fetch;

    if (stage === 'body') {
      window.fetch = async (...args) => {
        if (!String(args[0]).endsWith('/api/v1/microsoft-todo/refresh'))
          return originalFetch(...args);

        const response = new Response('{}', { status: 200 });

        response.json = () =>
          new Promise((resolve) => {
            window.todoBodyStarted = true;
            window.finishTodoBody = () => {
              current = false;
              resolve({ lists: [], tasks: [], summary: {} });
            };
          });

        return response;
      };
    }

    const pinned = new KanbanApi({ getHeaders: () => headers, recover }, 'a', () => current);

    const pending = pinned.refreshMicrosoftTodo().then(
      () => false,
      (error) => error.name === 'AbortError',
    );

    if (stage === 'headers') {
      current = false;
      release({});
    } else
      window.invalidateTodoRequestOwner = () => {
        current = false;
      };

    try {
      return await pending;
    } finally {
      window.fetch = originalFetch;
    }
  };

  return (
    <ThemeProvider theme={createAppTheme('dark')}>
      <CssBaseline />
      <MicrosoftTodoPage
        accountKey={owner}
        api={api}
        currentWorkspaceId={1}
        isMicrosoftTodoAllowed
        workspaces={[]}
      />
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);

declare global {
  interface Window {
    changeTodoOwner: () => void;
    todoRecoveryStarted: boolean;
    finishTodoRecovery: () => void;
    todoBodyStarted: boolean;
    finishTodoBody: () => void;
    invalidateTodoRequestOwner: () => void;
  }
}

declare global {
  interface Window {
    todoTransportRace: (stage: string) => Promise<boolean>;
  }
}
