import { Button, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { useEffect, useId, useState } from 'react';
import type { KanbanApi } from '../../services/kanbanApi';
import { TagCatalogList } from './TagCatalogList';

/** The chosen filter name survives discovery eviction; this is not a write destination. */
export function TagFilterPicker({ api, workspaceId, selected, onChange }: {
  api: KanbanApi; workspaceId: number; selected: string; onChange: (name: string) => void;
}) {
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState('');
  const title = useId();
  const close = () => {
    setOpen(false);
    setQuery('');
  };
  useEffect(() => {
    close();
  }, [api, workspaceId]);
  return <>
    <Button disabled={workspaceId <= 0} variant="outlined" aria-label={`Tag: ${selected || 'All tags'}`} onClick={() => setOpen(true)}>
      Tag: {selected || 'All tags'}
    </Button>
    <Dialog fullWidth maxWidth="sm" open={open} onClose={close} aria-labelledby={title}>
      <DialogTitle id={title}>Choose tag</DialogTitle>
      <DialogContent>
        <Button onClick={() => {
          onChange('');
          close();
        }}>All tags</Button>
        <TagCatalogList api={api} workspaceId={workspaceId} query={query} onQuery={setQuery} enabled={open}
          searchLabel="Search tag destinations" onSelect={tag => {
            onChange(tag.name);
            close();
          }} />
      </DialogContent>
      <DialogActions><Button onClick={close}>Close destination picker</Button></DialogActions>
    </Dialog>
  </>;
}
