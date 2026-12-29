import { useMemo, useState } from 'react';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, List, ListItemButton, Stack, TextField, Typography } from '@mui/material';
import { useDialogInputFocus } from './useDialogInputFocus';
import type { AgendaBoardSummaryDto } from '../../models/agendaPaging';
import type { AgendaScope } from '../../models/kanban';
import type { KanbanApi } from '../../services/kanbanApi';
import { useCatalogWindow, type CatalogRead } from './useCatalogWindow';
import { CatalogWindowActions } from './CatalogWindowActions';
import { ScrollContinuation } from './ScrollContinuation';

export function AgendaBoardPicker({ api, scope, workspaceId, selected, onSelect }: {
  api: KanbanApi;
  scope: AgendaScope;
  workspaceId: number;
  selected: AgendaBoardSummaryDto | null;
  onSelect: (board: AgendaBoardSummaryDto | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const search = useDialogInputFocus();
  const loader = useMemo(() => open ? (seek: CatalogRead, signal: AbortSignal) => api.getAgendaBoardsPage({ scope, workspaceId, query }, seek.cursor, signal,
    { anchorBoardId: seek.anchorId, beforeBoardId: seek.beforeId, collectionVersion: seek.collectionVersion }) : null,
    [api, scope, workspaceId, query, open]);
  const paging = useCatalogWindow(loader, query ? 250 : 0);
  const choose = (board: AgendaBoardSummaryDto | null) => { onSelect(board); setOpen(false); setQuery(''); };
  return <>
    <Button variant="outlined" aria-label={`Board filter: ${selected?.name ?? 'All boards'}`} onClick={() => setOpen(true)}>
      {selected?.name ?? 'All boards'}
    </Button>
    <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm" aria-labelledby="agenda-board-picker-title"
      slotProps={{ transition: { onEntered: search.onEntered } }}>
      <DialogTitle id="agenda-board-picker-title">Choose a board</DialogTitle>
      <DialogContent>
        <Stack spacing={1}>
          <TextField inputRef={search.inputRef} label="Search boards and workspaces" value={query} onChange={event => setQuery(event.target.value)} fullWidth />
          <CatalogWindowActions {...paging} label="boards" />
          <List aria-label="Agenda board choices" ref={paging.setViewport} sx={{ maxHeight: '50vh', overflowY: 'auto', overflowAnchor: 'none', flexShrink: 0 }}>
            <ListItemButton selected={!selected} onClick={() => choose(null)}>All boards</ListItemButton>
            {(paging.state?.items ?? []).map(board => <ListItemButton key={board.id} data-catalog-id={board.id} selected={selected?.id === board.id} onClick={() => choose(board)}>
              <Stack><Typography>{board.name}</Typography><Typography variant="body2" color="text.secondary">{board.workspaceName}</Typography></Stack>
            </ListItemButton>)}
            <ScrollContinuation state={paging.state} label="boards" more={paging.more} />
          </List>
          {(!paging.state || paging.state.loading) && <Typography role="status">Loading boards...</Typography>}
          {paging.state?.error && <Alert severity="warning">{paging.state.error}</Alert>}
          {query && paging.state?.loaded && !paging.state.loading && !paging.state.error && !paging.state.items.length && (
            <Typography color="text.secondary" role="status">No matching boards</Typography>
          )}
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={() => setOpen(false)}>Close board picker</Button></DialogActions>
    </Dialog>
  </>;
}
