import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Stack } from '@mui/material';
import { ListPlus } from 'lucide-react';
import type { KanbanApi } from '../../services/kanbanApi';
import { DestinationPicker, type Destination } from './DestinationPicker';
import { useCollectionPage } from './useCollectionPage';
import type { CatalogRead } from './useCatalogWindow';

export function TaskCopyDestination({ api, workspaceId, disabled, onCopy, onCount }: {
  api: KanbanApi; workspaceId: number; disabled: boolean;
  onCopy: (listId: number) => void; onCount: (count: number | null) => void;
}) {
  const [selection, setSelection] = useState<{ api: KanbanApi; workspaceId: number; value: Destination | null }>({ api, workspaceId, value: null });
  const selected = selection.api === api && selection.workspaceId === workspaceId ? selection.value : null;
  const setSelected = (value: Destination | null) => setSelection({ api, workspaceId, value });
  const countCallback = useRef(onCount);
  countCallback.current = onCount;
  const load = useCallback(async (query: string, cursor: string | null, signal: AbortSignal, seek?: CatalogRead) => {
    const result = await api.getListsPage(workspaceId, { query, archive: 'active' }, cursor, signal,
      seek ? { anchorListId: seek.anchorId, beforeListId: seek.beforeId } : undefined);
    if (cursor === null && (!Number.isSafeInteger(result.totalCount) || result.totalCount! < 0))
      throw new Error('The complete destination count is unavailable.');
    return result;
  }, [api, workspaceId]);
  const first = useCallback((cursor: string | null, signal: AbortSignal) => load('', cursor, signal), [load]);
  const page = useCollectionPage(first);
  useEffect(() => {
    if (!page.state?.loaded) return;
    countCallback.current(page.state.totalCount);
    setSelection(current => ({ api, workspaceId,
      value: current.api === api && current.workspaceId === workspaceId && current.value ? current.value : page.state?.items[0] ?? null }));
  }, [page.state, api, workspaceId]);
  useEffect(() => { setSelected(null); countCallback.current(null); }, [api, workspaceId]);

  if (page.state?.loaded && page.state.totalCount === 0) return null;
  return <Stack spacing={1}>
    {!page.state?.loaded && !page.state?.error && <Alert severity="info">Loading list destinations...</Alert>}
    {page.state?.error && <Alert severity="warning">{page.state.error}</Alert>}
    {page.state?.error && <Button disabled={page.state.loading} onClick={() => void page.more()}>Retry list destinations</Button>}
    <Stack direction="row" spacing={1}>
      <DestinationPicker label="List" selected={selected} load={load} disabled={disabled || !page.state?.loaded} onSelect={setSelected} />
      <Button disabled={disabled || !selected || !page.state?.loaded} startIcon={<ListPlus size={16} />} variant="outlined"
        onClick={() => selected && onCopy(selected.id)}>Copy</Button>
    </Stack>
  </Stack>;
}
