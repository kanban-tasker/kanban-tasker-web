import type { CSSProperties, MouseEvent } from 'react';
import type { ScheduleOccurrenceDto } from '../../../models/kanban';
import { formatDate, isDateOnlyDue } from '../../shared/taskUtils';
import { formatScheduleDateTime, formatScheduleTime, formatScheduleTimeRange, isMultiDayWorkRange, occurrenceEnd, occurrenceStart, occurrenceTaskDue, occurrenceTaskEnd, occurrenceTaskStart } from '../scheduleDateTime';
import { nextDayStart, startOfDay } from '../scheduleDates';
import { priorityClass } from '../scheduleLayout';

type ScheduleEventBlockProps = {
  compact?: boolean;
  dense?: boolean;
  occurrence: ScheduleOccurrenceDto;
  onOpen: (occurrence: ScheduleOccurrenceDto) => void;
  showContext?: boolean;
  style?: CSSProperties;
};

export function ScheduleEventBlock({ compact = false, dense = false, occurrence, onOpen, showContext = false, style }: ScheduleEventBlockProps) {
  const isRange = isMultiDayWorkRange(occurrence);
  const start = occurrenceStart(occurrence);
  const datedRange = formatDatedWorkRange(occurrence);
  const timeLabel = datedRange ?? formatOccurrenceLabel(occurrence, start);
  const title = occurrence.title || 'Untitled task';
  const context = occurrence.workspaceName ? `${occurrence.workspaceName} / ${occurrence.boardName}` : occurrence.boardName;
  const scheduleDetail = buildScheduleDetail(occurrence);
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    onOpen(occurrence);
  };

  return (
    <button
      data-schedule-ordinal={occurrence.projectionOrdinal}
      className={`schedule-event ${priorityClass(occurrence)} ${compact ? 'compact' : ''} ${dense ? 'dense' : ''} ${isRange ? 'range' : ''} ${occurrence.isCompleted ? 'completed' : ''}`}
      onClick={handleClick}
      style={style}
      title={[timeLabel, title, scheduleDetail, context].filter(Boolean).join(' - ')}
      type="button"
    >
      {isRange || datedRange ? (
        <span className="schedule-event-line schedule-event-line-range">
          <span className="schedule-event-time">{timeLabel}</span>
          <strong className="schedule-event-title">{title}</strong>
        </span>
      ) : dense || compact ? (
        <span className="schedule-event-line">
          <span className="schedule-event-time">{timeLabel}</span>
          <strong>{title}</strong>
        </span>
      ) : (
        <>
          <span className="schedule-event-time">{timeLabel}</span>
          <strong className="schedule-event-title">{title}</strong>
          {showContext && <small>{context} / {occurrence.columnName}</small>}
        </>
      )}
      {occurrence.isRecurring && <span className="schedule-event-recurring">Repeats</span>}
    </button>
  );
}

function buildScheduleDetail(occurrence: ScheduleOccurrenceDto) {
  const parts: string[] = [`Shown as ${occurrenceKindLabel(occurrence.kind)}`];
  const taskStart = occurrenceTaskStart(occurrence);
  const taskDue = occurrenceTaskDue(occurrence);
  const taskEnd = occurrenceTaskEnd(occurrence);

  if (taskStart) {
    parts.push(`Start ${formatScheduleDateTime(taskStart)}`);
  }

  if (taskDue) {
    const allDayDue = isDateOnlyDue({ dueAt: occurrence.taskDueAt ?? undefined, startAt: occurrence.taskStartAt ?? undefined, endAt: occurrence.taskEndAt ?? undefined });
    parts.push(`Due ${allDayDue ? formatDate(occurrence.taskDueAt ?? undefined, true) : formatScheduleDateTime(taskDue)}`);
  }

  if (taskEnd) {
    parts.push(`End ${formatScheduleDateTime(taskEnd)}`);
  }

  if (occurrence.isCompleted) {
    parts.push('Completed');
  }

  if (occurrence.isRecurring) {
    parts.push(`Repeats ${formatRecurrence(occurrence)}`);
  }

  return parts.join('; ');
}

function formatRecurrence(occurrence: ScheduleOccurrenceDto) {
  const kind = occurrence.recurrenceKind && occurrence.recurrenceKind !== 'None' ? occurrence.recurrenceKind.toLowerCase() : 'regularly';
  return occurrence.recurrenceInterval > 1 ? `every ${occurrence.recurrenceInterval} ${kind}` : kind;
}

function occurrenceKindLabel(kind: ScheduleOccurrenceDto['kind']) {
  switch (kind) {
    case 'Start':
      return 'Start';
    case 'WorkBlock':
      return 'Work';
    default:
      return 'Due';
  }
}

function formatDatedWorkRange(occurrence: ScheduleOccurrenceDto) {
  if (!occurrence.isAllDay || occurrence.kind !== 'WorkBlock') return null;
  const start = occurrenceTaskStart(occurrence);
  const end = occurrenceTaskEnd(occurrence);
  if (!start || !end || (start.getTime() === startOfDay(start).getTime() && end.getTime() === nextDayStart(start).getTime())) {
    return null;
  }
  return `Work ${formatScheduleTimeRange(start, end, true)}`;
}

function formatOccurrenceLabel(occurrence: ScheduleOccurrenceDto, start: Date) {
  const kind = occurrenceKindLabel(occurrence.kind);
  if (occurrence.isAllDay) return `${kind} all day`;

  if (occurrence.kind !== 'WorkBlock') {
    return `${kind} ${formatScheduleTime(start)}`;
  }

  return `Work ${formatScheduleTimeRange(start, occurrenceEnd(occurrence))}`;
}
