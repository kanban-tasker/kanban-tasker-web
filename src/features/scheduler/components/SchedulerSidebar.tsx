import { Checkbox, FormControlLabel, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import type { Dispatch, SetStateAction } from 'react';
import type { KanbanApi } from '../../../services/kanbanApi';
import { SchedulerFilterDestinations } from './SchedulerFilterDestinations';
import type { SchedulerFilters } from '../scheduleTypes';
import { formatPriorityLabel } from '../../shared/taskUtils';

type SchedulerSidebarProps = {
  api: KanbanApi;
  workspaceId: number;
  filters: SchedulerFilters;
  onFiltersChange: Dispatch<SetStateAction<SchedulerFilters>>;
  onBoardName: (id: number, name: string) => void;
};

const priorities = ['All', 'None', 'Low', 'Medium', 'High', 'Critical'];

export function SchedulerSidebar({ api, workspaceId, filters, onFiltersChange, onBoardName }: SchedulerSidebarProps) {
  const update = (patch: Partial<SchedulerFilters>) => onFiltersChange(current => ({ ...current, ...patch }));
  return (
    <Paper className="scheduler-filter-panel" elevation={0}>
      <Typography variant="h2">Filters</Typography>
      <Stack spacing={1.5}>
        <TextField label="Search" onChange={(event) => update({ query: event.target.value })} size="small" value={filters.query} />
        <SchedulerFilterDestinations api={api} workspaceId={workspaceId} filters={filters} onChange={update} onBoardName={onBoardName} />
        <TextField label="Priority" onChange={(event) => update({ priority: event.target.value })} select size="small" value={filters.priority}>
          {priorities.map((priority) => <MenuItem key={priority} value={priority}>{formatPriorityLabel(priority)}</MenuItem>)}
        </TextField>
        <FormControlLabel
          control={<Checkbox checked={filters.excludeCompleted} onChange={(event) => update({ excludeCompleted: event.target.checked })} />}
          label="Hide completed"
        />
      </Stack>
    </Paper>
  );
}
