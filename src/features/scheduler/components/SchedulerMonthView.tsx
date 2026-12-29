import type { ScheduleOccurrenceDto } from '../../../models/kanban';
import { sameDay, type ScheduleDay } from '../scheduleDates';
import { isMultiDayWorkRange, occurrenceStart } from '../scheduleDateTime';
import { buildRangeLayouts, occurrenceIntersectsDay } from '../scheduleLayout';
import { ScheduleEventBlock } from './ScheduleEventBlock';
import { SchedulerOverflowButton } from './SchedulerOverflowButton';

type SchedulerMonthViewProps = {
  occurrences: ScheduleOccurrenceDto[];
  onCreate: (slot: Date) => void;
  onOpen: (occurrence: ScheduleOccurrenceDto) => void;
  selectedDate: ScheduleDay;
  days: ScheduleDay[];
};

export function SchedulerMonthView(props: SchedulerMonthViewProps) {
  const weeks = [];
  for (let index = 0; index < props.days.length; index += 7) {
    const week = props.days.slice(index, index + 7);
    weeks.push(<SchedulerMonthWeek key={week[0].calendarDate.getTime()} {...props} days={week} />);
  }

  return (
    <div className="scheduler-month-view">
      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => <strong className="scheduler-month-weekday" key={day}>{day}</strong>)}
      {weeks}
    </div>
  );
}

function SchedulerMonthWeek({ days: week, occurrences, onCreate, onOpen, selectedDate }: SchedulerMonthViewProps) {
  const visibleMonth = selectedDate.calendarDate.getUTCMonth();
  const ranges = buildRangeLayouts(occurrences, week);
  const laneCount = ranges.reduce((count, range) => Math.max(count, range.lane + 1), 0);
  const rangeRows = laneCount ? `repeat(${laneCount}, max-content) ` : '';
  return (
    <div className="scheduler-month-week"
      style={{ gridTemplateRows: `max-content ${rangeRows}1fr` }}>
      {week.map((day, column) => {
        const dayOccurrences = day.exists ? occurrences
          .filter(item => !isMultiDayWorkRange(item) && occurrenceIntersectsDay(item, day.start))
          .sort((left, right) => Number(right.isAllDay) - Number(left.isAllDay) || occurrenceStart(left).getTime() - occurrenceStart(right).getTime()) : [];
        const isToday = day.exists && sameDay(day.start, new Date());
        return (
          <div className={`scheduler-month-cell ${day.calendarDate.getUTCMonth() !== visibleMonth ? 'muted' : ''} ${isToday ? 'today' : ''}`}
            key={day.calendarDate.getTime()} style={{ gridColumn: column + 1 }}>
            <button
              aria-current={isToday ? 'date' : undefined}
              aria-label={day.exists ? `Create task on ${day.format({ dateStyle: 'full' })}` : day.format({ dateStyle: 'full' })}
              className="scheduler-month-date"
              disabled={!day.exists}
              onClick={() => onCreate(day.start)}
              type="button"
            >
              {day.calendarDate.getUTCDate()}
            </button>
            <div className="scheduler-month-appointments">
              {dayOccurrences.slice(0, 3).map(item => <ScheduleEventBlock compact key={item.id} occurrence={item} onOpen={onOpen} />)}
              {dayOccurrences.length > 3 && (
                <SchedulerOverflowButton label={`+${dayOccurrences.length - 3} more`} occurrences={dayOccurrences.slice(3)} onOpen={onOpen} />
              )}
            </div>
          </div>
        );
      })}
      {ranges.map(({ occurrence, start, end, lane }) => (
        <div className="scheduler-month-range" key={`${occurrence.id}-${start}`}
          style={{ gridColumn: `${start + 1} / ${end + 1}`, gridRow: lane + 2 }}>
          <ScheduleEventBlock compact occurrence={occurrence} onOpen={onOpen} />
        </div>
      ))}
    </div>
  );
}
