import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CalendarDaysQuery, CalendarMonthRead } from '../../models/calendarPaging';
import type { KanbanApi } from '../../services/kanbanApi';
import { agendaChecklistFor } from '../agenda/AgendaChecklistCoordinator';
import { CalendarDayWindow, type CalendarDayWindowState, type CalendarDaySeek } from './CalendarDayWindow';

export type CalendarDay = 'selected' | 'today';
export type CalendarAnchor = {
  section: CalendarDay;
  taskId: number;
  offset: number;
  pinnedTaskIds?: number[];
};

type CalendarResult = {
  key: object;
  monthKey: string;
  api: KanbanApi;
  read?: CalendarMonthRead;
  selected?: CalendarDayWindowState;
  today?: CalendarDayWindowState;
  loading: boolean;
  error?: string;
  retryAt?: number;
  restorations?: Partial<Record<CalendarDay, CalendarAnchor>>;
};

export function calendarDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function nextDate(date: string): string {
  const value = new Date(`${date}T12:00:00`);
  value.setDate(value.getDate() + 1);
  return calendarDate(value);
}

export function useTaskCalendar(api: KanbanApi, all: boolean, workspaceId: number, cells: Date[], selected: Date, refreshKey: number,
  readAnchor: (day: CalendarDay) => CalendarAnchor | undefined) {
  const selectedDate = calendarDate(selected), today = calendarDate(new Date());
  const fromDate = calendarDate(cells[0]), toDate = nextDate(calendarDate(cells[cells.length - 1]));
  const query = useMemo<CalendarDaysQuery>(() => ({ scope: all ? 'all' : 'current', workspaceId, fromDate, toDate,
    timeZoneId: Intl.DateTimeFormat().resolvedOptions().timeZone, sort: 'effective-due' }), [all, workspaceId, fromDate, toDate]);
  const key = useMemo(() => ({}), [api, query, selectedDate, today, refreshKey]);
  const monthKey = JSON.stringify(query);
  const ready = all || workspaceId > 0;
  const owner = useRef(key);
  owner.current = key;
  const windows = useRef<Partial<Record<CalendarDay, CalendarDayWindow>>>({});
  const startup = useRef<AbortController | null>(null);
  const summaryBindings = useRef<Array<() => void>>([]);
  const bookmark = useRef(readAnchor);
  bookmark.current = readAnchor;
  const [result, setResult] = useState<CalendarResult>();
  const latest = useRef(result);
  latest.current = result;
  const current = result?.key === key ? result : undefined;

  const initialize = useCallback(async () => {
    startup.current?.abort();
    summaryBindings.current.splice(0).forEach(unbind => unbind());
    for (const window of new Set(Object.values(windows.current))) window?.dispose();
    windows.current = {};
    const controller = new AbortController();
    startup.current = controller;
    const prior = latest.current;
    setResult({ key, monthKey, api, loading: true,
      ...(prior?.api === api && prior.monthKey === monthKey ? { read: prior.read } : {}) });
    try {
      let month: CalendarMonthRead;
      try { month = await api.getCalendarMonth(query, controller.signal); }
      catch (error) {
        if (!changed(error)) throw error;
        controller.signal.throwIfAborted();
        month = await api.getCalendarMonth(query, controller.signal);
      }
      let monthGeneration = 0;
      if (controller.signal.aborted || owner.current !== key) return;
      setResult({ key, monthKey, api, read: month, loading: false });
      const makeWindow = (day: CalendarDay, date: string) => {
        let firstRead = true;
        const read = async (seek: CalendarDaySeek, signal: AbortSignal) => {
          // Fresh/seek reads obtain a real month revision. Continuations remain cursor-bound.
          const monthToken = !firstRead && seek.cursor === null ? ++monthGeneration : monthGeneration;
          const ownedMonth = !firstRead && seek.cursor === null ? await api.getCalendarMonth(query, signal) : month;
          if (monthToken === monthGeneration) month = ownedMonth;
          firstRead = false;
          signal.throwIfAborted();
          const page = await api.getCalendarDayPage({ ...query, fromDate: date, toDate: nextDate(date),
            collectionVersion: ownedMonth.summary.collectionVersion, anchorTaskId: seek.anchorId, beforeTaskId: seek.beforeId }, date, seek.cursor, signal);
          if (page.collectionVersion !== ownedMonth.summary.collectionVersion) throw { status: 409, code: 'paging_collection_changed' };
          if (seek.cursor === null && date >= fromDate && date < toDate
            && page.totalCount !== (ownedMonth.summary.days.find(item => item.date === date)?.totalCount ?? 0))
            throw new Error('Calendar counts do not match the owned civil day.');
          if (owner.current === key && monthToken === monthGeneration)
            setResult(previous => previous?.key === key ? { ...previous, read: ownedMonth } : previous);
          return page;
        };
        return new CalendarDayWindow(read, () => {
          const value = bookmark.current(day);
          return value ? { id: value.taskId, offset: value.offset, pinnedIds: value.pinnedTaskIds } : null;
        }, (state, value) => {
          if (owner.current !== key) return;
          if (state.accessDenied) {
            for (const window of new Set(Object.values(windows.current))) window?.dispose();
            windows.current = {};
          }
          setResult(previous => {
            if (previous?.key !== key) return previous;
            if (state.accessDenied) return { key, monthKey, api, loading: false, error: state.error ?? undefined };
            const restoration = value ? { section: day, taskId: value.id, offset: value.offset } : undefined;
            const updated = { ...previous, [day]: state, loading: false, error: undefined,
              ...(restoration ? { restorations: { ...previous.restorations, [day]: restoration } } : {}) };
            return selectedDate === today ? { ...updated, selected: state, today: state } : updated;
          });
        });
      };
      const selectedWindow = makeWindow('selected', selectedDate);
      windows.current = { selected: selectedWindow, today: selectedDate === today ? selectedWindow : makeWindow('today', today) };
      summaryBindings.current = [...new Set(Object.values(windows.current))].map(window => agendaChecklistFor(api).bindAgendaWindow(window));
      await Promise.all([...new Set(Object.values(windows.current))].map(window => window?.refresh()));
    } catch (error) {
      if (!controller.signal.aborted && owner.current === key)
        setResult(previous => ({ ...(denied(error) ? {} : previous?.key === key ? previous : {}), key, monthKey, api, loading: false,
          retryAt: cooldown(error), error: error instanceof Error ? error.message : 'Calendar could not load. Try again.' }));
    }
  }, [api, key, monthKey, query, selectedDate, today, fromDate, toDate]);

  useEffect(() => {
    if (ready) void initialize();
    return () => {
      startup.current?.abort();
      summaryBindings.current.splice(0).forEach(unbind => unbind());
      for (const window of new Set(Object.values(windows.current))) window?.dispose();
    };
  }, [initialize, ready]);

  const refresh = async () => {
    if (latest.current?.retryAt && Date.now() < latest.current.retryAt) return;
    if (!windows.current.selected) {
      await initialize();
      return;
    }
    await Promise.all([...new Set(Object.values(windows.current))].map(window => window?.refresh()));
  };
  const more = (day: CalendarDay, reverse = false) => {
    const window = windows.current[day];
    if (!window) return Promise.resolve();
    if (window.snapshot().refreshRequired) return window.refresh();
    return reverse ? window.loadPrevious() : window.loadMore();
  };
  const read = current?.read ?? (result?.api === api && result.monthKey === monthKey ? result.read : undefined);
  return {
    count: (date: Date) => read ? read.summary.days.find(day => day.date === calendarDate(date))?.totalCount ?? 0 : undefined,
    selected: current?.selected,
    today: current?.today,
    selectedTasks: current?.selected?.items ?? [],
    todayTasks: current?.today?.items ?? [],
    loaded: Boolean(current?.selected?.loaded),
    loading: ready && (!current || current.loading || (!current.selected?.loaded && current.selected?.loading)),
    retryAt: current?.retryAt,
    error: current?.error ?? current?.selected?.error ?? current?.today?.error,
    restorations: current?.restorations,
    refresh,
    more,
  };
}

function denied(error: unknown): boolean {
  return [401, 402, 403, 404].includes((error as { status?: number })?.status ?? 0);
}

function changed(error: unknown): boolean {
  const failure = error as { status?: number; code?: string };
  return failure?.status === 409 && failure.code === 'paging_collection_changed';
}

function cooldown(error: unknown): number | undefined {
  const failure = error as { status?: number; retryAfterMs?: number };
  return failure?.status === 429 ? Date.now() + Math.max(1000, failure.retryAfterMs ?? 60_000) : undefined;
}
