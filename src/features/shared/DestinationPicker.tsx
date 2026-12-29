import { useCallback, useId, useState } from 'react';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, List, ListItemButton, Stack, TextField, Typography } from '@mui/material';
import { useDialogInputFocus } from './useDialogInputFocus';
import type { CollectionPage } from '../../models/paging';
import { useCatalogWindow, type CatalogRead } from './useCatalogWindow';
import { CatalogWindowActions } from './CatalogWindowActions';

export type Destination = { id: number; name: string };
export type DestinationLoader = (query: string, cursor: string | null, signal: AbortSignal, seek: CatalogRead) => Promise<CollectionPage<Destination>>;

/** A selected destination is independent of the current search window. */
export function DestinationPicker({ label, selected, load, disabled, onSelect, emptyLabel = 'Choose destination', onClear }: {
  label: string;
  selected: Destination | null;
  load: DestinationLoader;
  disabled?: boolean;
  onSelect: (destination: Destination, collectionVersion: string) => void;
  emptyLabel?: string;
  onClear?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const titleId = useId();
  const search = useDialogInputFocus();
  const loader = useCallback((seek: CatalogRead, signal: AbortSignal) => load(query.trim(), seek.cursor, signal, seek), [load, query]);
  const page = useCatalogWindow(open && !disabled ? loader : null, query.trim() ? 250 : 0);
  const close = () => {
    setOpen(false);
    setQuery('');
  };

  return <>
    <Button disabled={disabled} variant="outlined" aria-label={`${label}: ${selected?.name ?? emptyLabel}`} onClick={() => setOpen(true)}>
      {label}: {selected?.name ?? emptyLabel}
    </Button>
    <Dialog fullWidth maxWidth="sm" open={open && !disabled} onClose={close} aria-labelledby={titleId}
      slotProps={{ transition: { onEntered: search.onEntered } }}>
      <DialogTitle id={titleId}>Choose {label.toLowerCase()}</DialogTitle>
      <DialogContent>
        <Stack spacing={1}>
          <TextField inputRef={search.inputRef} fullWidth label={`Search ${label.toLowerCase()} destinations`} value={query} onChange={event => setQuery(event.target.value)} />
          <CatalogWindowActions {...page} label={`${label.toLowerCase()} destinations`} />
          <List aria-label={`${label} destinations`} ref={page.setViewport} sx={{ maxHeight: '50vh', overflowY: 'auto', overflowAnchor: 'none', flexShrink: 0 }}>
            {onClear && <ListItemButton selected={!selected} onClick={() => {
              onClear();
              close();
            }}>{emptyLabel}</ListItemButton>}
            {(page.state?.items ?? []).map(item => <ListItemButton key={item.id} data-catalog-id={item.id} selected={item.id === selected?.id}
              onClick={() => {
                onSelect(item, page.state!.collectionVersion!);
                close();
              }}>{item.name}</ListItemButton>)}
          </List>
          {(!page.state || page.state.loading) && <Typography role="status">Loading destinations...</Typography>}
          {page.state?.error && <Alert severity="warning">{page.state.error}</Alert>}
          {page.state?.loaded && <Typography role="status">{page.state.items.length} of {page.state.totalCount ?? 'unknown'} matching destinations loaded</Typography>}
          {(page.state?.hasMore || page.state?.error || page.state?.refreshRequired) && <Button disabled={page.state.loading} onClick={event => {
            const viewport = event.currentTarget.parentElement?.querySelector<HTMLElement>('[role="list"], ul');
            if (viewport && !page.state?.error && !page.state?.refreshRequired) viewport.scrollTop = viewport.scrollHeight;
            void page.more();
          }}>
            {page.state.refreshRequired ? 'Refresh destinations' : page.state.error ? 'Retry destinations' : 'Load more destinations'}
          </Button>}
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={close}>Close destination picker</Button></DialogActions>
    </Dialog>
  </>;
}
