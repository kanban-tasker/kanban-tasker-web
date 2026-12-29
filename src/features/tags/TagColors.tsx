import { Alert, Button } from '@mui/material';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { TaskTagDto } from '../../models/kanban';
import type { KanbanApi } from '../../services/kanbanApi';
import { SelectedTagColors } from './SelectedTagColors';
import { useRetryDeadline } from '../shared/useRetryDeadline';
import type { TagDisplayDto } from '../../models/tagDisplay';

const TagColorsContext = createContext<{ reader: SelectedTagColors | null; hosted: boolean; workspaceId: number; revision: number } | null>(null);

export function TagColorsProvider({ api, workspaceId, children, revision = 0 }: {
  api?: KanbanApi; workspaceId: number; revision?: number; children: ReactNode;
}) {
  const [publication, setPublication] = useState(0);
  const key = useMemo(() => ({}), [api]);
  const [owned, setOwned] = useState<{ key: object; reader: SelectedTagColors }>();
  const reader = owned?.key === key ? owned.reader : null;
  useEffect(() => {
    if (!api) return;
    const current = new SelectedTagColors((workspace, names, signal) => api.getTagSelection(workspace, names, signal),
      () => setPublication(value => value + 1), api.tagDisplaySnapshots);
    setOwned({ key, reader: current });
    return () => current.dispose();
  }, [api, key]);
  useEffect(() => { reader?.refresh(); }, [reader, revision]);
  const coolingDown = useRetryDeadline(reader?.cooldown());
  const context = useMemo(() => ({ reader, hosted: Boolean(api), workspaceId, revision: publication }), [reader, api, workspaceId, publication]);
  return <TagColorsContext.Provider value={context}>
    {children}
    {reader?.error && <Alert severity="warning" sx={{ position: 'fixed',
      bottom: 'calc(16px + env(safe-area-inset-bottom))', right: 'calc(16px + env(safe-area-inset-right))',
      boxSizing: 'border-box', maxWidth: 'min(360px, calc(100vw - 32px - env(safe-area-inset-left) - env(safe-area-inset-right)))', zIndex: 1500 }}
      action={<Button disabled={coolingDown} onClick={() => reader.retry()}>Retry tag colors</Button>}>{reader.error}</Alert>}
  </TagColorsContext.Provider>;
}

export function useTagColors(names: string[], catalog: TaskTagDto[], workspaceId?: number, active = true, display?: TagDisplayDto[] | null) {
  return useTagPresentation(names, catalog, workspaceId, active, display).colorFor;
}

function useTagPresentation(names: string[], catalog: TaskTagDto[], workspaceId?: number, active = true, display?: TagDisplayDto[] | null) {
  const context = useContext(TagColorsContext), workspace = workspaceId ?? context?.workspaceId ?? 0;
  const inline = display != null && names.every(name => display.some(entry => entry.rawName === name && entry.workspaceId === workspace));
  const lostAuthority = context?.reader?.hasLostAuthority(workspace) ?? false;
  const reader = context?.reader;
  // Response provenance also covers retained cards unmounted throughout recovery.
  const recoveredSelection = Boolean(display && reader?.hasRetiredDisplaySnapshot(workspace, display));
  const signature = JSON.stringify([...new Set(names)]);
  useEffect(() => active && (!inline || lostAuthority || recoveredSelection)
    ? context?.reader?.acquire(workspace, JSON.parse(signature) as string[]) : undefined,
    [context?.reader, workspace, signature, active, inline, lostAuthority, recoveredSelection]);
  const local = useMemo(() => new Map(catalog.map(tag => [tag.name.toLowerCase(), tag])), [catalog]);
  const metadataFor = (name: string) => {
    if (context?.reader?.hasLostAuthority(workspace)) return undefined;

    if (recoveredSelection) return context?.reader?.get(workspace, name);

    return inline ? display.find(entry => entry.rawName === name && entry.workspaceId === workspace)
      : context?.hosted ? context.reader?.get(workspace, name) : local.get(name.toLowerCase());
  };

  return {
    colorFor: (name: string) => metadataFor(name)?.colorHex ?? undefined,
    labelFor: (name: string) => metadataFor(name)?.name ?? name,
  };
}

export function useTagAuthorityRetirement() {
  const reader = useContext(TagColorsContext)?.reader;
  return useCallback((workspaceId: number, retryAt?: number) => reader?.retireAuthority(workspaceId, retryAt), [reader]);
}

/** Mounted agenda rows may be offscreen; only near-viewport chips own color metadata. */
export function useVisibleTagColors<T extends HTMLElement>(names: string[], catalog: TaskTagDto[], workspaceId?: number, display?: TagDisplayDto[] | null) {
  const ref = useRef<T>(null), context = useContext(TagColorsContext);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || !context?.hosted) return;
    const observer = new IntersectionObserver(entries => setVisible(entries.some(entry => entry.isIntersecting)),
      { rootMargin: '240px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [context?.hosted]);
  const { colorFor, labelFor } = useTagPresentation(names, catalog, workspaceId, !context?.hosted || visible, display);
  const workspace = workspaceId ?? context?.workspaceId ?? 0;
  const pendingFor = (name: string) => Boolean(display == null && context?.hosted
    && !context.reader?.error && !context.reader?.hasLostAuthority(workspace)
    && context.reader?.get(workspace, name) === undefined);
  return { ref, colorFor, labelFor, pendingFor };
}
