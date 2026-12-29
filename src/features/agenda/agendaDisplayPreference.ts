import { useSyncExternalStore } from 'react';

export type AgendaDisplayMode = 'compact' | 'detailed';
export type AgendaDisplayPage = 'overview' | 'today' | 'calendar';
const changed = 'kanban-tasker:agenda-display-changed';
const key = (page: AgendaDisplayPage) => `kanban-tasker:agenda-display:${page}`;
const unsaved = new Map<AgendaDisplayPage, AgendaDisplayMode>();

export function readAgendaDisplay(page: AgendaDisplayPage): AgendaDisplayMode {
  const live = unsaved.get(page);
  if (live) return live;
  try { return localStorage.getItem(key(page)) === 'detailed' ? 'detailed' : 'compact'; }
  catch { return 'compact'; }
}

export function writeAgendaDisplay(page: AgendaDisplayPage, mode: AgendaDisplayMode) {
  try { localStorage.setItem(key(page), mode); unsaved.delete(page); }
  catch { unsaved.set(page, mode); }
  window.dispatchEvent(new Event(changed));
}

function subscribe(listener: () => void) {
  window.addEventListener(changed, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(changed, listener);
    window.removeEventListener('storage', listener);
  };
}

export function useAgendaDisplay(page: AgendaDisplayPage) {
  return useSyncExternalStore(subscribe, () => readAgendaDisplay(page), () => 'compact' as const);
}
