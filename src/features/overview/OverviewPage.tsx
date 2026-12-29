import { AgendaDisplaySelect } from '../agenda/AgendaDisplaySelect';
import { Alert, Box, Button, FormControl, IconButton, InputAdornment, InputLabel, MenuItem, Select, TextField, Typography, useMediaQuery } from '@mui/material';
import { ListTodo, Search, SearchX, X } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AgendaQuery, BoardDto, ColumnDto, TaskDto, TaskTagDto } from '../../models/kanban';
import type { AgendaBoardSummaryDto } from '../../models/agendaPaging';
import { TaskList } from '../../components/TaskList';
import type { KanbanApi } from '../../services/kanbanApi';
import { formatPriorityLabel, priorities } from '../shared/taskUtils';
import { useMyPlateWindow, type PlateViewport } from './useMyPlateWindow';
import { readViewportAnchor, restoreViewportAnchor } from '../shared/viewportAnchor';
import { AgendaBoardPicker } from '../shared/AgendaBoardPicker';
import { priorityColor, taskPriority } from '../shared/taskUtils';
import './OverviewPage.css';
import { ScrollContinuation } from '../shared/ScrollContinuation';

type OverviewPageProps = {
  agendaRefreshKey?: number;
  agendaAllWorkspaces: boolean;
  api: KanbanApi;
  boards: BoardDto[];
  columnsByBoard: Map<number, ColumnDto[]>;
  onOpenTask: (task: TaskDto) => void;
  selectedOpenTaskKey?: string;
  selectedWorkspaceId: number;
  tagCatalog: TaskTagDto[];
  tasks: TaskDto[];
};

export function OverviewPage({ agendaRefreshKey = 0, agendaAllWorkspaces, api, boards, columnsByBoard, onOpenTask, selectedOpenTaskKey = '', selectedWorkspaceId, tagCatalog }: OverviewPageProps) {
  const [query, setQuery] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const [boardSelection, setBoardSelection] = useState<{ api: KanbanApi; owner: string; board: AgendaBoardSummaryDto | null }>();
  const [priority, setPriority] = useState('All');
  const [includeArchived, setIncludeArchived] = useState(false);
  const scope = agendaAllWorkspaces ? 'all' : 'current';
  const owner = `${scope}:${selectedWorkspaceId}`;
  const board = boardSelection?.api === api && boardSelection.owner === owner ? boardSelection.board : null;
  const useCompactSearchPlaceholder = useMediaQuery('(max-width:520px)');
  const hasFilters = Boolean(query.trim() || board || priority !== 'All' || includeArchived);
  const resetFilters = () => {
    setQuery('');
    setBoardSelection(undefined);
    setPriority('All');
    setIncludeArchived(false);
    searchInput.current?.focus();
  };

  const panel = useRef<HTMLDivElement>(null);
  const inputVersion = useRef(0);
  const beginningInputVersion = useRef(0);
  const explicitViewport = useRef<PlateViewport | null>(null);
  const taskQuery = useMemo<AgendaQuery>(() => ({
      scope, workspaceId: selectedWorkspaceId, boardId: board?.id, includeArchived,
      priority: priority === 'All' ? undefined : priority, query,
    }), [selectedWorkspaceId, scope, board?.id, includeArchived, priority, query]);
  const paging = useMyPlateWindow(api, taskQuery, agendaRefreshKey, () => {
    const anchor = explicitViewport.current ?? readViewportAnchor(panel.current, 'data-task-id');
    if (!anchor) return null;
    const focused = document.activeElement?.closest<HTMLElement>('[data-task-id]') ?? null;
    const focusedId = panel.current?.contains(focused) ? Number(focused?.dataset.taskId) : 0;
    const selected = Number(selectedOpenTaskKey.split(':').at(-1));
    return { ...anchor, inputVersion: explicitViewport.current?.inputVersion ?? inputVersion.current,
      pinnedIds: [focusedId, selected].filter((id): id is number => Number.isSafeInteger(id) && (id ?? 0) > 0) };
  }, query ? 250 : 0);

  useLayoutEffect(() => {
    const result = paging.restoration;
    if (!result || result.state.loading || result.state.error) return;
    if (result.beginning && beginningInputVersion.current === inputVersion.current) panel.current?.scrollTo(0, 0);
    else if (result.viewport?.inputVersion === inputVersion.current)
      restoreViewportAnchor(panel.current, 'data-task-id', result.viewport);
  }, [paging.restoration]);

  const navigate = async (reverse: boolean) => {
    if (paging.state?.refreshRequired) beginningInputVersion.current = inputVersion.current;
    const items = paging.state?.items;
    const id = reverse ? items?.[0]?.id : items?.at(-1)?.id;
    const row = panel.current?.querySelector<HTMLElement>(`[data-task-id="${id}"]`);
    explicitViewport.current = id ? { id, offset: row?.getBoundingClientRect().top ?? 0, inputVersion: inputVersion.current } : null;
    try { await (reverse ? paging.previous() : paging.more()); }
    finally { explicitViewport.current = null; }
  };
  const beginTasks = () => {
    beginningInputVersion.current = inputVersion.current;
    return paging.beginning();
  };
  const moreTasks = () => {
    if (paging.state?.refreshRequired) beginningInputVersion.current = inputVersion.current;
    return paging.more();
  };
  const observeInput = () => { inputVersion.current++; };
  const showEmptyState = paging.state?.loaded && !paging.state.items.length && !paging.state.loading
    && !paging.state.error && !paging.state.refreshRequired && !paging.state.hasPrevious && !paging.state.hasMore;

  const priorityGroups: { label: string; color: string; tasks: TaskDto[] }[] = [];
  for (const task of paging.state?.items ?? []) {
    const label = formatPriorityLabel(taskPriority(task));
    const last = priorityGroups[priorityGroups.length - 1];
    if (last?.label === label) last.tasks.push(task);
    else priorityGroups.push({ label, color: priorityColor(taskPriority(task)), tasks: [task] });
  }

  return (
    <div className="page-frame overview-page">
      <Box className="overview-heading">
        <Typography variant="h1">My Plate</Typography>
        <Typography color="text.secondary">A consolidated view of tasks across every board.</Typography>
      </Box>
      <Box className="overview-toolbar"><AgendaDisplaySelect page="overview" />
        <TextField className="wide-search overview-search" inputRef={searchInput} onChange={event => setQuery(event.target.value)}
          placeholder={useCompactSearchPlaceholder ? 'Search tasks' : 'Search title, notes, or tags'} size="small"
          slotProps={{
            htmlInput: { 'aria-label': 'Search tasks' },
            input: {
              startAdornment: <InputAdornment position="start"><Search size={16} /></InputAdornment>,
              endAdornment: query ? (
                <InputAdornment position="end">
                  <IconButton aria-label="Clear task search" size="small" onClick={() => {
                    setQuery('');
                    searchInput.current?.focus();
                  }}><X size={16} /></IconButton>
                </InputAdornment>
              ) : undefined,
            },
          }} value={query} />
        <Box className="overview-filters">
          <AgendaBoardPicker key={owner} api={api} scope={scope} workspaceId={selectedWorkspaceId} selected={board}
            onSelect={selected => setBoardSelection({ api, owner, board: selected })} />
          <FormControl size="small" sx={{ minWidth: 150 }}>
            <InputLabel>Priority</InputLabel>
            <Select label="Priority" inputProps={{ 'aria-label': 'Priority' }} value={priority} onChange={(event) => setPriority(event.target.value)}>
              <MenuItem value="All">All priorities</MenuItem>
              {priorities.map((item) => (
                <MenuItem key={item} value={item}>
                  {formatPriorityLabel(item)}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          <FormControl size="small" sx={{ minWidth: 150 }}>
            <InputLabel>Archive</InputLabel>
            <Select label="Archive" inputProps={{ 'aria-label': 'Archive' }} value={includeArchived ? 'all' : 'active'} onChange={(event) => setIncludeArchived(event.target.value === 'all')}>
              <MenuItem value="active">Active only</MenuItem>
              <MenuItem value="all">Include archived</MenuItem>
            </Select>
          </FormControl>
        </Box>
      </Box>

      {paging.state?.error && <Alert severity="warning">{paging.state.error}</Alert>}
      {paging.ready && (!paging.state || paging.state.loading) && (
        <Alert severity="info">Loading overview...</Alert>
      )}

      {paging.state?.loaded && <Typography aria-live="polite" className="overview-results-meta" component="p">
        <strong>{paging.state.totalCount ?? paging.state.items.length} {(paging.state.totalCount ?? paging.state.items.length) === 1 ? 'task' : 'tasks'}</strong>
        <span aria-hidden="true"> · </span>Sorted by priority, then due date
      </Typography>}
      <Box className="overview-results" ref={panel} data-retained-task-count={paging.state?.items.length ?? 0}
        onWheelCapture={observeInput} onTouchMoveCapture={observeInput} onPointerDownCapture={observeInput} onKeyDownCapture={observeInput}>
        {paging.state?.hasPrevious && <Box>
          <Button disabled={paging.state.loading} onClick={() => void navigate(true)}>Previous tasks</Button>
          <Button disabled={paging.state.loading || Boolean(selectedOpenTaskKey)} onClick={() => void beginTasks()}>Beginning of tasks</Button>
        </Box>}
        {showEmptyState && (
          <Box className="soft-empty overview-empty">
            {hasFilters ? <SearchX aria-hidden="true" size={24} /> : <ListTodo aria-hidden="true" size={24} />}
            <Typography role="status">{hasFilters ? 'No tasks match the current filters.' : 'No active tasks.'}</Typography>
            {hasFilters
              ? <Button onClick={resetFilters} variant="outlined">Reset filters</Button>
              : <Typography color="text.secondary" variant="body2">Add a task from Today or Boards to see it here.</Typography>}
          </Box>
        )}
        {paging.state?.loaded && priorityGroups.map(group => <section aria-label={group.label} className="overview-priority-group" key={group.label}>
            <h2 className="overview-priority-heading"><span aria-hidden="true" className="overview-priority-dot" style={{ backgroundColor: group.color }} />
              {group.label}<span className="overview-priority-count">{group.tasks.length}</span></h2>
            <TaskList agenda={api ? { api, page: 'overview' } : undefined} boards={boards} columnsByBoard={columnsByBoard} currentWorkspaceId={selectedWorkspaceId} emptyText="No tasks match the current filters."
              onOpenTask={onOpenTask} selectedOpenTaskKey={selectedOpenTaskKey} tagCatalog={tagCatalog} tasks={group.tasks} />
          </section>)}
        <ScrollContinuation state={paging.state} label="tasks" more={moreTasks} />
        {paging.state?.hasMore && <Button disabled={paging.state.loading} onClick={() => void navigate(false)}>Next tasks</Button>}
      </Box>
    </div>
  );
}
