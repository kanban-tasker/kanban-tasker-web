import { browserIdentityKey } from '../config/env';
import type { KanbanAuthSession } from './kanbanApi';

export const legacyKanbanSessionStorageKey = browserIdentityKey('kanban-tasker:auth-session:v1');

export function readStoredKanbanSession(): KanbanAuthSession | null {
  const raw = window.localStorage.getItem(legacyKanbanSessionStorageKey);
  if (!raw) {
    return null;
  }

  try {
    return JSON.parse(raw) as KanbanAuthSession;
  } catch {
    window.localStorage.removeItem(legacyKanbanSessionStorageKey);
    return null;
  }
}

export function writeStoredKanbanSession(session: KanbanAuthSession): void {
  window.localStorage.setItem(legacyKanbanSessionStorageKey, JSON.stringify(session));
}

export function clearStoredKanbanSession(): void {
  window.localStorage.removeItem(legacyKanbanSessionStorageKey);
}

export function isAccessTokenFresh(session: KanbanAuthSession): boolean {
  return new Date(session.accessTokenExpiresAt).getTime() > Date.now() + 60_000;
}

export function isRefreshTokenFresh(session: KanbanAuthSession): boolean {
  return new Date(session.refreshTokenExpiresAt).getTime() > Date.now() + 60_000;
}
