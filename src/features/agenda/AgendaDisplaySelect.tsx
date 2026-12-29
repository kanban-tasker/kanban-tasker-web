import { FormControl, InputLabel, MenuItem, Select } from '@mui/material';
import { useId } from 'react';
import { changeAgendaLayout } from './agendaViewport';
import { useAgendaDisplay, writeAgendaDisplay, type AgendaDisplayPage } from './agendaDisplayPreference';

export function AgendaDisplaySelect({ page, label = 'View' }: { page: AgendaDisplayPage; label?: string }) {
  const mode = useAgendaDisplay(page);
  const id = useId();
  return <FormControl size="small" sx={{ minWidth: 140 }}>
    <InputLabel id={id}>{label}</InputLabel>
    <Select labelId={id} label={label} value={mode} onChange={event => {
      const panel = document.querySelector<HTMLElement>(`.${page === 'today' ? 'home' : page}-page`);
      changeAgendaLayout(panel, () => writeAgendaDisplay(page, event.target.value === 'detailed' ? 'detailed' : 'compact'));
    }}>
      <MenuItem value="compact">Compact</MenuItem>
      <MenuItem value="detailed">Detailed</MenuItem>
    </Select>
  </FormControl>;
}
