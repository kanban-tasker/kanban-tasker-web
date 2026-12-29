import { useSyncExternalStore } from 'react';

export type DescriptionPreviewScope = 'board' | 'agenda';
export const descriptionPreviewDefault = (scope: DescriptionPreviewScope) => scope === 'board' ? 2 : 4;
const key = (scope: DescriptionPreviewScope) => `kanban-tasker:description-preview:${scope}`;
const changed = 'kanban-tasker:description-preview-changed';
const unsaved = new Map<DescriptionPreviewScope, number>();

export function normalizeDescriptionLines(value: number, fallback: number): number {
  return Number.isFinite(value) ? Math.max(1, Math.min(10, Math.trunc(value))) : fallback;
}

export function readDescriptionLines(scope: DescriptionPreviewScope): number {
  const fallback = descriptionPreviewDefault(scope);
  if (unsaved.has(scope)) return unsaved.get(scope)!;
  try {
    const saved = localStorage.getItem(key(scope));
    return saved === null || saved.trim() === '' ? fallback : normalizeDescriptionLines(Number(saved), fallback);
  } catch { return fallback; }
}

export function writeDescriptionLines(scope: DescriptionPreviewScope, value: number): void {
  const normalized = normalizeDescriptionLines(value, descriptionPreviewDefault(scope));
  try { localStorage.setItem(key(scope), String(normalized)); unsaved.delete(scope); }
  catch { unsaved.set(scope, normalized); }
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

export function useDescriptionLines(scope: DescriptionPreviewScope): number {
  return useSyncExternalStore(subscribe, () => readDescriptionLines(scope), () => descriptionPreviewDefault(scope));
}
