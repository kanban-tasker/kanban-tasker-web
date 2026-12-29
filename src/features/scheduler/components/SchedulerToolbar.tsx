import { Box, Button, MenuItem, TextField, Typography } from '@mui/material';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ScheduleDisplayMode, ScheduleViewMode } from '../../../models/kanban';
import { displayModeOptions, viewModeOptions } from '../scheduleTypes';
import { formatRangeTitle, type ScheduleDay } from '../scheduleDates';

type SchedulerToolbarProps = {
  displayMode: ScheduleDisplayMode;
  onDisplayModeChange: (mode: ScheduleDisplayMode) => void;
  onMove: (direction: number) => void;
  onToday: () => void;
  onViewModeChange: (mode: ScheduleViewMode) => void;
  selectedDate: ScheduleDay;
  viewMode: ScheduleViewMode;
};

export function SchedulerToolbar({ displayMode, onDisplayModeChange, onMove, onToday, onViewModeChange, selectedDate, viewMode }: SchedulerToolbarProps) {
  return (
    <Box className="scheduler-toolbar">
      <Box className="scheduler-toolbar-primary">
        <Box className="scheduler-toolbar-nav">
          <Button aria-label="Previous" onClick={() => onMove(-1)} variant="outlined"><ChevronLeft size={18} /></Button>
          <Button onClick={onToday} variant="outlined">Today</Button>
          <Button aria-label="Next" onClick={() => onMove(1)} variant="outlined"><ChevronRight size={18} /></Button>
        </Box>
        <Typography className="scheduler-range-title" variant="h2">{formatRangeTitle(selectedDate, viewMode)}</Typography>
      </Box>
      <Box className="scheduler-toolbar-selectors">
        <TextField className="scheduler-toolbar-field" label="Show" onChange={(event) => onDisplayModeChange(event.target.value as ScheduleDisplayMode)} select size="small" value={displayMode}>
          {displayModeOptions.map((option) => <MenuItem key={option.value} value={option.value}>{option.label}</MenuItem>)}
        </TextField>
        <TextField className="scheduler-toolbar-field" label="View" onChange={(event) => onViewModeChange(event.target.value as ScheduleViewMode)} select size="small" value={viewMode}>
          {viewModeOptions.map((option) => <MenuItem key={option.value} value={option.value}>{option.label}</MenuItem>)}
        </TextField>
      </Box>
    </Box>
  );
}
