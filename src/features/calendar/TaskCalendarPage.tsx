import { AgendaDisplaySelect } from '../agenda/AgendaDisplaySelect';
import { Alert, Box, Button, Chip, IconButton, Paper, Stack, Typography } from '@mui/material';
import { ChevronLeft, ChevronRight, Plus, RefreshCw } from 'lucide-react';
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { BoardDto, ColumnDto, TaskDto, TaskTagDto } from '../../models/kanban';
import { TaskList } from '../../components/TaskList';
import type { KanbanApi } from '../../services/kanbanApi';
import { getVisibleDays, ScheduleDay } from '../scheduler/scheduleDates';
import { useTaskCreation } from '../shared/useTaskCreation';
import { calendarDate, useTaskCalendar, type CalendarAnchor, type CalendarDay } from './useTaskCalendar';
import { useRetryDeadline } from '../shared/useRetryDeadline';
import './TaskCalendarPage.css';
import { ScrollContinuation } from '../shared/ScrollContinuation';

type TaskCalendarPageProps = {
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

export function TaskCalendarPage({ agendaRefreshKey = 0, agendaAllWorkspaces, api, boards, columnsByBoard, onOpenTask, onStartTask, selectedWorkspaceId, tagCatalog }: TaskCalendarPageProps) {
  const [visibleMonth, setVisibleMonth] = useState(startOfMonth(new Date()));
  const [selectedDate, setSelectedDate] = useState(startOfDay(new Date()));
  const days = useMemo(() => getVisibleDays(ScheduleDay.fromLocal(visibleMonth), 'Month'), [visibleMonth]);
  const cells = useMemo(() => days.filter(day => day.exists).map(day => day.start), [days]);
  const dayLabel = useMemo(() => new Intl.DateTimeFormat(undefined, { dateStyle: 'full' }), []);

  // Arrow keys browse dates. Only activating a day changes the agenda and task destination.
  const [cursor, setCursor] = useState<Date | null>(null);
  const inView = (day: Date) => day >= cells[0] && day <= cells[cells.length - 1];
  const tabDate = cursor ?? (inView(selectedDate) ? selectedDate : visibleMonth);
  const activeButton = useRef<HTMLButtonElement>(null);
  const focusRequested = useRef(false);
  useLayoutEffect(() => {
    if (!focusRequested.current) return;
    focusRequested.current = false;
    activeButton.current?.focus();
  }, [cursor]);

  const changeMonth = (months: number) => {
    setCursor(null);
    setVisibleMonth(month => addMonths(month, months));
  };
  const goToToday = () => {
    const today = startOfDay(new Date());
    focusRequested.current = true;
    setCursor(today);
    setSelectedDate(today);
    setVisibleMonth(startOfMonth(today));
  };
  const navigateDay = (event: KeyboardEvent<HTMLButtonElement>, day: ScheduleDay) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return;
    const weekday = day.calendarDate.getUTCDay();
    const offsets: Record<string, number> = {
      ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -weekday, End: 6 - weekday,
    };
    const offset = offsets[event.key];
    if (offset === undefined) return;
    event.preventDefault();
    let target = day.addDays(offset);
    if (!target.exists) {
      // Cross skipped dates in the travel direction, keeping Home and End within this week.
      target = target.addDays(event.key === 'Home' ? 1 : event.key === 'End' ? -1 : Math.sign(offset));
    }
    const next = target.start;
    if (!inView(next)) setVisibleMonth(startOfMonth(next));
    focusRequested.current = true;
    setCursor(next);
  };
  const selectedPanel = useRef<HTMLDivElement>(null);
  const todayPanel = useRef<HTMLDivElement>(null);
  const readAnchor = useCallback((section: CalendarDay): CalendarAnchor | undefined => {
    const panel = section === 'selected' ? selectedPanel.current : todayPanel.current;
    if (panel) {
      const viewport = panel.querySelector('.calendar-task-scroll')?.getBoundingClientRect();
      const row = [...(panel?.querySelectorAll<HTMLElement>('[data-task-id]') ?? [])]
        .find(element => element.getBoundingClientRect().bottom > Math.max(0, viewport?.top ?? 0)
          && element.getBoundingClientRect().top < Math.min(window.innerHeight, viewport?.bottom ?? window.innerHeight));
      const focused = document.activeElement?.closest<HTMLElement>('[data-task-id]');
      if (row) return { section, taskId: Number(row.dataset.taskId), offset: row.getBoundingClientRect().top,
        pinnedTaskIds: focused && panel.contains(focused) ? [Number(focused.dataset.taskId)] : [] };
    }
    return undefined;
  }, []);
  const calendar = useTaskCalendar(api, agendaAllWorkspaces, selectedWorkspaceId, cells, selectedDate, agendaRefreshKey, readAnchor);
  const coolingDown = useRetryDeadline(calendar.retryAt);
  useLayoutEffect(() => {
    for (const anchor of Object.values(calendar.restorations ?? {})) {
      if (!anchor) continue;
      const panel = anchor.section === 'selected' ? selectedPanel.current : todayPanel.current;
      const row = panel?.querySelector<HTMLElement>(`[data-task-id="${anchor.taskId}"]`);
      if (row) {
        const delta = row.getBoundingClientRect().top - anchor.offset;
        const container = calendarScrollContainer(row);
        if (container) container.scrollBy(0, delta);
      }
    }
  }, [calendar.restorations]);
  const today = new Date();
  const selectedDateIsToday = sameDay(selectedDate, today);
  const creation = useTaskCreation(api, selectedWorkspaceId, onStartTask, selectedDate.toISOString());

  const startTaskForDay = () => {
    const due = new Date(selectedDate);
    due.setHours(17, 0, 0, 0);
    void creation.start(task => ({ ...task, dueAt: due.toISOString() }));
  };

  return (
    <div className="page-frame calendar-page">
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ alignItems: { md: 'center' }, justifyContent: 'space-between' }}>
        <Box>
          <Typography variant="h1">Task Calendar</Typography>
          <Typography color="text.secondary">Plan due dates and see what is coming up this month.</Typography>
        </Box>
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}><AgendaDisplaySelect page="calendar" />
          <IconButton aria-label="Refresh calendar data" disabled={coolingDown} onClick={() => void calendar.refresh()}><RefreshCw size={17} /></IconButton>
          <Button disabled={creation.busy || !selectedWorkspaceId} onClick={startTaskForDay} startIcon={<Plus size={17} />} variant="contained">
            {selectedDateIsToday ? 'Add task for today' : `Add task on ${new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(selectedDate)}`}
          </Button>
        </Stack>
      </Stack>

      {creation.error && <Alert severity="warning">{creation.error} Your existing task draft is unchanged.</Alert>}
      {creation.busy && <Alert severity="info">Loading task destination...</Alert>}

      {calendar.error && (
        <Alert severity="warning" action={<Button disabled={coolingDown} onClick={() => void calendar.refresh()}>{coolingDown ? 'Waiting before retry' : 'Refresh calendar'}</Button>}>
          Agenda could not load{agendaAllWorkspaces ? ' across all workspaces' : ''}. {calendar.error}
        </Alert>
      )}
      {calendar.loading && <Alert severity="info">Loading calendar...</Alert>}

      <Box className={`calendar-layout ${selectedDateIsToday ? 'selected-today' : ''}`}>
        <Box className="calendar-main">
          <Paper className="calendar-shell" elevation={0}>
            <Box className="calendar-month-toolbar">
              <Typography variant="h2" aria-live="polite">
                {new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(visibleMonth)}
              </Typography>
              <Box className="calendar-month-actions">
                <Button size="small" variant="outlined" onClick={goToToday}>Today</Button>
                <IconButton aria-label="Previous month" onClick={() => changeMonth(-1)}>
                  <ChevronLeft size={18} />
                </IconButton>
                <IconButton aria-label="Next month" onClick={() => changeMonth(1)}>
                  <ChevronRight size={18} />
                </IconButton>
              </Box>
            </Box>
            <div className="calendar-grid" role="group" aria-label="Calendar dates"
              aria-description="Use arrow keys to browse dates and Enter or Space to select. Home and End move within the week.">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => (
                <strong key={day}>{day}</strong>
              ))}
              {days.map((day) => {
                if (!day.exists) return (
                  <button className="calendar-cell muted" disabled key={day.calendarDate.getTime()} type="button"
                    aria-label={`${day.format({ dateStyle: 'full' })}: unavailable in this time zone`}>
                    <span>{day.calendarDate.getUTCDate()}</span>
                  </button>
                );
                const cell = day.start;
                const count = calendar.count(cell);
                const isCellToday = sameDay(cell, today);
                const isCellSelected = sameDay(cell, selectedDate);
                const isTabDate = sameDay(cell, tabDate);
                return (
                  <button
                    aria-current={isCellToday ? 'date' : undefined}
                    aria-pressed={isCellSelected}
                    className={`calendar-cell ${cell.getMonth() !== visibleMonth.getMonth() ? 'muted' : ''} ${isCellSelected ? 'selected' : ''}${isCellToday ? ' is-today' : ''}`}
                    key={day.calendarDate.getTime()}
                    ref={isTabDate ? activeButton : undefined}
                    tabIndex={isTabDate ? 0 : -1}
                    onKeyDown={event => navigateDay(event, day)}
                    onClick={() => {
                      setCursor(cell);
                      setSelectedDate(cell);
                    }}
                    type="button"
                    aria-label={`${dayLabel.format(cell)}: ${count === undefined ? 'count loading' : `${count} ${count === 1 ? 'task' : 'tasks'}`}`}
                  >
                    <span>{cell.getDate()}</span>
                    {count !== undefined && count > 0 && <Chip label={count} size="small" />}
                  </button>
                );
              })}
            </div>
          </Paper>
        </Box>
        <Paper className="dashboard-section calendar-selected-panel" elevation={0} ref={selectedPanel}>
          <Box className="calendar-selected-heading" aria-live="polite">
            <span className="calendar-selected-eyebrow">{selectedDateIsToday ? 'Today' : 'Selected day'}</span>
            <Typography variant="h2">{dayLabel.format(selectedDate)}</Typography>
            {calendar.selected?.totalCount != null && <Typography color="text.secondary" variant="body2">{formatTaskCount(calendar.selected.totalCount)} due</Typography>}
          </Box>
          <div className="calendar-task-scroll" key={`${selectedWorkspaceId}:${agendaAllWorkspaces}:${calendarDate(selectedDate)}`} data-loaded-card-count={calendar.selectedTasks.length}>
            <ScrollContinuation state={calendar.selected ? { ...calendar.selected, hasMore: calendar.selected.hasPrevious } : null}
              reverse silentLoading label="previous selected-day tasks" more={() => calendar.more('selected', true)} />
            {calendar.loaded && <TaskList agenda={api ? { api, page: 'calendar' } : undefined} boards={boards} columnsByBoard={columnsByBoard} emptyText={selectedDateIsToday ? 'No tasks due today.' : 'No tasks due on this day.'} onOpenTask={onOpenTask} tagCatalog={tagCatalog} tasks={calendar.selectedTasks} />}
            <ScrollContinuation state={calendar.selected} silentLoading label="selected-day tasks" more={() => calendar.more('selected')} />
          </div>
        </Paper>
        {!selectedDateIsToday && (
          <Paper className="dashboard-section calendar-today-panel" elevation={0} ref={todayPanel}>
            <Typography variant="h2">Today</Typography>
            <div className="calendar-task-scroll" key={`${selectedWorkspaceId}:${agendaAllWorkspaces}:today`} data-loaded-card-count={calendar.todayTasks.length}>
              <ScrollContinuation state={calendar.today ? { ...calendar.today, hasMore: calendar.today.hasPrevious } : null}
                reverse silentLoading label="previous today tasks" more={() => calendar.more('today', true)} />
              {calendar.today?.loaded && <TaskList agenda={api ? { api, page: 'calendar' } : undefined} boards={boards} columnsByBoard={columnsByBoard} emptyText="No tasks due today." onOpenTask={onOpenTask} tagCatalog={tagCatalog} tasks={calendar.todayTasks} />}
              <ScrollContinuation state={calendar.today} silentLoading label="today tasks" more={() => calendar.more('today')} />
            </div>
          </Paper>
        )}
      </Box>
    </div>
  );
}

function formatTaskCount(count: number) {
  return `${count === 0 ? 'No' : count} ${count === 1 ? 'task' : 'tasks'}`;
}

function addMonths(date: Date, months: number) {
  const next = new Date(date);
  next.setMonth(next.getMonth() + months);
  return startOfMonth(next);
}

function calendarScrollContainer(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) return parent;
  }
  return null;
}

function sameDay(left: Date, right: Date) {
  return left.toDateString() === right.toDateString();
}

function startOfDay(date: Date) {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

function startOfMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}
