import { Alert, Box, Button, Chip, Dialog, DialogContent, DialogTitle, IconButton, Stack, Typography } from '@mui/material';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import type { BoardDto, ColumnDto, ScheduleAgendaDto, ScheduleDisplayMode, ScheduleOccurrenceDto, ScheduleViewMode, TaskDto, TaskTagDto } from '../../models/kanban';
import type { KanbanApi } from '../../services/kanbanApi';
import { useTaskCreation } from '../shared/useTaskCreation';
import { KanbanScheduler } from './components/KanbanScheduler';
import { SchedulerSidebar } from './components/SchedulerSidebar';
import { getVisibleRange, ScheduleDay } from './scheduleDates';
import type { SchedulerFilters } from './scheduleTypes';
import type { ScheduleProjectionStatus } from '../../models/schedulePaging';
import type { BoardWindowBookmark } from '../shared/BoundedBoardWindow';
import { restoreViewportAnchor } from '../shared/viewportAnchor';
import { ScheduleOccurrenceWindow, type ScheduleWindowState } from './ScheduleOccurrenceWindow';
import { ScrollContinuation } from '../shared/ScrollContinuation';
import { ScheduleProjectionReader } from './scheduleProjectionReader';
import { toLocalOffsetIso } from '../../utils/localOffsetDate';
import { schedulerTimeZone, useSchedulerTimeZone } from './useSchedulerTimeZone';

type SchedulerPageProps = {
  agendaRefreshKey?: number;
  agendaAllWorkspaces: boolean;
  api: KanbanApi;
  boards: BoardDto[];
  columnsByBoard: Map<number, ColumnDto[]>;
  onOpenTask: (task: TaskDto) => void;
  onStartTask: (task: TaskDto) => void;
  selectedWorkspaceId: number;
  tagCatalog: TaskTagDto[];
  tasks: TaskDto[];
};

const defaultFilters: SchedulerFilters = {
  boardId: 'all',
  columnName: '',
  excludeCompleted: false,
  priority: 'All',
  query: '',
  tag: '',
};

type ScheduleViewport = BoardWindowBookmark & { inputVersion: number };

export function SchedulerPage({ agendaRefreshKey = 0, agendaAllWorkspaces, api, onOpenTask, onStartTask, selectedWorkspaceId }: SchedulerPageProps) {
  const timeZoneId = useSchedulerTimeZone();
  const [calendarDate, setCalendarDate] = useState(() => ScheduleDay.fromLocal(new Date()).calendarDate);
  const selectedDate = useMemo(() => new ScheduleDay(
    calendarDate.getUTCFullYear(), calendarDate.getUTCMonth(), calendarDate.getUTCDate(),
  ), [calendarDate, timeZoneId]);
  const [viewMode, setViewMode] = useState<ScheduleViewMode>('Week');
  const [displayMode, setDisplayMode] = useState<ScheduleDisplayMode>('All');
  const owner = useRef({ api, workspaceId: selectedWorkspaceId, allWorkspaces: agendaAllWorkspaces });
  owner.current = { api, workspaceId: selectedWorkspaceId, allWorkspaces: agendaAllWorkspaces };
  const [filterState, setFilterState] = useState({ api, workspaceId: selectedWorkspaceId, filters: defaultFilters });
  const filters = filterState.api === api && filterState.workspaceId === selectedWorkspaceId ? filterState.filters : defaultFilters;
  const setFilters = (update: SetStateAction<SchedulerFilters>) => {
    if (owner.current.api !== api || owner.current.workspaceId !== selectedWorkspaceId) return;
    setFilterState(previous => ({ api, workspaceId: selectedWorkspaceId, filters: typeof update === 'function'
      ? update(previous.api === api && previous.workspaceId === selectedWorkspaceId ? previous.filters : defaultFilters) : update }));
  };
  const [boardLabel, setBoardLabel] = useState({ api, workspaceId: selectedWorkspaceId, id: 0, name: '' });
  const onBoardName = (id: number, name: string) => {
    if (owner.current.api === api && owner.current.workspaceId === selectedWorkspaceId) setBoardLabel({ api, workspaceId: selectedWorkspaceId, id, name });
  };
  const creation = useTaskCreation(api, selectedWorkspaceId, onStartTask,
    `${filters.boardId}:${filters.columnName}:${calendarDate.toISOString()}:${timeZoneId}`);
  const [agenda, setAgenda] = useState<ScheduleAgendaDto | null>(null);
  const [agendaError, setAgendaError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [schedulePage, setSchedulePage] = useState<ScheduleWindowState | null>(null);
  const [preparation, setPreparation] = useState<ScheduleProjectionStatus | null>(null);
  const scheduleController = useRef<ScheduleOccurrenceWindow | null>(null);
  const schedulePanel = useRef<HTMLDivElement | null>(null);
  const explicitBookmark = useRef<ScheduleViewport | null>(null);
  const inputVersion = useRef(0);
  const gestureUntil = useRef(0);
  const beginningInputVersion = useRef(0);
  const [restoration, setRestoration] = useState<{ key: object; viewport: ScheduleViewport | null; beginning?: boolean; inputVersion?: number } | null>(null);
  const [isFilterDialogOpen, setIsFilterDialogOpen] = useState(false);
  const debouncedState = useDebouncedValue(filterState, 200);
  const debouncedFilters = debouncedState.api === api && debouncedState.workspaceId === selectedWorkspaceId ? debouncedState.filters : defaultFilters;
  const queryKey = useMemo(() => ({}), [api, selectedWorkspaceId, agendaAllWorkspaces, agendaRefreshKey,
    selectedDate, viewMode, displayMode, debouncedFilters, timeZoneId]);
  const queryOwner = useRef(queryKey);
  queryOwner.current = queryKey;
  const [resultQuery, setResultQuery] = useState(queryKey);
  const activeFilters = [
    ...(filters.query ? [{ key: 'query', label: `Search: ${filters.query}`, clear: () => setFilters(current => ({ ...current, query: '' })) }] : []),
    ...(filters.boardId !== 'all' ? [{ key: 'board', label: `Board: ${boardLabel.api === api && boardLabel.workspaceId === selectedWorkspaceId && boardLabel.id === filters.boardId ? boardLabel.name : filters.boardId}`, clear: () => setFilters(current => ({ ...current, boardId: 'all', columnName: '' })) }] : []),
    ...(filters.columnName ? [{ key: 'column', label: `Column: ${filters.columnName}`, clear: () => setFilters(current => ({ ...current, columnName: '' })) }] : []),
    ...(filters.priority !== 'All' ? [{ key: 'priority', label: `Priority: ${filters.priority}`, clear: () => setFilters(current => ({ ...current, priority: 'All' })) }] : []),
    ...(filters.tag ? [{ key: 'tag', label: `Tag: ${filters.tag}`, clear: () => setFilters(current => ({ ...current, tag: '' })) }] : []),
    ...(filters.excludeCompleted ? [{ key: 'completed', label: 'Hide completed', clear: () => setFilters(current => ({ ...current, excludeCompleted: false })) }] : []),
  ];
  const detailRequest = useRef<AbortController | null>(null);
  const [resultOwner, setResultOwner] = useState(owner.current);
  const resultIsCurrent = resultQuery === queryKey && resultOwner.api === api && resultOwner.workspaceId === selectedWorkspaceId && resultOwner.allWorkspaces === agendaAllWorkspaces;
  const visibleAgenda = resultIsCurrent ? agenda : null;
  const visibleError = resultIsCurrent ? agendaError : '';
  const visiblePage = resultIsCurrent ? schedulePage : null;
  const visiblePreparation = resultIsCurrent ? preparation : null;
  const visibleLoading = resultIsCurrent && isLoading;
  const isAgendaContextReady = agendaAllWorkspaces || selectedWorkspaceId > 0;

  const observeInput = (gesture = false) => {
    inputVersion.current++;
    if (gesture) gestureUntil.current = Date.now() + 160;
  };

  const readBookmark = (): ScheduleViewport | null => {
    const viewport = explicitBookmark.current ?? readScheduleViewport(schedulePanel.current);
    if (!viewport) return null;
    const focused = document.activeElement instanceof HTMLElement
      ? document.activeElement.closest<HTMLElement>('[data-schedule-ordinal]') : null;
    const focusedId = schedulePanel.current?.contains(focused) ? Number(focused?.dataset.scheduleOrdinal) : 0;
    return { ...viewport, inputVersion: explicitBookmark.current?.inputVersion ?? inputVersion.current,
      pinnedIds: Number.isSafeInteger(focusedId) && focusedId > 0 ? [focusedId] : [] };
  };
  const bookmarkReader = useRef(readBookmark);
  bookmarkReader.current = readBookmark;

  useLayoutEffect(() => {
    const version = restoration?.beginning ? restoration.inputVersion : restoration?.viewport?.inputVersion;
    if (restoration?.key !== queryKey || version !== inputVersion.current
      || Date.now() < gestureUntil.current) return;
    if (restoration.beginning) {
      const first = schedulePanel.current?.querySelector<HTMLElement>('[data-schedule-ordinal]');
      const scroll = first?.closest<HTMLElement>('.scheduler-time-scroll');
      if (first && scroll) scroll.scrollBy(0, first.getBoundingClientRect().top - scroll.getBoundingClientRect().top);
      else first?.scrollIntoView({ block: 'nearest' });
    } else if (restoration.viewport) {
      restoreViewportAnchor(schedulePanel.current, 'data-schedule-ordinal', restoration.viewport);
    }
  }, [queryKey, restoration]);

  useEffect(() => {
    setFilterState(previous => previous.api === api && previous.workspaceId === selectedWorkspaceId
      ? previous : { api, workspaceId: selectedWorkspaceId, filters: defaultFilters });
  }, [api, selectedWorkspaceId]);

  useEffect(() => {
    return () => { detailRequest.current?.abort(); };
  }, [api, agendaAllWorkspaces, selectedWorkspaceId, selectedDate, viewMode]);

  useEffect(() => {
    let active = true;
    setResultOwner(owner.current);
    setResultQuery(queryKey);
    setSchedulePage(null);
    setPreparation(null);
    setAgenda(null);
    setRestoration(null);
    explicitBookmark.current = null;
    if (!isAgendaContextReady) {
      setAgendaError('');
      setIsLoading(false);
      return;
    }

    const range = getVisibleRange(selectedDate, viewMode);
    setAgendaError('');
    if (range.from.getTime() === range.to.getTime()) {
      setAgenda({ from: range.from.toISOString(), to: range.to.toISOString(), occurrences: [] });
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    const query = {
      boardId: debouncedFilters.boardId === 'all' ? undefined : debouncedFilters.boardId,
      columnName: debouncedFilters.columnName || undefined,
      displayMode,
      excludeCompleted: debouncedFilters.excludeCompleted,
      from: toLocalOffsetIso(range.from),
      priority: debouncedFilters.priority === 'All' ? undefined : debouncedFilters.priority,
      query: debouncedFilters.query || undefined,
      scope: agendaAllWorkspaces ? 'all' as const : 'current' as const,
      tag: debouncedFilters.tag || undefined,
      to: toLocalOffsetIso(range.to),
      timeZoneId,
      workspaceId: selectedWorkspaceId,
    };
    const reader = new ScheduleProjectionReader({
      readPage: (projectionId, cursor, signal, seek) => api.getSchedulePage(query, cursor, projectionId, signal, seek),
      readStatus: (projectionId, signal) => api.getScheduleProjection(projectionId, signal),
      preparing: value => { if (active && queryOwner.current === queryKey) setPreparation(value); },
    });
    const controller: ScheduleOccurrenceWindow = new ScheduleOccurrenceWindow(
      (seek, signal) => reader.load(seek.cursor, signal, {
        anchorOccurrenceOrdinal: seek.anchorId,
        beforeOccurrenceOrdinal: seek.beforeId,
        collectionVersion: seek.cursor !== null || seek.anchorId !== undefined || seek.beforeId !== undefined
          ? controller.snapshot().collectionVersion ?? undefined : undefined,
        requireReverse: true,
      }),
      () => bookmarkReader.current(),
      (state, viewport, beginning) => {
        if (!active || queryOwner.current !== queryKey || schedulerTimeZone() !== timeZoneId) return;
        setSchedulePage(state);
        setAgenda(state.loaded ? { from: query.from, to: query.to, occurrences: state.items.map(row => row.occurrence) } : null);
        setAgendaError(state.error ?? '');
        setIsLoading(state.loading);
        setRestoration(!state.loading && !state.error && (viewport || beginning)
          ? { key: queryKey, viewport: viewport as ScheduleViewport | null, beginning,
            inputVersion: beginning ? beginningInputVersion.current : undefined } : null);
      },
    );
    scheduleController.current = controller;
    void controller.refresh();
    return () => {
      active = false;
      controller.dispose();
      if (scheduleController.current === controller) scheduleController.current = null;
    };
  }, [agendaAllWorkspaces, agendaRefreshKey, api, displayMode, debouncedFilters, isAgendaContextReady, selectedDate, selectedWorkspaceId, viewMode, queryKey, timeZoneId]);

  const continueSchedule = async (direction: 'forward' | 'backward' | 'beginning', explicit = false) => {
    const current = scheduleController.current;
    if (!resultIsCurrent || queryOwner.current !== queryKey || !current || current.snapshot().loading) return false;
    const state = current.snapshot();
    if (direction === 'beginning' || state.refreshRequired) {
      explicitBookmark.current = null;
      beginningInputVersion.current = inputVersion.current;
      gestureUntil.current = 0;
      await current.beginning();
      return true;
    }
    if (explicit) {
      const id = direction === 'backward' ? state.items[0]?.id : state.items.at(-1)?.id;
      const element = schedulePanel.current?.querySelector<HTMLElement>(`[data-schedule-ordinal="${id}"]`);
      explicitBookmark.current = id ? { id, offset: element?.getBoundingClientRect().top ?? 0,
        inputVersion: inputVersion.current } : null;
    }
    try {
      if (state.error) { await current.refresh(); return true; }
      if (direction === 'backward') { await current.loadPrevious(); return true; }
      return await current.loadMore();
    } finally {
      explicitBookmark.current = null;
    }
  };

  const openOccurrence = async (occurrence: ScheduleOccurrenceDto) => {
    if (!resultIsCurrent || queryOwner.current !== queryKey) return;
    creation.cancel();
    detailRequest.current?.abort();
    const read = new AbortController();
    detailRequest.current = read;
    const captured = owner.current;
    const owns = () => !read.signal.aborted && detailRequest.current === read && owner.current.api === captured.api
      && owner.current.workspaceId === captured.workspaceId && owner.current.allWorkspaces === captured.allWorkspaces
      && queryOwner.current === queryKey;
    try {
      const task = await api.getTask(occurrence.taskId, occurrence.workspaceId, read.signal);
      if (!owns()) return;
      if (task.id !== occurrence.taskId || task.boardId !== occurrence.boardId
        || 'workspaceId' in task && task.workspaceId !== occurrence.workspaceId) {
        throw new Error('The task response does not match this scheduled entry.');
      }
      const scopedTask = {
        ...task,
        workspaceId: occurrence.workspaceId,
        workspaceName: occurrence.workspaceName,
      };
      setAgendaError('');
      onOpenTask(scopedTask);
    } catch (exception) {
      if (owns()) setAgendaError(exception instanceof Error ? exception.message : 'Task could not open.');
    }
  };

  const createAtSlot = (slot: Date) => {
    detailRequest.current?.abort();
    const start = slot.toISOString();
    const end = new Date(slot.getTime() + 30 * 60_000);
    void creation.start(task => ({
      ...task,
      dueAt: start,
      endAt: end.toISOString(),
      startAt: start,
    }), filters.boardId === 'all' ? undefined : filters.boardId, filters.columnName || undefined);
  };

  return (
    <div className="page-frame scheduler-page" ref={schedulePanel}
      data-schedule-retained-count={visiblePage?.items.length ?? 0}
      onWheelCapture={() => observeInput(true)} onTouchMoveCapture={() => observeInput(true)}
      onPointerDownCapture={() => observeInput()} onKeyDownCapture={() => observeInput()}>
      <Box className="scheduler-page-heading">
        <Stack spacing={0.5} sx={{ minWidth: 0 }}>
          <Typography variant="h1">Scheduler</Typography>
          <Typography color="text.secondary">Time-based task planning across your boards.</Typography>
        </Stack>
        <Button
          className="scheduler-mobile-filters-button"
          onClick={() => setIsFilterDialogOpen(true)}
          startIcon={<SlidersHorizontal size={16} />}
          variant="outlined"
        >
          Filters
        </Button>
      </Box>
      {creation.error && <Alert severity="warning">{creation.error} Your existing task draft is unchanged.</Alert>}
      {creation.busy && <Alert severity="info">Loading task destination...</Alert>}
      {activeFilters.length > 0 && (
        <Box className="view-summary scheduler-filter-summary" aria-label="Active schedule filters">
          {activeFilters.map(filter => <Chip key={filter.key} size="small" label={filter.label} onDelete={filter.clear} />)}
          <Button size="small" onClick={() => setFilters(defaultFilters)}>Clear filters</Button>
        </Box>
      )}
      <Box className="scheduler-layout">
        <SchedulerSidebar api={api} workspaceId={selectedWorkspaceId} filters={filters} onFiltersChange={setFilters} onBoardName={onBoardName} />
        <Box className="scheduler-results">
          {visibleError && (
            <Alert severity="warning">
              Schedule could not load{agendaAllWorkspaces ? ' across all workspaces' : ''}. {visibleError}
              <Button disabled={visibleLoading} onClick={() => void continueSchedule('forward')}>Check schedule again</Button>
            </Alert>
          )}
          {visiblePage?.hasMore && <Alert severity="info" role="status">
            More scheduled entries remain in this date range. Scroll to continue loading.
          </Alert>}
          {visiblePage?.loaded && <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', alignItems: 'center' }} aria-label="Schedule entry window">
            <Typography variant="body2">Showing {visiblePage.items.length}{visiblePage.totalCount !== null ? ` of ${visiblePage.totalCount}` : ''} scheduled entries</Typography>
            {visiblePage.hasPrevious && <>
              <Button disabled={visibleLoading} onClick={() => void continueSchedule('backward', true)}>Previous scheduled entries</Button>
              <Button disabled={visibleLoading} onClick={() => void continueSchedule('beginning')}>Start of scheduled entries</Button>
            </>}
            {visiblePage.hasMore && <Button disabled={visibleLoading} onClick={() => void continueSchedule('forward', true)}>Next scheduled entries</Button>}
          </Stack>}
          <KanbanScheduler
            displayMode={displayMode}
            hasError={Boolean(visibleError || visiblePage?.hasMore || visiblePage?.hasPrevious)}
            isInitialLoading={visibleAgenda === null && !visibleError}
            isRefreshing={Boolean(visibleLoading || visiblePreparation) && visibleAgenda !== null}
            occurrences={visibleAgenda?.occurrences ?? []}
            onCreate={createAtSlot}
            onDisplayModeChange={setDisplayMode}
            onOpen={(occurrence) => void openOccurrence(occurrence)}
            onSelectedDateChange={day => setCalendarDate(day.calendarDate)}
            onViewModeChange={setViewMode}
            selectedDate={selectedDate}
            viewMode={viewMode}
          />
        </Box>
      </Box>
      <ScrollContinuation state={visiblePage} label="scheduled entries" silentLoading more={() => continueSchedule('forward')} />
      <Dialog
        className="scheduler-filter-dialog"
        fullWidth
        maxWidth="xs"
        onClose={() => setIsFilterDialogOpen(false)}
        open={isFilterDialogOpen}
      >
        <DialogTitle className="scheduler-filter-dialog-title">
          Filters
          <IconButton
            aria-label="Close filters"
            className="scheduler-filter-dialog-close"
            onClick={() => setIsFilterDialogOpen(false)}
            size="small"
          >
            <X size={18} />
          </IconButton>
        </DialogTitle>
        <DialogContent className="scheduler-filter-dialog-content">
          <SchedulerSidebar api={api} workspaceId={selectedWorkspaceId} filters={filters} onFiltersChange={setFilters} onBoardName={onBoardName} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function readScheduleViewport(panel: HTMLElement | null): { id: number; offset: number } | null {
  for (const row of panel?.querySelectorAll<HTMLElement>('[data-schedule-ordinal]') ?? []) {
    const bounds = row.getBoundingClientRect();
    const scroll = row.closest('.scheduler-time-scroll')?.getBoundingClientRect();
    const id = Number(row.dataset.scheduleOrdinal);
    if (Number.isSafeInteger(id) && id > 0 && bounds.bottom > Math.max(0, scroll?.top ?? 0)
      && bounds.top < Math.min(window.innerHeight, scroll?.bottom ?? window.innerHeight)
      && bounds.right > Math.max(0, scroll?.left ?? 0) && bounds.left < Math.min(window.innerWidth, scroll?.right ?? window.innerWidth)) {
      return { id, offset: bounds.top };
    }
  }
  return null;
}

function useDebouncedValue<T>(value: T, delayMs: number) {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs, value]);

  return debounced;
}
