import { CssBaseline, ThemeProvider } from '@mui/material';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { HomePage } from '../../src/features/home/HomePage';
import '../../src/styles.css';
import { apiDouble } from '../support/transport';

window.taskCreationFixture = {
  reads: [],
  drafts: [],
  pending: [],
  hold: false,
  empty: false,
  fail: false,
};

const api = apiDouble({
  getTodayOverview: async () => ({
    kind: 'paged',
    summary: { upcoming: [], collectionVersion: 'fixture' },
  }),
  getBoardsPage: async (workspaceId) => {
    window.taskCreationFixture.reads.push(['boards', workspaceId]);

    return {
      items: window.taskCreationFixture.empty ? [] : [{ id: 7, workspaceId }],
      nextCursor: 'not-enumerated',
      collectionVersion: 'fixture',
    };
  },
  getBoardMetadata: async (id, workspaceId) => {
    window.taskCreationFixture.reads.push(['metadata', workspaceId, id]);

    if (window.taskCreationFixture.hold)
      await new Promise<void>((resolve) => window.taskCreationFixture.pending.push(resolve));

    if (window.taskCreationFixture.fail) throw new Error('Destination unavailable.');

    return { id, workspaceId, name: 'Current authorized board' };
  },
  getConfiguredColumnSelection: async (workspaceId, boardId) => {
    window.taskCreationFixture.reads.push(['column', workspaceId, boardId]);

    return { selected: { id: 3, boardId, name: 'Current column', position: 0 } };
  },
});

function Fixture() {
  const workspaceId = 1;

  return (
    <ThemeProvider theme={createAppTheme('dark')}>
      <CssBaseline />
      <HomePage
        api={api}
        agendaAllWorkspaces={false}
        selectedWorkspaceId={workspaceId}
        boards={[{ id: 999, workspaceId, name: 'Stale startup board' }]}
        columnsByBoard={new Map()}
        tasks={[]}
        taskLists={[]}
        tagCatalog={[]}
        onOpenListItem={() => {}}
        onOpenTask={() => {}}
        onStartTask={(task) => window.taskCreationFixture.drafts.push(task)}
      />
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
