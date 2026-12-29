import { AgendaDisplaySelect } from '../agenda/AgendaDisplaySelect';
import { Alert, Box, Button, Chip, Paper, Stack, Typography } from '@mui/material';
import { useLayoutEffect, useRef, type ReactElement, type ReactNode, type RefObject } from 'react';
import { ArrowDown, CalendarClock, CalendarDays, Flame, Layers, ListChecks, Plus, TriangleAlert } from 'lucide-react';
import { jumpToSection } from '../shared/sectionNavigation';
import type { BoardDto, ColumnDto, TaskDto, TaskListDto, TaskListItemDto, TaskTagDto } from '../../models/kanban';
import { TaskList } from '../../components/TaskList';
import type { KanbanApi } from '../../services/kanbanApi';
import './HomePage.css';
import { useTaskCreation } from '../shared/useTaskCreation';
import { useTodayAgenda, type TodaySection } from './useTodayAgenda';
import type { BoardWindowState } from '../shared/BoundedBoardWindow';
import { ScrollContinuation } from '../shared/ScrollContinuation';
import { readViewportAnchor, restoreViewportAnchor } from '../shared/viewportAnchor';

type HomePageProps = {
  workspaceName?: string;
  workspaceReady?: boolean;
  workspaceError?: string;
  onRetryWorkspace?: () => void;
  onOpenWorkspaces?: () => void;
  agendaRefreshKey?: number;
  agendaAllWorkspaces: boolean;
  api: KanbanApi;
  boards: BoardDto[];
  columnsByBoard: Map<number, ColumnDto[]>;
  onOpenListItem: (listId: number, itemId: number, workspaceId?: number) => void;
  onOpenTask: (task: TaskDto) => void;
  selectedOpenTaskKey?: string;
  selectedWorkspaceId: number;
  onStartTask: (task: TaskDto) => void;
  tagCatalog: TaskTagDto[];
  taskLists: TaskListDto[];
  tasks: TaskDto[];
};

export function HomePage({ workspaceName, workspaceReady = true, workspaceError, onRetryWorkspace, onOpenWorkspaces, agendaRefreshKey = 0, agendaAllWorkspaces, api, boards, columnsByBoard, onOpenListItem, onOpenTask, onStartTask, selectedOpenTaskKey = '', selectedWorkspaceId, tagCatalog }: HomePageProps) {
  const duePanel = useRef<HTMLDivElement>(null), overduePanel = useRef<HTMLDivElement>(null);
  const inputVersions = useRef({ due: 0, overdue: 0 });
  const panel = (section: TodaySection) => section === 'due' ? duePanel : overduePanel;
  const agenda = useTodayAgenda(api, agendaAllWorkspaces, selectedWorkspaceId, agendaRefreshKey, section => {
    const element = panel(section).current, anchor = readViewportAnchor(element, 'data-task-id');
    if (!anchor) return null;
    const focused = document.activeElement?.closest('[data-task-id]');
    const focusedID = focused && element?.contains(focused) ? Number(focused.getAttribute('data-task-id')) : undefined;
    return { ...anchor, inputVersion: inputVersions.current[section],
      pinnedIds: focusedID && Number.isSafeInteger(focusedID) ? [focusedID] : [] };
  }, workspaceReady && !workspaceError);
  useLayoutEffect(() => {
    for (const section of ['due', 'overdue'] as const) {
      const anchor = agenda.restorations?.[section];
      if (anchor && anchor.inputVersion === inputVersions.current[section])
        restoreViewportAnchor(panel(section).current, 'data-task-id', anchor);
    }
  }, [agenda.restorations]);
  const today = agenda.dueToday;
  const overdue = agenda.overdue;
  const upcoming = agenda.summary?.upcoming ?? [];
  const highPriority = agenda.summary?.highPriority ?? [];
  const listItemsDueToday = (agenda.summary?.listItemsDueToday ?? []).map(item => ({ item, listName: item.list?.name || item.listName || 'List' }));
  const creation = useTaskCreation(api, selectedWorkspaceId, onStartTask);
  const scopeLabel = agendaAllWorkspaces ? 'All workspaces' : workspaceName || 'Current workspace';
  const caughtUp = !(agenda.dueTodayCount ?? today.length) && !(agenda.overdueCount ?? overdue.length) &&
    !highPriority.length && !listItemsDueToday.length;
  const loading = (!workspaceReady && !workspaceError) || agenda.loading;
  const initialError = workspaceError || agenda.error
    || (!agenda.duePage.state?.loaded && agenda.duePage.state?.error)
    || (!agenda.overduePage.state?.loaded && agenda.overduePage.state?.error);

  return (
    <div className="page-frame home-page">
      <Stack className="today-header" direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ alignItems: { md: 'center' }, justifyContent: 'space-between' }}>
        <Box className="today-heading">
          <Box className="today-title-row">
            <Typography variant="h1">Today</Typography>
            <Typography className="today-date" component="p">
              {new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date())}
            </Typography>
          </Box>
          <Typography className="today-overview" color="text.secondary">
            {loading
              ? 'Checking what needs your attention...'
              : initialError ? 'Your agenda is unavailable. Retry to check what needs your attention.'
              : !agenda.summary ? 'Select or create a workspace to see your agenda.'
              : caughtUp ? 'You are all caught up. Nothing is due or overdue.'
              : <span className="today-scope" title={scopeLabel}><Layers aria-hidden="true" size={15} />{scopeLabel}</span>}
            {!loading && !initialError && upcoming.length > 0 && (
              <a href="#today-upcoming" onClick={event => jumpToSection(event, 'today-upcoming')}>
                Upcoming ({upcoming.length}) <ArrowDown aria-hidden="true" size={14} />
              </a>
            )}
          </Typography>
        </Box>
        <Stack className="today-actions" direction="row" sx={{ flexWrap: 'wrap', gap: 1 }}>
        <AgendaDisplaySelect page="today" />
        <Button
          aria-disabled={creation.busy || !selectedWorkspaceId}
          disabled={!selectedWorkspaceId}
          onClick={() => {
            if (!creation.busy) {
              void creation.start();
            }
          }}
          startIcon={<Plus size={17} />}
          variant="contained"
        >
          Add task
        </Button>
        </Stack>
      </Stack>

      {creation.error && <Alert severity="warning">{creation.error} Your existing task draft is unchanged.</Alert>}
      {creation.busy && <Alert severity="info">Loading task destination...</Alert>}

      {workspaceError && <Alert severity="warning" action={<Button onClick={onRetryWorkspace}>Retry workspaces</Button>}>{workspaceError}</Alert>}
      {workspaceReady && !workspaceError && !selectedWorkspaceId && !agendaAllWorkspaces && (
        <Alert severity="info" action={<Button onClick={onOpenWorkspaces}>Open workspaces</Button>}>Select or create a workspace to see your agenda.</Alert>
      )}
      {agenda.error && (
        <Alert severity="warning" action={<Button onClick={agenda.retry}>Retry agenda</Button>}>
          Agenda could not load{agendaAllWorkspaces ? ' across all workspaces' : ''}. {agenda.error}
        </Alert>
      )}
      {loading && (
        <Alert severity="info" role="status" aria-label="Loading today's agenda">Loading today&apos;s agenda...</Alert>
      )}

      <Box component="nav" className="today-summary" aria-label="Agenda summary" aria-busy={loading}>
        <SummaryCard target="today-overdue" icon={<TriangleAlert size={18} />} label="Overdue" tone="danger" value={agenda.overdueCount} />
        <SummaryCard target="today-due" icon={<CalendarClock size={18} />} label="Due today" value={agenda.dueTodayCount} />
        <SummaryCard target="today-priority" icon={<Flame size={18} />} label="High priority" tone="warm" value={agenda.summary ? highPriority.length : undefined} />
        <SummaryCard target="today-lists" icon={<ListChecks size={18} />} label="List items" value={agenda.summary ? listItemsDueToday.length : undefined} />
      </Box>

      <Box className="today-layout" aria-busy={loading}>
        <Box className="today-primary">
          <Section id="today-overdue" title="Overdue" count={agenda.overdueCount} icon={<TriangleAlert size={18} />} tone="danger">
            <AgendaPage enabled={agenda.paged} label="overdue" state={agenda.overduePage.state} more={agenda.overduePage.more}
              previous={agenda.overduePage.previous} panel={overduePanel} input={() => { inputVersions.current.overdue++; }}>
              {agenda.summary && <TaskList agenda={api ? { api, page: 'today' } : undefined} boards={boards} columnsByBoard={columnsByBoard} currentWorkspaceId={selectedWorkspaceId} emptyText="Nothing is overdue." onOpenTask={onOpenTask} selectedOpenTaskKey={selectedOpenTaskKey} tagCatalog={tagCatalog} tasks={overdue} />}
            </AgendaPage>
          </Section>
          <Section id="today-due" title="Due today" count={agenda.dueTodayCount} icon={<CalendarClock size={18} />}>
            <AgendaPage enabled={agenda.paged} label="due today" state={agenda.duePage.state} more={agenda.duePage.more}
              previous={agenda.duePage.previous} panel={duePanel} input={() => { inputVersions.current.due++; }}>
              {agenda.summary && <TaskList agenda={api ? { api, page: 'today' } : undefined} boards={boards} columnsByBoard={columnsByBoard} currentWorkspaceId={selectedWorkspaceId} emptyText="No tasks are due today." onOpenTask={onOpenTask} selectedOpenTaskKey={selectedOpenTaskKey} tagCatalog={tagCatalog} tasks={today} />}
            </AgendaPage>
          </Section>
        </Box>
        <Box className="today-secondary">
          <Section id="today-priority" title="High priority" count={agenda.summary ? highPriority.length : undefined} icon={<Flame size={18} />} tone="warm">
            {agenda.summary && <TaskList agenda={api ? { api, page: 'today' } : undefined} boards={boards} columnsByBoard={columnsByBoard} currentWorkspaceId={selectedWorkspaceId} emptyText="No high-priority tasks are open." onOpenTask={onOpenTask} selectedOpenTaskKey={selectedOpenTaskKey} tagCatalog={tagCatalog} tasks={highPriority} />}
          </Section>
          <Section id="today-lists" title="List items due today" count={agenda.summary ? listItemsDueToday.length : undefined} icon={<ListChecks size={18} />}>
            {agenda.summary && (listItemsDueToday.length === 0 ? (
              <Box className="soft-empty">
                <Typography color="text.secondary">No checklist items are due today.</Typography>
              </Box>
            ) : (
              <Stack spacing={1}>
                {listItemsDueToday.map(({ item, listName }) => (
                  <Box
                    className="list-due-row"
                    component="button"
                    key={`${item.workspaceId}-${item.listId}-${item.id}`}
                    onClick={() => onOpenListItem(item.listId, item.id, item.workspaceId)}
                    type="button"
                  >
                    <ListChecks size={17} />
                    <Box sx={{ minWidth: 0 }}>
                      <Typography noWrap sx={{ fontWeight: 750 }}>{item.title}</Typography>
                      <Typography color="text.secondary" noWrap variant="body2">{formatListContext(item, listName)}</Typography>
                    </Box>
                    <Chip icon={<CalendarClock size={13} />} label={formatListDue(item)} size="small" />
                  </Box>
                ))}
              </Stack>
            ))}
          </Section>
          <Section id="today-upcoming" title="Upcoming" count={agenda.summary ? upcoming.length : undefined} icon={<CalendarDays size={18} />}>
            {agenda.summary && <TaskList agenda={api ? { api, page: 'today' } : undefined} boards={boards} columnsByBoard={columnsByBoard} currentWorkspaceId={selectedWorkspaceId} emptyText="No upcoming due tasks this week." onOpenTask={onOpenTask} selectedOpenTaskKey={selectedOpenTaskKey} tagCatalog={tagCatalog} tasks={upcoming} />}
          </Section>
        </Box>
      </Box>
    </div>
  );
}

function AgendaPage<T>({ enabled, label, state, more, previous, panel, input, children }: {
  enabled: boolean;
  label: string;
  state: BoardWindowState<T> | null;
  more: () => unknown;
  previous: () => unknown;
  panel: RefObject<HTMLDivElement | null>;
  input: () => void;
  children: ReactNode;
}) {
  if (!enabled) return children;
  return <Box className="today-task-scroll" tabIndex={0} aria-label={`${label} tasks`} onWheelCapture={input}
    onKeyDownCapture={input} onPointerDownCapture={input} onTouchMoveCapture={input}>
    <Stack ref={panel} spacing={1}>
    {!state && <Typography role="status">Loading {label} tasks...</Typography>}
    {state?.error && <Alert severity="warning">{state.error}</Alert>}
    <ScrollContinuation state={state?.hasPrevious && !state.error && !state.refreshRequired ? { ...state, hasMore: true } : null} label={`previous ${label} tasks`}
      more={previous} reverse silentLoading />
    {state?.loaded && children}
    <ScrollContinuation state={state} label={`${label} tasks`} more={more} />
    </Stack>
  </Box>;
}

function formatListContext(item: TaskListItemDto, fallbackListName: string) {
  const agendaItem = item as TaskListItemDto & { listName?: string; workspaceName?: string };
  const listName = agendaItem.listName || fallbackListName;
  return agendaItem.workspaceName ? `${agendaItem.workspaceName} - ${listName}` : listName;
}

type TodayTone = 'danger' | 'default' | 'warm';

function Section({ children, count, icon, id, title, tone = 'default' }: {
  id?: string;
  children: ReactNode;
  count: number | undefined;
  icon: ReactElement;
  title: string;
  tone?: TodayTone;
}) {
  return (
    <Paper className={`today-section ${tone}${count === 0 ? ' is-empty' : ''}`} component="section" elevation={0}
      id={id} tabIndex={id ? -1 : undefined} aria-labelledby={id && `${id}-heading`}>
      <Box className="today-section-heading">
        <span className="today-section-icon" aria-hidden="true">{icon}</span>
        <Typography id={id && `${id}-heading`} variant="h2">{title}</Typography>
        <span className="today-section-count" aria-label={count === undefined ? 'Count unavailable' : `${count} ${count === 1 ? 'item' : 'items'}`}>{count ?? '—'}</span>
      </Box>
      {children}
    </Paper>
  );
}

function SummaryCard({ icon, label, target, tone = 'default', value }: {
  target: string;
  icon: ReactElement;
  label: string;
  tone?: TodayTone;
  value: number | undefined;
}) {
  return (
    <a className={`today-summary-card ${tone}${value === 0 ? ' is-zero' : ''}`}
      href={`#${target}`} onClick={event => jumpToSection(event, target)}>
      <span className="today-summary-icon" aria-hidden="true">{icon}</span>
      <span className="today-summary-label">{label}</span>
      <strong>{value ?? '—'}</strong>
      <ArrowDown className="today-summary-arrow" size={14} aria-hidden="true" />
    </a>
  );
}

function formatListDue(item: TaskListItemDto) {
  return item.dueAt ? new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(item.dueAt)) : 'Today';
}
