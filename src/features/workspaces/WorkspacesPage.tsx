import { useEffect, useMemo, useRef, useState } from 'react';
import { Archive, Download, Folder, LayoutGrid, ListChecks, MoreHorizontal, Pencil, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  LinearProgress,
  Menu,
  MenuItem,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import type { WorkspaceDeletionImpactDto, WorkspaceDto, WorkspaceExportJobDto } from '../../models/kanban';
import type { KanbanApi } from '../../services/kanbanApi';
import { saveUrl } from '../../utils/blobDownload';
import { useCatalogWindow, type CatalogLoader, type CatalogRead } from '../shared/useCatalogWindow';
import { CatalogWindowActions } from '../shared/CatalogWindowActions';
import './WorkspacesPage.css';
import { ScrollContinuation } from '../shared/ScrollContinuation';
import { useRetryDeadline } from '../shared/useRetryDeadline';

export function WorkspacesPage({
  activeWorkspaces,
  api,
  exportOnly = false,
  showBilling = false,
  isBusy,
  onArchive,
  onCreate,
  onEdit,
  onDeleted,
  onRestore,
  onSwitch,
  revision,
  selectedWorkspaceId,
}: {
  activeWorkspaces: WorkspaceDto[];
  api: KanbanApi;
  exportOnly?: boolean;
  showBilling?: boolean;
  isBusy: boolean;
  onArchive: (workspace: WorkspaceDto) => void;
  onCreate: () => void;
  onEdit: (workspace: WorkspaceDto) => void;
  onDeleted: (workspaceId: number) => Promise<void>;
  onRestore: (workspace: WorkspaceDto) => Promise<void>;
  onSwitch: (workspaceId: number) => void;
  revision: number;
  selectedWorkspaceId: number;
}) {
  const [removedWorkspaces, setRemovedWorkspaces] = useState<{ owner: CatalogLoader<WorkspaceDto>; ids: ReadonlySet<number> } | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<'active' | 'archived'>('active');
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const [menuWorkspace, setMenuWorkspace] = useState<WorkspaceDto | null>(null);
  const [retryRevision, setRetryRevision] = useState(0);
  const [deleteWorkspace, setDeleteWorkspace] = useState<WorkspaceDto | null>(null);
  const [deletionImpact, setDeletionImpact] = useState<WorkspaceDeletionImpactDto | null>(null);
  const [deletionDraft, setDeletionDraft] = useState('');
  const [deletionError, setDeletionError] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const [exportJob, setExportJob] = useState<WorkspaceExportJobDto | null>(null);
  const [exportError, setExportError] = useState('');
  const [readyWorkspace, setReadyWorkspace] = useState<WorkspaceDto | null>(null);
  const [downloading, setDownloading] = useState(false);
  const exportRequest = useRef<AbortController | null>(null);
  useEffect(() => () => exportRequest.current?.abort(), []);
  const [starting, setStarting] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const hasActiveExport = starting || canceling || Boolean(exportJob && (exportJob.status === 'queued' || exportJob.status === 'processing'));
  const loader = useMemo(() => (seek: CatalogRead, signal: AbortSignal) =>
    api.getWorkspacesPage({ query, archive: tab }, seek.cursor, signal,
      { anchorWorkspaceId: seek.anchorId, beforeWorkspaceId: seek.beforeId }, exportOnly),
  [activeWorkspaces, api, exportOnly, retryRevision, revision, query, tab]);
  const catalog = useCatalogWindow(loader);
  const catalogOwner = useRef(loader);
  catalogOwner.current = loader;
  const page = catalog.state;
  const isLoading = !page || page.loading;
  const coolingDown = useRetryDeadline(page?.retryAt);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setError(page?.error ?? '');
  }, [page]);
  useEffect(() => {
    setRemovedWorkspaces(current => {
      if (!current || current.owner !== loader) return null;
      const retained = new Set(page?.items.map(workspace => workspace.id));
      const ids = new Set([...current.ids].filter(id => retained.has(id)));
      return ids.size === current.ids.size ? current : { owner: loader, ids };
    });
  }, [loader, page]);

  const activeCount = page?.counts?.activeCount;
  const archivedCount = page?.counts?.archivedCount;
  const visible = (page?.items ?? []).filter(workspace => removedWorkspaces?.owner !== loader || !removedWorkspaces.ids.has(workspace.id));

  const closeMenu = () => {
    setMenuAnchor(null);
    setMenuWorkspace(null);
  };

  const startExport = async (workspace: WorkspaceDto) => {
    if (exportRequest.current || exportJob || canceling) return;
    const request = new AbortController();
    exportRequest.current = request;
    setExportError('');
    setStarting(true);
    try {
      let job = await api.createWorkspaceExport(workspace.id);
      if (request.signal.aborted) return;
      setStarting(false);
      setExportJob(job);
      while (job.status === 'queued' || job.status === 'processing') {
        await new Promise((resolve) => window.setTimeout(resolve, 750));
        if (request.signal.aborted) {
          return;
        }
        job = await api.getWorkspaceExport(job.id);
        if (request.signal.aborted) {
          return;
        }
        setExportJob(job);
      }
      if (job.status !== 'completed') {
        throw new Error(job.errorMessage || 'The workspace export could not be completed.');
      }
      setExportError('');
      setReadyWorkspace(workspace);
    } catch (exception) {
      if (!request.signal.aborted) {
        setExportJob(null);
        setExportError(exception instanceof Error ? exception.message : 'The workspace export could not be completed.');
      }
    } finally {
      if (exportRequest.current === request) exportRequest.current = null;
      if (!request.signal.aborted) setStarting(false);
    }
  };

  const closeReadyExport = () => {
    setReadyWorkspace(null);
    setExportJob(null);
    setExportError('');
  };

  const downloadReadyExport = async () => {
    if (!exportJob || downloading) return;
    const request = new AbortController();
    exportRequest.current = request;
    setDownloading(true);
    setExportError('');
    try {
      const link = await api.createWorkspaceExportDownloadLink(exportJob.id);
      if (!request.signal.aborted) saveUrl(link.url, link.fileName);
    } catch {
      if (!request.signal.aborted) setExportError('Could not start the download. Try again, or prepare a new ZIP if the export expired.');
    } finally {
      if (exportRequest.current === request) exportRequest.current = null;
      setDownloading(false);
    }
  };

  const cancelExport = async () => {
    if (!exportJob || (exportJob.status !== 'queued' && exportJob.status !== 'processing')) return;
    const exportId = exportJob.id;
    const request = exportRequest.current;
    if (!request || canceling) return;
    setCanceling(true);
    try {
      await api.cancelWorkspaceExport(exportId);
      if (exportRequest.current !== request || request.signal.aborted) return;
      request.abort();
      exportRequest.current = null;
      setExportJob(null);
    } catch (exception) {
      if (exportRequest.current !== request || request.signal.aborted) return;
      setExportError(exception instanceof Error ? exception.message : 'The workspace export could not be canceled.');
    } finally {
      setCanceling(false);
    }
  };

  const openDeleteDialog = async (workspace: WorkspaceDto) => {
    setDeleteWorkspace(workspace);
    setDeletionDraft('');
    setDeletionImpact(null);
    setDeletionError('');
    await loadDeletionImpact(workspace);
  };

  const loadDeletionImpact = async (workspace: WorkspaceDto) => {
    setDeletionImpact(null);
    setDeletionError('');
    try {
      setDeletionImpact(await api.getWorkspaceDeletionImpact(workspace.id));
    } catch (exception) {
      setDeletionError(exception instanceof Error ? exception.message : 'Deletion details could not be loaded.');
    }
  };

  const permanentlyDelete = async () => {
    if (!deleteWorkspace || deletionDraft.trim() !== deleteWorkspace.name) return;
    const deletedWorkspaceId = deleteWorkspace.id;
    setIsDeleting(true);
    setDeletionError('');
    try {
      await api.deleteWorkspacePermanently(deletedWorkspaceId);
    } catch (exception) {
      setDeletionError(exception instanceof Error ? exception.message : 'The workspace could not be permanently deleted.');
      setIsDeleting(false);
      return;
    }

    if (catalogOwner.current === loader) {
      setRemovedWorkspaces(current => {
        const retained = new Set(page?.items.map(workspace => workspace.id));
        const ids = new Set(current?.owner === loader ? [...current.ids].filter(id => retained.has(id)) : []);
        if (retained.has(deletedWorkspaceId)) ids.add(deletedWorkspaceId);
        return { owner: loader, ids };
      });
    }
    setDeleteWorkspace(null);
    setIsDeleting(false);

    try {
      await onDeleted(deletedWorkspaceId);
    } catch {
      setError('The workspace was deleted, but the workspace list could not be refreshed. Retry to reconcile current workspace data.');
      setRetryRevision((current) => current + 1);
    }
  };

  return (
    <Box className="workspaces-page">
      <Box className="workspaces-page-inner">
        <Box className="workspaces-page-header">
          <Box>
            <Typography variant="h1">{exportOnly ? 'Download your workspaces' : 'Workspaces'}</Typography>
            <Typography color="text.secondary">{exportOnly ? 'Download a ZIP of any workspace you own. Active workspaces stay active.' : 'Organize your boards and lists into separate spaces.'}</Typography>
          </Box>
          {!exportOnly && <Button disabled={isBusy || hasActiveExport} onClick={onCreate} startIcon={<Plus size={18} />} variant="contained">New workspace</Button>}
        </Box>

        {error && <Alert action={<Button color="inherit" disabled={isLoading || isBusy || coolingDown}
          onClick={() => void catalog.refresh()} size="small">Retry</Button>} severity="error">{error}</Alert>}
        {!deleteWorkspace && hasActiveExport && (
          <Alert action={<Button color="inherit" disabled={starting || canceling} onClick={() => void cancelExport()} startIcon={<X size={15} />}>Cancel export</Button>} severity="info">
            Preparing workspace export…
          </Alert>
        )}
        {!deleteWorkspace && !readyWorkspace && exportError && (
          <Alert action={<IconButton aria-label="Dismiss export error" color="inherit" onClick={() => setExportError('')}><X size={17} /></IconButton>} severity="error">
            {exportError}
          </Alert>
        )}
        <Box className="workspaces-page-toolbar">
          <Tabs aria-label="Workspace status" onChange={(_, value) => setTab(value)} value={tab}>
            <Tab label={`Active${activeCount === undefined ? '' : ` (${activeCount})`}`} value="active" />
            <Tab label={`Archived${archivedCount === undefined ? '' : ` (${archivedCount})`}`} value="archived" />
          </Tabs>
          <TextField
            fullWidth
            inputRef={searchInput}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !event.nativeEvent.isComposing) setSearch('');
            }}
            placeholder="Name or description"
            size="small"
            slotProps={{
              input: {
                startAdornment: <InputAdornment position="start"><Search aria-hidden="true" size={17} /></InputAdornment>,
                endAdornment: search && (
                  <InputAdornment position="end">
                    <IconButton aria-label="Clear workspace search" edge="end" onClick={() => { setSearch(''); searchInput.current?.focus(); }} size="small">
                      <X size={16} />
                    </IconButton>
                  </InputAdornment>
                ),
              },
              htmlInput: { 'aria-label': 'Search workspace names and descriptions', maxLength: 500 },
            }}
            value={search}
          />
          {(isLoading || isBusy) && <LinearProgress aria-label="Updating workspaces" className="workspaces-progress" />}
        </Box>

        <CatalogWindowActions {...catalog} label="workspaces" />
        {visible.length === 0 && page?.loaded && !isLoading && !error ? (
          <Box className="workspaces-empty" role="status">
            {query ? <Search aria-hidden="true" size={24} /> : <Folder aria-hidden="true" size={24} />}
            <Typography variant="h2">{query ? 'No matching workspaces' : tab === 'archived' ? 'No archived workspaces' : 'No active workspaces'}</Typography>
            <Typography color="text.secondary">{query ? 'Try a different name or description.' : exportOnly ? 'Only workspaces you own appear here.' : tab === 'archived' ? 'You can restore archived workspaces here.' : 'Create a workspace to get started.'}</Typography>
          </Box>
        ) : (
          <Box className="workspaces-card-grid" ref={catalog.setViewport}
            sx={{ maxHeight: '60vh', overflowY: 'auto', overflowAnchor: 'none', flexShrink: 0 }}>
            {visible.map((workspace) => {
              const isCurrent = workspace.id === selectedWorkspaceId;
              const isArchived = Boolean(workspace.archivedAt);
              const isOwner = workspace.role.toLowerCase() === 'owner';
              const boardCount = workspace.boardCount ?? 0;
              const listCount = workspace.listCount ?? 0;
              return (
                <Box className={`workspace-management-card${isCurrent ? ' current' : ''}`} key={workspace.id} data-catalog-id={workspace.id}>
                  <Box className="workspace-management-card-heading">
                    <span aria-hidden="true" className="workspace-menu-avatar">{workspace.name.trim().charAt(0).toUpperCase() || 'W'}</span>
                    <Box className="workspace-management-card-title">
                      <Typography variant="h2">{workspace.name}</Typography>
                    </Box>
                    <Box className="workspace-card-badges">
                      {isCurrent && <Chip className="workspace-current-chip" label="Current" size="small" />}
                      {!isOwner && workspace.role && <Chip className="workspace-role-chip" label={formatRole(workspace.role)} size="small" variant="outlined" />}
                    </Box>
                  </Box>
                  <Typography className={`workspace-management-description${workspace.description ? '' : ' is-placeholder'}`} color="text.secondary">
                    {workspace.description || 'No description'}
                  </Typography>
                  <Box className="workspace-card-stats">
                    <span><LayoutGrid aria-hidden="true" size={13} />{boardCount} {boardCount === 1 ? 'board' : 'boards'}</span>
                    <span><ListChecks aria-hidden="true" size={13} />{listCount} {listCount === 1 ? 'list' : 'lists'}</span>
                  </Box>
                  {isArchived && <Typography color="text.secondary" variant="caption">Archived {new Date(workspace.archivedAt!).toLocaleDateString()}</Typography>}
                  <Box className="workspace-management-actions">
                    {isOwner && <Button disabled={hasActiveExport || Boolean(exportJob)} onClick={() => void startExport(workspace)}
                      startIcon={<Download size={16} />} variant="outlined">Download ZIP</Button>}
                    {!exportOnly && isArchived && isOwner && (
                      <Button disabled={isBusy || hasActiveExport} onClick={() => void onRestore(workspace)} startIcon={<RotateCcw size={16} />} variant="contained">Restore</Button>
                    )}
                    {!exportOnly && !isArchived && !isCurrent && (
                      <Button disabled={isBusy || hasActiveExport} onClick={() => onSwitch(workspace.id)} variant="contained">Make current</Button>
                    )}
                    {!exportOnly && !isArchived && isOwner && (
                      <Button disabled={isBusy || hasActiveExport} onClick={() => onEdit(workspace)} startIcon={<Pencil size={15} />} variant="outlined">Edit</Button>
                    )}
                    {!exportOnly && isOwner && (
                      <IconButton
                        aria-expanded={menuWorkspace?.id === workspace.id}
                        aria-haspopup="menu"
                        aria-label={`More actions for ${workspace.name}`}
                        disabled={isBusy || hasActiveExport}
                        onClick={(event) => { setMenuAnchor(event.currentTarget); setMenuWorkspace(workspace); }}
                      >
                        <MoreHorizontal size={19} />
                      </IconButton>
                    )}
                  </Box>
                </Box>
              );
            })}
            {!error && <Box sx={{ gridColumn: '1 / -1' }}>
              <ScrollContinuation state={page} label="workspaces" disabled={isBusy} silentLoading more={catalog.more} />
            </Box>}
          </Box>
        )}
      </Box>
      <Menu anchorEl={menuAnchor} onClose={closeMenu} open={!exportOnly && Boolean(menuAnchor)} slotProps={{ list: { 'aria-label': menuWorkspace?.name, className: 'workspace-action-menu' } }}>
        {menuWorkspace?.archivedAt ? [
          <MenuItem disabled={hasActiveExport} key="delete" sx={{ color: 'error.main' }} onClick={() => { const workspace = menuWorkspace; closeMenu(); if (workspace) void openDeleteDialog(workspace); }}>
            <Trash2 size={16} /> Delete permanently
          </MenuItem>,
        ] : (
          <MenuItem
            disabled={activeCount === undefined || activeCount <= 1 || hasActiveExport}
            onClick={() => {
              if (menuWorkspace) onArchive(menuWorkspace);
              closeMenu();
            }}
          >
            <Archive size={16} /> Archive
          </MenuItem>
        )}
      </Menu>

      <Dialog className="workspace-delete-dialog" fullWidth maxWidth="sm" onClose={() => !isDeleting && !hasActiveExport && !exportJob && setDeleteWorkspace(null)} open={!exportOnly && Boolean(deleteWorkspace)}>
        <DialogTitle>Delete workspace permanently?</DialogTitle>
        <DialogContent>
          <Box className="workspace-delete-dialog-content">
            <Alert severity="error">This cannot be undone. Boards, tasks, lists, files, AI history, and reminders in this workspace will be removed.</Alert>
            {deletionImpact ? (
              <Box className="workspace-deletion-impact">
                <Typography><strong>{deletionImpact.memberCount}</strong> members</Typography>
                <Typography><strong>{deletionImpact.boardCount}</strong> boards</Typography>
                <Typography><strong>{deletionImpact.taskCount}</strong> tasks</Typography>
                <Typography><strong>{deletionImpact.listCount}</strong> lists</Typography>
                <Typography><strong>{deletionImpact.listItemCount}</strong> list items</Typography>
                <Typography><strong>{deletionImpact.attachmentCount}</strong> attachments ({formatBytes(deletionImpact.attachmentBytes)})</Typography>
                <Typography><strong>{deletionImpact.aiConversationCount}</strong> AI conversations</Typography>
                <Typography><strong>{deletionImpact.reminderCount}</strong> reminders</Typography>
              </Box>
            ) : !deletionError && <LinearProgress aria-label="Loading deletion details" />}
            <Typography color="text.secondary">Account, {showBilling && 'Billing history, '}notification delivery audit, and feedback are retained. Feedback is detached from this workspace.</Typography>
            {exportError && <Alert severity="error">{exportError}</Alert>}
            {hasActiveExport && <Alert action={<Button color="inherit" disabled={starting || canceling} onClick={() => void cancelExport()} startIcon={<X size={15} />}>Cancel export</Button>} severity="info">Preparing export…</Alert>}
            {deletionError && <Alert action={deleteWorkspace && !deletionImpact ? <Button color="inherit" onClick={() => void loadDeletionImpact(deleteWorkspace)}>Retry</Button> : undefined} severity="error">{deletionError}</Alert>}
            <TextField
              autoComplete="off"
              disabled={isDeleting}
              fullWidth
              helperText={`Type ${deleteWorkspace?.name ?? ''} exactly to confirm.`}
              label="Workspace name"
              onChange={(event) => setDeletionDraft(event.target.value)}
              value={deletionDraft}
            />
          </Box>
        </DialogContent>
        <DialogActions>
          <Button disabled={!deleteWorkspace || isDeleting || hasActiveExport || Boolean(exportJob)} onClick={() => deleteWorkspace && void startExport(deleteWorkspace)} startIcon={<Download size={16} />}>Export workspace</Button>
          <Button disabled={isDeleting || hasActiveExport || Boolean(exportJob)} onClick={() => setDeleteWorkspace(null)}>Cancel</Button>
          <Button color="error" disabled={!deletionImpact || isDeleting || hasActiveExport || Boolean(exportJob) || deletionDraft.trim() !== deleteWorkspace?.name} onClick={() => void permanentlyDelete()} startIcon={<Trash2 size={16} />} variant="contained">Delete permanently</Button>
        </DialogActions>
      </Dialog>
      <Dialog fullWidth maxWidth="xs" open={Boolean(readyWorkspace)} onClose={downloading ? undefined : closeReadyExport}>
        <DialogTitle>Workspace ZIP is ready</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontWeight: 600 }}>{readyWorkspace?.name}</Typography>
          <Typography color="text.secondary" sx={{ my: 1.5 }}>
            The ZIP includes spreadsheets, workspace data, and attachments. Extract it and open Start here.html.
          </Typography>
          {exportError && <Alert severity="error">{exportError}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button disabled={downloading} onClick={closeReadyExport}>Close</Button>
          <Button disabled={downloading} onClick={() => void downloadReadyExport()} startIcon={<Download size={16} />} variant="contained">Download ZIP</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function formatRole(role: string) {
  const trimmed = role.trim();
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}
