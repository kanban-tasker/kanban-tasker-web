import { Check, Plus, Search, Settings } from 'lucide-react';
import { Alert, Box, Button, Divider, InputAdornment, ListItemText, Popover, TextField, Typography } from '@mui/material';
import { useCallback } from 'react';
import type { WorkspaceDto } from '../../models/kanban';
import type { KanbanApi } from '../../services/kanbanApi';
import { useCatalogWindow, type CatalogRead } from '../shared/useCatalogWindow';
import { CatalogWindowActions } from '../shared/CatalogWindowActions';
import { ScrollContinuation } from '../shared/ScrollContinuation';

export function WorkspaceSwitcherPopover({
  anchor,
  api,
  isBusy,
  isLocked,
  onClose,
  onCreate,
  onManage,
  onSearchChange,
  onSelect,
  search,
  selectedWorkspaceId,
  workspaces,
}: {
  anchor: HTMLElement | null;
  api?: KanbanApi | null;
  isBusy: boolean;
  isLocked: boolean;
  onClose: () => void;
  onCreate: () => void;
  onManage: () => void;
  onSearchChange: (value: string) => void;
  onSelect: (workspaceId: number) => void;
  search: string;
  selectedWorkspaceId: number;
  workspaces: WorkspaceDto[];
}) {
  const loader = useCallback((seek: CatalogRead, signal: AbortSignal) =>
    api!.getWorkspacesPage({ query: search.trim(), archive: 'active' }, seek.cursor, signal,
      { anchorWorkspaceId: seek.anchorId, beforeWorkspaceId: seek.beforeId }), [api, search]);
  const page = useCatalogWindow(api && anchor && !isLocked ? loader : null, search.trim() ? 250 : 0);
  const normalizedSearch = search.trim().toLowerCase();
  const filtered = api ? page.state?.items ?? [] : workspaces.filter((workspace) => !normalizedSearch ||
    workspace.name.toLowerCase().includes(normalizedSearch) ||
    (workspace.description ?? '').toLowerCase().includes(normalizedSearch));

  return (
    <Popover
      anchorEl={anchor}
      className="workspace-menu"
      onClose={onClose}
      open={Boolean(anchor)}
      anchorOrigin={{ horizontal: 'right', vertical: 'center' }}
      transformOrigin={{ horizontal: 'left', vertical: 'top' }}
    >
      <Box className="workspace-menu-panel">
        <Box className="workspace-menu-header">
          <Typography variant="overline">Workspaces</Typography>
          <Typography variant="body2">Switch workspaces or open workspace settings.</Typography>
        </Box>
        {(api || workspaces.length > 5) && (
          <TextField
            className="workspace-menu-search"
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Search workspaces"
            size="small"
            slotProps={{ htmlInput: { 'aria-label': 'Search workspaces' }, input: { startAdornment: <InputAdornment position="start"><Search size={15} /></InputAdornment> } }}
            value={search}
          />
        )}
        {api && (!page.state || page.state.loading) && !isLocked && <Typography role="status">Loading workspaces...</Typography>}
        {api && page.state?.error && <Alert severity="warning">{page.state.error}</Alert>}
        <CatalogWindowActions {...page} label="workspaces" />
        <Box className="workspace-menu-list" ref={page.setViewport} sx={{ maxHeight: '50vh', overflowY: 'auto', overflowAnchor: 'none' }}>
          {!api && workspaces.length === 0 ? (
            <Box className="workspace-menu-empty">{isBusy ? 'Loading...' : 'No active workspaces'}</Box>
          ) : filtered.length === 0 && (!api || (page.state?.loaded && !page.state.loading && !page.state.error)) ? (
            <Box className="workspace-menu-empty">No matching workspaces</Box>
          ) : filtered.map((workspace) => (
            <Box
              aria-current={workspace.id === selectedWorkspaceId ? 'true' : undefined}
              className={`workspace-menu-row${workspace.id === selectedWorkspaceId ? ' selected' : ''}`}
              component="button"
              key={workspace.id}
              data-catalog-id={workspace.id}
              onClick={() => onSelect(workspace.id)}
              type="button"
            >
              <span aria-hidden="true" className="workspace-menu-avatar">{workspace.name.trim().charAt(0).toUpperCase() || 'W'}</span>
              <ListItemText
                primary={workspace.name}
                secondary={`${workspace.boardCount ?? 0} ${workspace.boardCount === 1 ? 'board' : 'boards'} · ${workspace.listCount ?? 0} ${workspace.listCount === 1 ? 'list' : 'lists'}`}
              />
              {workspace.id === selectedWorkspaceId ? <Check className="workspace-menu-check" size={16} /> : null}
            </Box>
          ))}
          {api && <ScrollContinuation state={page.state} label="workspaces" disabled={isLocked} more={page.more} />}
        </Box>
        <Divider />
        <Box className="workspace-menu-actions workspace-menu-actions-two">
          <Button disabled={isLocked || isBusy} onClick={onCreate} startIcon={<Plus size={16} />} variant="outlined">
            New workspace
          </Button>
          <Button disabled={isLocked} onClick={onManage} startIcon={<Settings size={16} />} variant="outlined">
            Manage workspaces
          </Button>
        </Box>
      </Box>
    </Popover>
  );
}
