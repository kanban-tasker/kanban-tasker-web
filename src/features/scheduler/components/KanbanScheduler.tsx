import { Box, CircularProgress, LinearProgress, Paper, Typography } from '@mui/material';
import type { ScheduleDisplayMode, ScheduleOccurrenceDto, ScheduleViewMode } from '../../../models/kanban';
import { getVisibleDays, moveDate, ScheduleDay } from '../scheduleDates';
import { SchedulerToolbar } from './SchedulerToolbar';
import { SchedulerMonthView } from './SchedulerMonthView';
import { SchedulerTimeView } from './SchedulerTimeView';

type KanbanSchedulerProps = {
  displayMode: ScheduleDisplayMode;
  hasError?: boolean;
  isInitialLoading: boolean;
  isRefreshing: boolean;
  occurrences: ScheduleOccurrenceDto[];
  onCreate: (slot: Date) => void;
  onDisplayModeChange: (mode: ScheduleDisplayMode) => void;
  onOpen: (occurrence: ScheduleOccurrenceDto) => void;
  onSelectedDateChange: (date: ScheduleDay) => void;
  onViewModeChange: (mode: ScheduleViewMode) => void;
  selectedDate: ScheduleDay;
  viewMode: ScheduleViewMode;
};

export function KanbanScheduler({ displayMode, hasError = false, isInitialLoading, isRefreshing, occurrences, onCreate, onDisplayModeChange, onOpen, onSelectedDateChange, onViewModeChange, selectedDate, viewMode }: KanbanSchedulerProps) {
  const days = getVisibleDays(selectedDate, viewMode);
  return (
    <Paper className="kanban-scheduler" elevation={0}>
      <SchedulerToolbar
        displayMode={displayMode}
        onDisplayModeChange={onDisplayModeChange}
        onMove={(direction) => onSelectedDateChange(moveDate(selectedDate, viewMode, direction))}
        onToday={() => onSelectedDateChange(ScheduleDay.fromLocal(new Date()))}
        onViewModeChange={onViewModeChange}
        selectedDate={selectedDate}
        viewMode={viewMode}
      />
      {!hasError && !isInitialLoading && !isRefreshing && occurrences.length === 0 && (
        <Box className="scheduler-empty-state" role="status">
          <Typography component="span" variant="body2" sx={{ fontWeight: 600 }}>No scheduled tasks in this range.</Typography>
          {days.some(day => day.exists) && (
            <Typography component="span" color="text.secondary" variant="body2">
              {viewMode === 'Month' ? 'Select a date to add a task.' : 'Select a time to add a task.'}
            </Typography>
          )}
        </Box>
      )}
      <Box className="kanban-scheduler-surface">
        {isRefreshing && <LinearProgress className="scheduler-refresh-progress" />}
        {/* A save also refreshes this view. Retain scroll offsets and keyboard
            position while keeping the covered grid out of the focus order. */}
        <div className="scheduler-grid-content" inert={isInitialLoading}>
          {viewMode === 'Month'
            ? <SchedulerMonthView days={days} occurrences={occurrences} onCreate={onCreate} onOpen={onOpen} selectedDate={selectedDate} />
            : <SchedulerTimeView days={days} occurrences={occurrences} onCreate={onCreate} onOpen={onOpen} />}
        </div>
        {isInitialLoading && (
          <Box className="scheduler-loading" role="status">
            <CircularProgress size={34} />
            <Typography color="text.secondary">Loading schedule...</Typography>
          </Box>
        )}
      </Box>
    </Paper>
  );
}
