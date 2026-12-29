import { CssBaseline, ThemeProvider } from '@mui/material';
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { WorkspacesPage } from '../../src/features/workspaces/WorkspacesPage';
import { WorkspaceSwitcherPopover } from '../../src/features/workspaces/WorkspaceSwitcherPopover';
import type { WorkspaceDto } from '../../src/models/kanban';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../src/services/kanbanApi';
import '../../src/styles.css';
import { workspace } from '../support/models';

const active: WorkspaceDto[] = [];
const mode = new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light';

document.documentElement.dataset.theme = mode;

function Fixture() {
  const api = useMemo(
    () => new KanbanApi(new LocalDevKanbanApiAuthProvider(), 'paging-fixture'),
    [],
  );

  const [selected, setSelected] = useState(1);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const presentation = new URLSearchParams(location.search).has('presentation');

  return (
    <ThemeProvider theme={createAppTheme(mode)}>
      <CssBaseline />
      <button onClick={(event) => setAnchor(event.currentTarget)}>Open workspace switcher</button>
      <output aria-label="Selected workspace">{selected}</output>
      <output aria-label="Workspace action">{action}</output>
      <WorkspaceSwitcherPopover
        api={presentation ? null : api}
        anchor={anchor}
        isBusy={false}
        isLocked={false}
        onClose={() => setAnchor(null)}
        onCreate={() => setAction('create')}
        onManage={() => setAction('manage')}
        onSearchChange={setSearch}
        onSelect={(id) => {
          setSelected(id);
          setAnchor(null);
        }}
        search={search}
        selectedWorkspaceId={selected}
        workspaces={presentation ? Array.from({ length: 6 }, (_, index) => workspace({
          id: index + 1, name: index === 1 ? 'Long workspace name for responsive keyboard selection' : `Workspace ${index + 1}`,
        })) : []}
      />
      {!presentation && <WorkspacesPage
        api={api}
        activeWorkspaces={active}
        isBusy={false}
        revision={0}
        selectedWorkspaceId={selected}
        onSwitch={setSelected}
        onArchive={() => {}}
        onCreate={() => {}}
        onEdit={() => {}}
        onDeleted={async () => {}}
        onRestore={async () => {}}
      />}
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
