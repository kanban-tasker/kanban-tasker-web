import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  IconButton,
  InputAdornment,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { ArrowLeft, CalendarClock, CheckCircle2, Download, ListChecks, RefreshCcw, Search, ShieldCheck, Star, X } from 'lucide-react';
import type {
  MicrosoftTodoAddOptions,
  MicrosoftTodoSnapshotDto,
  MicrosoftTodoStatusDto,
  MicrosoftTodoTaskDto,
  WorkspaceDto,
} from '../../models/kanban';
import { KanbanApi, KanbanApiError } from '../../services/kanbanApi';
import { formatPriorityLabel } from '../shared/taskUtils';
import { DestinationPicker, type Destination } from '../shared/DestinationPicker';
import type { CatalogRead } from '../shared/useCatalogWindow';
import { MicrosoftTodoConnectionDialogs } from './MicrosoftTodoConnectionDialogs';

type MicrosoftTodoPageProps = {
  accountKey: string;
  api: KanbanApi;
  currentWorkspaceId: number;
  isMicrosoftTodoAllowed: boolean;
  onBackToAccount?: () => void;
  onImported?: () => Promise<void> | void;
  workspaces: WorkspaceDto[];
};

type ImportState = {
  tasks: MicrosoftTodoTaskDto[];
} | null;

const priorities = ['None', 'Low', 'Medium', 'High', 'Critical'];
type SnapshotCache = { owner: string; key: number; snapshot: MicrosoftTodoSnapshotDto | null; savedAt: number };
const snapshotsByClient = new WeakMap<KanbanApi, SnapshotCache>();
let nextSnapshotOwner = 0;

function cacheFor(api: KanbanApi, accountKey: string): SnapshotCache {
  const existing = snapshotsByClient.get(api);
  if (existing?.owner === accountKey) return existing;
  const created = { owner: accountKey, key: ++nextSnapshotOwner, snapshot: null, savedAt: 0 };
  snapshotsByClient.set(api, created);
  return created;
}

export function MicrosoftTodoPage(props: MicrosoftTodoPageProps) {
  return <MicrosoftTodoAccountPage key={cacheFor(props.api, props.accountKey).key} {...props} />;
}

function MicrosoftTodoAccountPage({ accountKey, api, currentWorkspaceId, isMicrosoftTodoAllowed, onBackToAccount, onImported, workspaces }: MicrosoftTodoPageProps) {
  const cache = cacheFor(api, accountKey);
  const [snapshot, setSnapshot] = useState<MicrosoftTodoSnapshotDto | null>(cache.snapshot);
  const [error, setError] = useState('');
  const [needsConsent, setNeedsConsent] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<MicrosoftTodoStatusDto | null>(null);
  const [isStatusLoading, setIsStatusLoading] = useState(true);
  const [statusMessage, setStatusMessage] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [connectionDialogOpen, setConnectionDialogOpen] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const [selectedListId, setSelectedListId] = useState('all');
  const [showCompleted, setShowCompleted] = useState(false);
  const [onlyToday, setOnlyToday] = useState(false);
  const [onlyImportant, setOnlyImportant] = useState(false);
  const [onlyPlanned, setOnlyPlanned] = useState(false);
  const [selectedTask, setSelectedTask] = useState<MicrosoftTodoTaskDto | null>(null);
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(new Set());
  const [completionBusyIds, setCompletionBusyIds] = useState<Set<string>>(new Set());
  const [optimisticCompletedVisibleIds, setOptimisticCompletedVisibleIds] = useState<Set<string>>(new Set());
  const [importState, setImportState] = useState<ImportState>(null);
  const completedRemovalTimers = useRef<Map<string, number>>(new Map());
  const connectReturnMessage = useRef(readTodoConnectReturnMessage());
  const refreshPromise = useRef<Promise<void> | null>(null);

  const loadStatus = useCallback(async () => {
    setIsStatusLoading(true);
    setError('');
    try {
      const status = await api.getMicrosoftTodoStatus();
      setConnectionStatus(status);
      setNeedsConsent(!status.isConnected);
      if (!status.isConnected && connectReturnMessage.current) {
        setError(connectReturnMessage.current);
      }
      return status;
    } catch (exception) {
      if (isMicrosoftTodoConsentRequired(exception)) {
        setConnectionStatus(null);
        setNeedsConsent(true);
      } else {
        setError(toTodoErrorMessage(exception));
      }
      return null;
    } finally {
      setIsStatusLoading(false);
    }
  }, [api]);

  const refresh = useCallback(async (force = false) => {
    if (!isMicrosoftTodoAllowed) {
      return;
    }

    if (refreshPromise.current) {
      return refreshPromise.current;
    }

    const hasCached = cache.snapshot && cache.snapshot.tasks.length > 0;
    const isFresh = Date.now() - cache.savedAt < 3 * 60 * 1000;
    if (!force && hasCached && isFresh) {
      const cached = cache.snapshot!;
      setSnapshot(cached);
      setStatusMessage(`${cached.tasks.length} Microsoft To Do tasks available to import.`);
      return;
    }

    refreshPromise.current = (async () => {
      setIsRefreshing(true);
      setError('');
      try {
        const refreshed = await api.refreshMicrosoftTodo();
        cache.snapshot = refreshed;
        cache.savedAt = Date.now();
        setConnectionStatus({
          canDisconnect: true,
          accountName: refreshed.accountName,
          isAvailable: true,
          isConnected: true,
          message: 'Microsoft To Do is connected.',
          requiresMicrosoftSignIn: false,
          lastRefreshAt: refreshed.summary.lastRefreshAt,
        });
        setNeedsConsent(false);
        setSnapshot(refreshed);
        setStatusMessage(`${refreshed.tasks.length} Microsoft To Do tasks available to import.`);
        setSelectedTask((current) => reconcileVisibleSelectedTask(current, refreshed.tasks));
      } catch (exception) {
        if (isMicrosoftTodoConsentRequired(exception)) {
          setConnectionStatus((current) => current ? { ...current, isConnected: false, requiresMicrosoftSignIn: true } : null);
          setConnectionDialogOpen(false);
          setNeedsConsent(true);
          setError(connectReturnMessage.current ?? 'Reconnect Microsoft To Do to restore access.');
        } else {
          setError(toTodoErrorMessage(exception));
        }
      } finally {
        setIsRefreshing(false);
        refreshPromise.current = null;
      }
    })();

    return refreshPromise.current;
  }, [api, isMicrosoftTodoAllowed]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (isMicrosoftTodoAllowed && (url.searchParams.get('todoError') || url.searchParams.get('todoConnected'))) {
      return;
    }

    void (async () => {
      const status = await loadStatus();
      if (isMicrosoftTodoAllowed && status?.isConnected) {
        await refresh();
      }
    })();
  }, [isMicrosoftTodoAllowed, loadStatus, refresh]);

  useEffect(() => {
    if (!isMicrosoftTodoAllowed) {
      return;
    }

    const url = new URL(window.location.href);
    const todoError = url.searchParams.get('todoError');
    const todoConnected = url.searchParams.get('todoConnected');
    if (!todoError && !todoConnected) {
      return;
    }

    if (todoError) {
      const message = toTodoConnectReturnMessage(todoError);
      connectReturnMessage.current = message;
      setNeedsConsent(true);
      setError(message);
      setStatusMessage('');
    } else if (todoConnected) {
      connectReturnMessage.current = null;
      setNeedsConsent(false);
      setError('');
      setStatusMessage('Microsoft To Do connected.');
      void loadStatus();
      void refresh(true);
    }

    url.searchParams.delete('todoError');
    url.searchParams.delete('todoConnected');
    window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
  }, [isMicrosoftTodoAllowed, loadStatus, refresh]);

  useEffect(() => () => {
    completedRemovalTimers.current.forEach((timer) => window.clearTimeout(timer));
    completedRemovalTimers.current.clear();
  }, []);

  const lists = snapshot?.lists ?? [];
  const tasks = snapshot?.tasks ?? [];
  const isInitialLoading = isRefreshing && !snapshot && !needsConsent && !error;
  const canDisconnect = connectionStatus?.canDisconnect ?? connectionStatus?.isConnected ?? false;
  const connectedAccountName = connectionStatus?.isConnected && !needsConsent
    ? connectionStatus.accountName || snapshot?.accountName || ''
    : '';
  const filteredTasks = useMemo(() => {
    const trimmedQuery = query.trim().toLowerCase();
    return tasks.filter((task) => {
      if (selectedListId !== 'all' && task.externalListId !== selectedListId) return false;
      if (!showCompleted && isCompleted(task) && !optimisticCompletedVisibleIds.has(taskKey(task))) return false;
      if (onlyImportant && task.importance !== 'high') return false;
      if (onlyPlanned && !task.dueAt && !task.startAt && !task.reminderAt) return false;
      if (onlyToday && !isToday(task.dueAt) && !isToday(task.startAt) && !isToday(task.reminderAt)) return false;
      if (!trimmedQuery) return true;
      return [task.title, task.body, task.externalListName, task.categories]
        .filter(Boolean)
        .some((value) => value!.toLowerCase().includes(trimmedQuery));
    });
  }, [lists, onlyImportant, onlyPlanned, onlyToday, optimisticCompletedVisibleIds, query, selectedListId, showCompleted, tasks]);

  const selectedBulkTasks = useMemo(
    () => tasks.filter((task) => selectedTaskIds.has(taskKey(task))),
    [selectedTaskIds, tasks],
  );
  const visibleSelectedTask = useMemo(
    () => selectedTask && filteredTasks.some((task) => taskKey(task) === taskKey(selectedTask))
      ? selectedTask
      : null,
    [filteredTasks, selectedTask],
  );

  useEffect(() => {
    if (!selectedTask) return;
    if (filteredTasks.some((task) => taskKey(task) === taskKey(selectedTask))) return;

    setSelectedTask(null);
  }, [filteredTasks, selectedTask]);

  const toggleCompleted = async (task: MicrosoftTodoTaskDto, completed: boolean) => {
    const key = taskKey(task);
    const previousTask = task;
    const optimisticTask: MicrosoftTodoTaskDto = { ...task, status: completed ? 'completed' : 'notStarted' };

    clearCompletedRemovalTimer(key);
    if (completed && !showCompleted) {
      keepCompletedTaskVisibleBriefly(key);
    } else {
      setOptimisticCompletedVisibleIds((current) => {
        if (!current.has(key)) return current;
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }

    setCompletionBusyIds((current) => new Set(current).add(key));
    setError('');
    upsertTask(optimisticTask);
    setSelectedTask((current) => current && taskKey(current) === key ? optimisticTask : current);

    try {
      const updated = await api.setMicrosoftTodoCompleted(task.externalListId, task.externalTaskId, completed);
      setNeedsConsent(false);
      upsertTask(updated);
      setSelectedTask((current) => current && taskKey(current) === key ? updated : current);
    } catch (exception) {
      clearCompletedRemovalTimer(key);
      setOptimisticCompletedVisibleIds((current) => {
        if (!current.has(key)) return current;
        const next = new Set(current);
        next.delete(key);
        return next;
      });
      upsertTask(previousTask);
      setSelectedTask((current) => current && taskKey(current) === key ? previousTask : current);

      if (isMicrosoftTodoConsentRequired(exception)) {
        setConnectionStatus((current) => current ? { ...current, isConnected: false, requiresMicrosoftSignIn: true } : null);
        setConnectionDialogOpen(false);
        setNeedsConsent(true);
        setError(connectReturnMessage.current ?? 'Reconnect Microsoft To Do to restore access.');
      } else {
        setError(toTodoErrorMessage(exception));
      }
    } finally {
      setCompletionBusyIds((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
  };

  const clearCompletedRemovalTimer = (key: string) => {
    const timer = completedRemovalTimers.current.get(key);
    if (!timer) return;

    window.clearTimeout(timer);
    completedRemovalTimers.current.delete(key);
  };

  const keepCompletedTaskVisibleBriefly = (key: string) => {
    setOptimisticCompletedVisibleIds((current) => {
      const next = new Set(current);
      next.add(key);
      return next;
    });

    const timer = window.setTimeout(() => {
      completedRemovalTimers.current.delete(key);
      setOptimisticCompletedVisibleIds((current) => {
        if (!current.has(key)) return current;
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }, 220);

    completedRemovalTimers.current.set(key, timer);
  };

  const upsertTask = (task: MicrosoftTodoTaskDto) => {
    setSnapshot((current) => {
      if (!current) return current;
      const nextTasks = upsertByKey(current.tasks, task);
      const next = { ...current, tasks: nextTasks, summary: { ...current.summary, cachedTaskCount: nextTasks.length } };
      cache.snapshot = next;
      cache.savedAt = Date.now();
      return next;
    });
  };

  const toggleBulkSelection = (task: MicrosoftTodoTaskDto, checked: boolean) => {
    setSelectedTaskIds((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(taskKey(task));
      } else {
        next.delete(taskKey(task));
      }
      return next;
    });
  };

  const connectMicrosoftTodo = async () => {
    if (!isMicrosoftTodoAllowed) {
      setError('Microsoft To Do integration is included with the Personal plan.');
      return;
    }

    connectReturnMessage.current = null;
    setError('');
    setNeedsConsent(false);
    try {
      const response = await api.startMicrosoftTodoConnect(window.location.href);
      window.location.href = response.authorizeUrl;
    } catch (exception) {
      setNeedsConsent(true);
      setError(toTodoErrorMessage(exception));
    }
  };

  const disconnectMicrosoftTodo = async () => {
    setIsDisconnecting(true);
    setError('');
    try {
      const status = await api.disconnectMicrosoftTodo();
      completedRemovalTimers.current.forEach((timer) => window.clearTimeout(timer));
      completedRemovalTimers.current.clear();
      cache.snapshot = null;
      cache.savedAt = 0;
      setSnapshot(null);
      setSelectedTask(null);
      setSelectedTaskIds(new Set());
      setOptimisticCompletedVisibleIds(new Set());
      setConnectionStatus(status);
      setNeedsConsent(true);
      setStatusMessage(status.message || 'Microsoft To Do disconnected.');
      setDisconnectOpen(false);
    } catch (exception) {
      setError(toTodoErrorMessage(exception));
    } finally {
      setIsDisconnecting(false);
    }
  };

  const connectionDialogs = (
    <MicrosoftTodoConnectionDialogs
      accountName={connectionStatus?.accountName || ''}
      connectionOpen={connectionDialogOpen}
      disconnectOpen={disconnectOpen}
      error={error}
      isConnected={Boolean(connectionStatus?.isConnected && !needsConsent)}
      isDisconnecting={isDisconnecting}
      onCloseConnection={() => setConnectionDialogOpen(false)}
      onCloseDisconnect={() => setDisconnectOpen(false)}
      onConfirmDisconnect={() => {
        setConnectionDialogOpen(false);
        setDisconnectOpen(true);
      }}
      onDisconnect={() => void disconnectMicrosoftTodo()}
    />
  );

  const accountNavigation = onBackToAccount && (
    <Button onClick={onBackToAccount} startIcon={<ArrowLeft size={16} />} sx={{ alignSelf: 'flex-start', flexShrink: 0 }}>
      Back to Account
    </Button>
  );

  if (!isMicrosoftTodoAllowed) {
    return (
      <Box className="todo-page">
        {accountNavigation}
        <Box className="todo-page-header">
          <Box className="todo-heading">
            <Box className="todo-heading-icon"><ListChecks size={22} /></Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="h1">Import from Microsoft To Do (Beta)</Typography>
              <Typography color="text.secondary" variant="body2">
                Copy tasks to a Kanban board. Later changes won’t sync with Microsoft To Do.
              </Typography>
            </Box>
          </Box>
        </Box>
        <Box className="todo-consent-card">
          <Box className="todo-consent-icon"><ShieldCheck size={18} /></Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontWeight: 750 }}>Personal plan integration</Typography>
            <Typography color="text.secondary" variant="body2">
              Microsoft To Do integration is included with the Personal plan. You can still disconnect an existing connection.
            </Typography>
          </Box>
        </Box>
        <Stack spacing={1.5}>
          {error && <Alert severity="warning">{error}</Alert>}
          {statusMessage && <Alert severity="success">{statusMessage}</Alert>}
          {isStatusLoading
            ? <Typography color="text.secondary" role="status">Checking Microsoft To Do connection...</Typography>
            : connectionStatus && (
              <Typography color="text.secondary">
                {canDisconnect
                  ? connectionStatus.isConnected ? 'Microsoft To Do is connected.' : 'This connection needs attention. You can disconnect it here.'
                  : 'No Microsoft To Do account is connected.'}
              </Typography>
            )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
            {canDisconnect && (
              <Button onClick={() => setConnectionDialogOpen(true)} startIcon={<ShieldCheck size={16} />} variant="outlined">
                Manage connection
              </Button>
            )}
            <Button
              disabled={isStatusLoading || isDisconnecting}
              onClick={() => void loadStatus()}
              startIcon={<RefreshCcw size={16} />}
              sx={{ maxWidth: '100%', whiteSpace: 'normal' }}
              variant="outlined"
            >
              Refresh connection status
            </Button>
          </Stack>
        </Stack>
        {connectionDialogs}
      </Box>
    );
  }

  return (
    <Box className="todo-page">
      {accountNavigation}
      <Box className="todo-toolbar">
        <Box className="todo-page-header">
          <Box className="todo-heading">
            <Box className="todo-heading-icon">
              <ListChecks size={22} />
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="h1">Import from Microsoft To Do (Beta)</Typography>
              <Typography color="text.secondary" variant="body2">
                {connectedAccountName
                  ? `Connected as ${connectedAccountName}. Imported tasks won’t sync with Microsoft To Do.`
                  : 'Copy tasks to a Kanban board. Later changes won’t sync with Microsoft To Do.'}
              </Typography>
            </Box>
          </Box>
        </Box>
        <Box className="todo-toolbar-actions">
          {canDisconnect && (
            <Button className="todo-toolbar-action" onClick={() => setConnectionDialogOpen(true)} startIcon={<ShieldCheck size={16} />} variant="outlined">
              Manage connection
            </Button>
          )}
          <Tooltip title="Refresh Microsoft To Do">
            <span className="todo-toolbar-action">
              <Button disabled={isRefreshing} onClick={() => void refresh(true)} startIcon={<RefreshCcw size={17} />} variant="outlined">
                Refresh
              </Button>
            </span>
          </Tooltip>
        </Box>

        <Box className="todo-filter-bar">
          <FormControl className="todo-list-filter" size="small">
            <Typography className="todo-field-label" id="todo-list-filter-label" component="label" variant="caption">
              List
            </Typography>
            <Select labelId="todo-list-filter-label" onChange={(event) => setSelectedListId(event.target.value)} value={selectedListId}>
              <MenuItem value="all">All lists</MenuItem>
              {lists.map((list) => (
                <MenuItem key={list.externalListId} value={list.externalListId}>{list.displayName}</MenuItem>
              ))}
            </Select>
          </FormControl>
          <TextField
            className="todo-filter-search"
            inputRef={searchInput}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search Microsoft To Do"
            size="small"
            slotProps={{
              htmlInput: { 'aria-label': 'Search Microsoft To Do' },
              input: {
                startAdornment: <InputAdornment position="start"><Search aria-hidden="true" size={16} /></InputAdornment>,
                endAdornment: query && <InputAdornment position="end">
                  <IconButton aria-label="Clear task search" onClick={() => {
                    setQuery('');
                    searchInput.current?.focus();
                  }} size="small"><X aria-hidden="true" size={16} /></IconButton>
                </InputAdornment>,
              },
            }}
            value={query}
          />
          <Button aria-pressed={onlyToday} className="todo-filter-button" onClick={() => setOnlyToday((value) => !value)} variant={onlyToday ? 'contained' : 'outlined'}>Today</Button>
          <Button aria-pressed={onlyImportant} className="todo-filter-button" onClick={() => setOnlyImportant((value) => !value)} variant={onlyImportant ? 'contained' : 'outlined'}>Important</Button>
          <Button aria-pressed={onlyPlanned} className="todo-filter-button planned" onClick={() => setOnlyPlanned((value) => !value)} variant={onlyPlanned ? 'contained' : 'outlined'}>Planned</Button>
          <FormControlLabel control={<Checkbox checked={showCompleted} onChange={(_, checked) => setShowCompleted(checked)} />} label="Completed" />
        </Box>
      </Box>

      <Box className="todo-import-bar">
        <Box className="todo-import-copy">
          <Typography sx={{ fontWeight: 750 }}>Import to Kanban</Typography>
          <Typography color="text.secondary" variant="caption">
            {isRefreshing ? 'Refreshing...' : statusMessage || (snapshot ? `${tasks.length} Microsoft To Do tasks available to import.` : 'Refresh to browse Microsoft To Do tasks you can import.')}
          </Typography>
        </Box>
        <Box className="todo-import-actions">
          <Chip label={selectedBulkTasks.length ? `${selectedBulkTasks.length} selected` : 'No tasks selected'} />
          <Button disabled={selectedBulkTasks.length === 0} onClick={() => setImportState({ tasks: selectedBulkTasks })} startIcon={<Download size={16} />} variant="contained">
            Import selected
          </Button>
          <Button disabled={selectedTaskIds.size === 0} onClick={() => setSelectedTaskIds(new Set())}>Clear</Button>
        </Box>
      </Box>

      {needsConsent && !connectionStatus?.isConnected && (
        <Box className="todo-consent-card">
          <Box className="todo-consent-icon">
            <ShieldCheck size={18} />
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontWeight: 750 }}>Connect Microsoft To Do</Typography>
            <Typography color="text.secondary" variant="body2">
              Allow Kanban Tasker to read To Do tasks and import them into Kanban.
            </Typography>
          </Box>
          <Button onClick={() => void connectMicrosoftTodo()} variant="contained">
            Connect
          </Button>
        </Box>
      )}
      {error && <Alert severity="warning">{error}</Alert>}

      <Box className="todo-layout">
        <Box className="todo-list-panel">
          {isInitialLoading ? (
            <Box className="todo-empty-state todo-loading-state">
              <CircularProgress size={34} thickness={4} />
              <Typography variant="h2">Loading Microsoft To Do tasks</Typography>
              <Typography color="text.secondary">Fetching your latest tasks without changing Kanban.</Typography>
            </Box>
          ) : filteredTasks.length === 0 ? (
            <Box className="todo-empty-state">
              <ListChecks size={44} />
              <Typography variant="h2">No Microsoft To Do tasks here</Typography>
              <Typography color="text.secondary">Refresh or change filters to browse tasks you can import.</Typography>
            </Box>
          ) : (
            filteredTasks.map((task) => {
              const key = taskKey(task);
              const completed = isCompleted(task);
              return (
                <Box className={`todo-row${completed ? ' completed' : ''}`} key={key} onClick={() => setSelectedTask(task)}>
                  <Checkbox
                    checked={completed}
                    disabled={completionBusyIds.has(key)}
                    onChange={(event) => {
                      event.stopPropagation();
                      void toggleCompleted(task, event.target.checked);
                    }}
                    onClick={(event) => event.stopPropagation()}
                  />
                  <Box className="todo-row-main">
                    <Typography className="todo-row-title">{task.title}</Typography>
                    {task.body && <Typography color="text.secondary" noWrap>{task.body}</Typography>}
                    <Stack direction="row" spacing={0.7} sx={{ mt: 0.8, flexWrap: 'wrap' }}>
                      <Chip label={`List: ${task.externalListName || 'Tasks'}`} size="small" />
                      {task.dueAt && <Chip icon={<CalendarClock size={13} />} label={formatShortDate(task.dueAt)} size="small" />}
                      {task.importance === 'high' && <Chip className="todo-important-chip" icon={<Star size={13} />} label="Important" size="small" />}
                      {task.checklistCount > 0 && <Chip label={`${task.completedChecklistCount}/${task.checklistCount} steps`} size="small" />}
                    </Stack>
                  </Box>
                  <Stack className="todo-row-actions" direction="row" spacing={1}>
                    <Button onClick={(event) => { event.stopPropagation(); setImportState({ tasks: [task] }); }} startIcon={<Download size={16} />} variant="outlined">
                      Import
                    </Button>
                    <Checkbox
                      checked={selectedTaskIds.has(key)}
                      onChange={(event) => {
                        event.stopPropagation();
                        toggleBulkSelection(task, event.target.checked);
                      }}
                      onClick={(event) => event.stopPropagation()}
                      slotProps={{ input: { 'aria-label': `Select ${task.title} for bulk import` } }}
                    />
                  </Stack>
                </Box>
              );
            })
          )}
        </Box>

        <Box className="todo-detail-panel">
          {visibleSelectedTask ? (
            <>
              <Typography color="text.secondary" variant="caption">Selected To Do task</Typography>
              <Typography variant="h2">{visibleSelectedTask.title}</Typography>
              <Stack direction="row" spacing={0.7} sx={{ flexWrap: 'wrap' }}>
                <Chip label={`List: ${visibleSelectedTask.externalListName || 'Tasks'}`} size="small" />
                {isCompleted(visibleSelectedTask) && <Chip color="success" icon={<CheckCircle2 size={14} />} label="Completed" size="small" />}
                {visibleSelectedTask.importance === 'high' && <Chip className="todo-important-chip" icon={<Star size={13} />} label="Important" size="small" />}
              </Stack>
              {visibleSelectedTask.body && <Typography className="todo-detail-body">{visibleSelectedTask.body}</Typography>}
              <Box className="todo-detail-grid">
                {visibleSelectedTask.dueAt && <DetailItem label="Due" value={formatDate(visibleSelectedTask.dueAt)} />}
                {visibleSelectedTask.startAt && <DetailItem label="Starts" value={formatDate(visibleSelectedTask.startAt)} />}
                {visibleSelectedTask.reminderAt && <DetailItem label="Reminder" value={formatDate(visibleSelectedTask.reminderAt)} />}
                {visibleSelectedTask.checklistCount > 0 && <DetailItem label="Checklist" value={`${visibleSelectedTask.completedChecklistCount}/${visibleSelectedTask.checklistCount}`} />}
              </Box>
              <Button className="todo-detail-import" onClick={() => setImportState({ tasks: [visibleSelectedTask] })} startIcon={<Download size={17} />} variant="contained">
                Import to Kanban
              </Button>
            </>
          ) : (
            <Box className="todo-empty-state compact">
              <Typography variant="h2">Select a To Do task</Typography>
              <Typography color="text.secondary">View details and actions here.</Typography>
            </Box>
          )}
        </Box>
      </Box>

      <ImportDialog
        api={api}
        currentWorkspaceId={currentWorkspaceId}
        importState={importState}
        onClose={() => setImportState(null)}
        onImported={async () => {
          setImportState(null);
          setSelectedTaskIds(new Set());
          await onImported?.();
        }}
        workspaces={workspaces}
      />
      {connectionDialogs}
    </Box>
  );
}

function ImportDialog({
  api,
  currentWorkspaceId,
  importState,
  onClose,
  onImported,
  workspaces,
}: {
  api: KanbanApi;
  currentWorkspaceId: number;
  importState: ImportState;
  onClose: () => void;
  onImported: () => Promise<void>;
  workspaces: WorkspaceDto[];
}) {
  const [workspaceId, setWorkspaceId] = useState(currentWorkspaceId);
  const [boardId, setBoardId] = useState(0);
  const [columnName, setColumnName] = useState('');
  const [priority, setPriority] = useState('None');
  const [mapImportantToHigh, setMapImportantToHigh] = useState(true);
  const [preserveDates, setPreserveDates] = useState(true);
  const [workspace, setWorkspace] = useState<Destination | null>(null);
  const [board, setBoard] = useState<Destination | null>(null);
  const [column, setColumn] = useState<Destination | null>(null);
  const [destinationLoading, setDestinationLoading] = useState(false);
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const tasks = importState?.tasks ?? [];

  useEffect(() => {
    if (!importState) return;
    setWorkspaceId(currentWorkspaceId || workspaces[0]?.id || 0);
    setWorkspace(null);
    setBoard(null);
    setColumn(null);
    setBoardId(0);
    setColumnName('');
    setError('');
  }, [currentWorkspaceId, importState, workspaces]);

  useEffect(() => {
    if (!importState || workspaceId <= 0) return;
    const controller = new AbortController();
    setDestinationLoading(true);
    setBoard(null);
    setBoardId(0);
    setColumn(null);
    setColumnName('');
    void Promise.all([
      api.getWorkspace(workspaceId, controller.signal),
      api.getBoardsPage(workspaceId, { query: '', archive: 'all' }, null, controller.signal),
    ]).then(([current, page]) => {
      if (controller.signal.aborted) return;
      setWorkspace(current);
      setBoard(page.items[0] ?? null);
      setBoardId(page.items[0]?.id ?? 0);
    }).catch(exception => {
      if (!controller.signal.aborted) setError(toTodoErrorMessage(exception));
    }).finally(() => { if (!controller.signal.aborted) setDestinationLoading(false); });
    return () => controller.abort();
  }, [api, importState, workspaceId]);

  useEffect(() => {
    if (!importState || workspaceId <= 0 || boardId <= 0) return;
    const controller = new AbortController();
    setColumn(null);
    setColumnName('');
    void api.getConfiguredColumnsPage(workspaceId, boardId, '', null, controller.signal).then(page => {
      if (controller.signal.aborted) return;
      setColumn(page.items[0] ?? null);
      setColumnName(page.items[0]?.name ?? '');
    }).catch(exception => { if (!controller.signal.aborted) setError(toTodoErrorMessage(exception)); });
    return () => controller.abort();
  }, [api, boardId, importState, workspaceId]);

  const loadWorkspaces = useCallback((query: string, cursor: string | null, signal: AbortSignal, seek: CatalogRead) =>
    api.getWorkspacesPage({ query, archive: 'active' }, cursor, signal,
      { anchorWorkspaceId: seek.anchorId, beforeWorkspaceId: seek.beforeId }), [api]);
  const loadBoards = useCallback((query: string, cursor: string | null, signal: AbortSignal, seek: CatalogRead) =>
    api.getBoardsPage(workspaceId, { query, archive: 'all' }, cursor, signal,
      { anchorBoardId: seek.anchorId, beforeBoardId: seek.beforeId }), [api, workspaceId]);
  const loadColumns = useCallback((query: string, cursor: string | null, signal: AbortSignal, seek: CatalogRead) =>
    api.getConfiguredColumnsPage(workspaceId, boardId, query, cursor, signal,
      { anchorColumnId: seek.anchorId, beforeColumnId: seek.beforeId }), [api, workspaceId, boardId]);

  const importTasks = async () => {
    if (tasks.length === 0) return;
    const options: MicrosoftTodoAddOptions = { boardId, columnName, mapImportantToHigh, preserveDates, priority, workspaceId };
    setIsBusy(true);
    setError('');
    try {
      if (tasks.length === 1) {
        const task = tasks[0];
        await api.importMicrosoftTodoTask(task.externalListId, task.externalTaskId, options);
      } else {
        await api.importMicrosoftTodoTasks({
          options,
          tasks: tasks.map((task) => ({ listId: task.externalListId, taskId: task.externalTaskId })),
        });
      }

      await onImported();
    } catch (exception) {
      setError(toTodoErrorMessage(exception));
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <Dialog className="management-dialog" fullWidth maxWidth="sm" onClose={onClose} open={Boolean(importState)}>
      <DialogTitle>{tasks.length === 1 ? 'Import Microsoft To Do task' : `Import ${tasks.length} Microsoft To Do tasks`}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {error && <Alert severity="warning">{error}</Alert>}
          <Typography color="text.secondary">
            Import creates independent Kanban tasks. Future edits in Kanban and Microsoft To Do stay separate.
          </Typography>
          {destinationLoading && <Typography role="status">Loading import destination...</Typography>}
          <DestinationPicker label="Workspace" load={loadWorkspaces} selected={workspace} disabled={isBusy} onSelect={item => {
            setWorkspace(item);
            setWorkspaceId(item.id);
            setBoard(null);
            setBoardId(0);
            setColumn(null);
            setColumnName('');
            setError('');
          }} />
          <DestinationPicker label="Board" load={loadBoards} selected={board} disabled={isBusy || !workspace || destinationLoading} onSelect={item => {
            setBoard(item);
            setBoardId(item.id);
            setColumn(null);
            setColumnName('');
            setError('');
          }} />
          <DestinationPicker label="Column" load={loadColumns} selected={column} disabled={isBusy || !board || destinationLoading} onSelect={item => {
            setColumn(item);
            setColumnName(item.name);
            setError('');
          }} />
          <FormControl fullWidth>
            <InputLabel>Kanban priority</InputLabel>
            <Select label="Kanban priority" onChange={(event) => setPriority(event.target.value)} value={priority}>
              {priorities.map((item) => <MenuItem key={item} value={item}>{formatPriorityLabel(item)}</MenuItem>)}
            </Select>
          </FormControl>
          <FormControlLabel control={<Switch checked={mapImportantToHigh} onChange={(_, checked) => setMapImportantToHigh(checked)} />} label="Map important tasks to High priority" />
          <FormControlLabel control={<Switch checked={preserveDates} onChange={(_, checked) => setPreserveDates(checked)} />} label="Preserve Microsoft To Do dates and reminders" />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button disabled={isBusy || workspaceId <= 0 || boardId <= 0 || !columnName} onClick={importTasks} variant="contained">
          Import
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function DetailItem({ label, value }: { label: string; value: string }) {
  return (
    <Box>
      <Typography sx={{ fontWeight: 750 }}>{label}</Typography>
      <Typography color="text.secondary">{value}</Typography>
    </Box>
  );
}

function taskKey(task: MicrosoftTodoTaskDto) {
  return `${task.externalListId}:${task.externalTaskId}`;
}

function isCompleted(task: MicrosoftTodoTaskDto) {
  return task.status?.toLowerCase() === 'completed';
}

function isToday(value?: string) {
  if (!value) return false;
  const date = new Date(value);
  const now = new Date();
  return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
}

function upsertByKey(tasks: MicrosoftTodoTaskDto[], updated: MicrosoftTodoTaskDto) {
  const key = taskKey(updated);
  let found = false;
  const next = tasks.map((task) => {
    if (taskKey(task) !== key) return task;
    found = true;
    return updated;
  });
  return found ? next : [updated, ...next];
}

function reconcileVisibleSelectedTask(current: MicrosoftTodoTaskDto | null, tasks: MicrosoftTodoTaskDto[]) {
  if (!current) return null;
  return tasks.find((task) => taskKey(task) === taskKey(current)) ?? null;
}

function formatShortDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(new Date(value));
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function toTodoErrorMessage(exception: unknown) {
  if (isMicrosoftTodoConsentRequired(exception)) {
    return 'Connect Microsoft To Do before importing tasks.';
  }

  if (exception instanceof KanbanApiError && exception.status === 402 && exception.feature === 'integrations.microsoft_todo') {
    return 'Microsoft To Do integration is included with the Personal plan.';
  }

  if (exception instanceof KanbanApiError && exception.code === 'microsoft_todo_connection_conflict') {
    return 'That Microsoft To Do account is already connected to another Kanban account.';
  }

  return exception instanceof Error ? exception.message : 'Microsoft To Do is unavailable.';
}

function isMicrosoftTodoConsentRequired(exception: unknown) {
  return exception instanceof KanbanApiError &&
    exception.status === 409 &&
    (
      exception.code === 'microsoft_todo_connection_required' ||
      exception.code === 'microsoft_todo_connection_unavailable'
    );
}

function readTodoConnectReturnMessage() {
  const todoError = new URL(window.location.href).searchParams.get('todoError');
  return todoError ? toTodoConnectReturnMessage(todoError) : null;
}

function toTodoConnectReturnMessage(code: string) {
  if (code === 'connection_conflict') {
    return 'This Microsoft To Do account is already connected to another Kanban account. Disconnect it there first, or sign in to that Kanban account and link this sign-in method.';
  }

  return 'Microsoft To Do connection was canceled or failed. Try connecting again.';
}
