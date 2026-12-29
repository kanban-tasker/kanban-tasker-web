import { Button, CssBaseline, ThemeProvider } from '@mui/material';
import React, { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { PagedColumnManager } from '../../src/features/boards/components/PagedColumnManager';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../src/services/kanbanApi';
import '../../src/styles.css';
import { failure } from '../support/transport';
import { column as columnFixture } from '../support/models';

function Fixture() {
  const [open, setOpen] = useState(true);
  const [workspaceId, setWorkspaceId] = useState(6);
  const [epoch, setEpoch] = useState(0);

  const api = useMemo(
    () => new KanbanApi(new LocalDevKanbanApiAuthProvider(), `column-manager-fixture-${epoch}`),
    [epoch],
  );

  window.selectColumnWorkspace = setWorkspaceId;
  window.replaceColumnApi = () => setEpoch((value) => value + 1);
  window.readColumnWindow = async (
    seek: { anchorColumnId?: number; beforeColumnId?: number } | undefined,
  ) => {
    try {
      const page = await api.getEditableColumnsPage(
        workspaceId,
        22,
        '',
        null,
        new AbortController().signal,
        seek,
      );

      return { accepted: true, ids: page.items.map((item) => item.id) };
    } catch (error) {
      return { accepted: false, message: failure(error).message };
    }
  };

  return (
    <ThemeProvider theme={createAppTheme('light')}>
      <CssBaseline />
      <Button onClick={() => setOpen(true)}>Open manager</Button>
      {open && (
        <PagedColumnManager
          api={api}
          workspaceId={workspaceId}
          boardId={22}
          initialColumn={
            new URLSearchParams(location.search).has('initial')
              ? columnFixture({
                  id: Number(new URLSearchParams(location.search).get('initial')) || 1,
                  boardId: 22,
                  columnName: 'Old name',
                  maxTaskLimit: 1,
                })
              : null
          }
          onClose={() => setOpen(false)}
          onChanged={() => {
            window.changes = (window.changes ?? 0) + 1;
          }}
        />
      )}
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);

declare global {
  interface Window {
    selectColumnWorkspace: React.Dispatch<React.SetStateAction<number>>;
    replaceColumnApi: () => void;
  }
}

declare global {
  interface Window {
    readColumnWindow: (
      seek: { anchorColumnId?: number; beforeColumnId?: number } | undefined,
    ) => Promise<
      | { accepted: boolean; ids: number[]; message?: undefined }
      | { accepted: boolean; message: string | undefined; ids?: undefined }
    >;
  }
}
