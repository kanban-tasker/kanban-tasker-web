import type { CSSProperties, KeyboardEvent, RefObject } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ScheduleOccurrenceDto } from '../../../models/kanban';
import { sameDay, type ScheduleDay } from '../scheduleDates';
import { isMultiDayWorkRange } from '../scheduleDateTime';
import { buildPackedTimeScale, buildRangeLayouts, buildTimedLayout, mapMinuteToTop, occurrenceIntersectsDay } from '../scheduleLayout';
import { ScheduleEventBlock } from './ScheduleEventBlock';
import { SchedulerOverflowButton } from './SchedulerOverflowButton';

const wideRangeLaneLimit = 3;
const compactRangeLaneLimit = 2;
const compactRangeLaneWidth = 760;
const compactRangeLaneHeight = 560;
const timedCardInsetPx = 8;

type SchedulerTimeViewProps = {
  days: ScheduleDay[];
  occurrences: ScheduleOccurrenceDto[];
  onCreate: (slot: Date) => void;
  onOpen: (occurrence: ScheduleOccurrenceDto) => void;
};

export function SchedulerTimeView({ days, occurrences, onCreate, onOpen }: SchedulerTimeViewProps) {
  const [containerRef, visibleRangeLaneLimit] = useResponsiveRangeLaneLimit();
  const rangeLayouts = useMemo(() => buildRangeLayouts(occurrences, days), [days, occurrences]);
  const visibleRangeLayouts = rangeLayouts.filter((layout) => layout.lane < visibleRangeLaneLimit);
  const hiddenRangeOccurrences = [...new Set(rangeLayouts
    .filter((layout) => layout.lane >= visibleRangeLaneLimit)
    .map((layout) => layout.occurrence))];
  const spanRowCount = rangeLayouts.length === 0
    ? 0
    : hiddenRangeOccurrences.length > 0
      ? visibleRangeLaneLimit + 1
      : Math.max(1, Math.max(...visibleRangeLayouts.map((layout) => layout.lane)) + 1);
  const spanCellStyle = spanRowCount > 0
    ? { gridRow: `2 / span ${spanRowCount}`, minHeight: spanRowCount * 39 } as CSSProperties
    : undefined;
  const allDayByDay = useMemo(
    () => days.map(day => day.exists ? occurrences.filter(item => item.isAllDay && !isMultiDayWorkRange(item) && occurrenceIntersectsDay(item, day.start)) : []),
    [days, occurrences]);
  const timeScale = useMemo(() => buildPackedTimeScale(occurrences, days.filter(day => day.exists).map(day => day.start)), [days, occurrences]);
  const timedLayoutByDay = useMemo(() => days.map(day => day.exists ? buildTimedLayout(occurrences, day.start, timeScale) : []), [days, occurrences, timeScale]);
  const dayCountStyle = { '--scheduler-days': days.length } as CSSProperties;
  const today = new Date();
  const showNowLine = days.some((day) => day.exists && sameDay(day.start, today));
  const slots = useMemo(() => {
    const label = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    return days.map(day => {
      const times: { minute: number; date: Date; label: string }[] = [];
      if (day.exists) {
        for (let minute = 0; minute < 1440; minute += 30) {
          const date = slotDate(day.start, minute);
          if (date) times.push({ minute, date, label: label.format(date) });
        }
      }
      return times;
    });
  }, [days]);
  const [focusedTime, setFocusedTime] = useState<number>();
  const initialDay = slots.find(times => times.length && sameDay(times[0].date, today)) ?? slots.find(times => times.length);
  const tabStop = slots.flat().find(slot => slot.date.getTime() === focusedTime)
    ?? initialDay?.find(slot => slot.minute === 9 * 60) ?? initialDay?.[0];

  // Move through real local times only. A clock change can remove half-hour
  // slots, and a date-line change can remove an entire day.
  function moveSlot(event: KeyboardEvent<HTMLButtonElement>, dayIndex: number, timeIndex: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    let column = dayIndex;
    let row = timeIndex;
    switch (event.key) {
      case 'ArrowUp': row--; break;
      case 'ArrowDown': row++; break;
      case 'Home': row = 0; break;
      case 'End': row = slots[column].length - 1; break;
      case 'ArrowLeft':
      case 'ArrowRight': {
        const step = event.key === 'ArrowLeft' ? -1 : 1;
        do { column += step; } while (slots[column]?.length === 0);
        const minute = slots[dayIndex][timeIndex].minute;
        row = slots[column]?.findIndex(slot => slot.minute >= minute) ?? -1;
        break;
      }
      default: return;
    }
    event.preventDefault();
    const next = slots[column]?.[row];
    if (!next) return;
    const target = containerRef.current?.querySelector<HTMLButtonElement>(`[data-slot-time="${next.date.getTime()}"]`);
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  return (
    <div className="scheduler-time-view" ref={containerRef} style={dayCountStyle}>
      <div className="scheduler-time-scroll">
        <div className="scheduler-time-grid">
          <div className="scheduler-time-header">
            <div className="scheduler-time-corner" />
            {days.map((day, index) => {
              const allDay = allDayByDay[index];
              return (
                <div className={`scheduler-day-header ${day.exists && sameDay(day.start, today) ? 'today' : ''}`} key={day.calendarDate.getTime()}>
                  <strong>{day.format({ day: 'numeric', weekday: 'short' })}</strong>
                  <div className="scheduler-all-day-lane">
                    {allDay.slice(0, 3).map((occurrence) => <ScheduleEventBlock compact key={occurrence.id} occurrence={occurrence} onOpen={onOpen} />)}
                    {allDay.length > 3 && (
                      <SchedulerOverflowButton
                        label={`+${allDay.length - 3} all-day`}
                        occurrences={allDay.slice(3)}
                        onOpen={onOpen}
                      />
                    )}
                  </div>
                </div>
              );
            })}
            {spanCellStyle && (
              <>
                <div className="scheduler-span-corner" style={{ ...spanCellStyle, gridColumn: 1 }} />
                {days.map((day, index) => (
                  <div
                    className={`scheduler-span-day-cell ${day.exists && sameDay(day.start, today) ? 'today' : ''}`}
                    key={`span-${day.calendarDate.getTime()}`}
                    style={{ ...spanCellStyle, gridColumn: index + 2 }}
                  />
                ))}
              </>
            )}
            {visibleRangeLayouts.map((layout) => {
              return (
                <div className="scheduler-all-day-range" key={`${layout.occurrence.id}:${layout.start}`} style={{ gridColumn: `${layout.start + 2} / ${layout.end + 2}`, gridRow: layout.lane + 2 }}>
                  <ScheduleEventBlock compact occurrence={layout.occurrence} onOpen={onOpen} />
                </div>
              );
            })}
            {hiddenRangeOccurrences.length > 0 && (
              <div className="scheduler-all-day-range scheduler-all-day-range-overflow" style={{ gridColumn: `2 / ${days.length + 2}`, gridRow: visibleRangeLaneLimit + 2 }}>
                <SchedulerOverflowButton label={`+${hiddenRangeOccurrences.length} spans`} occurrences={hiddenRangeOccurrences} onOpen={onOpen} />
              </div>
            )}
          </div>
          <div className="scheduler-time-body" style={{ height: timeScale.totalHeight }}>
            {timeScale.ticks.filter((tick) => tick.isMinor).map((tick) => (
              <div className="scheduler-minor-line" key={`minor-${tick.minute}`} style={{ top: tick.top }} />
            ))}
            <div className="scheduler-time-gutter">
              {timeScale.ticks.map((tick) => (
                <span className={tick.isMinor ? 'minor' : undefined} key={tick.minute} style={{ top: tick.top }}>{tick.label}</span>
              ))}
            </div>
            {days.map((day, index) => (
              <div className={`scheduler-day-column ${day.exists && sameDay(day.start, today) ? 'today' : ''}`} key={day.calendarDate.getTime()}>
                {slots[index].map((slot, row) => {
                  const { minute, date, label } = slot;
                  const top = mapMinuteToTop(timeScale, minute);
                  return (
                    <button
                      aria-label={`Create task ${label}`}
                      aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Home End"
                      className="scheduler-hour-slot"
                      data-slot-time={date.getTime()}
                      key={minute}
                      onClick={() => onCreate(date)}
                      onFocus={() => setFocusedTime(date.getTime())}
                      onKeyDown={event => moveSlot(event, index, row)}
                      style={{ top, height: mapMinuteToTop(timeScale, minute + 30) - top }}
                      tabIndex={slot === tabStop ? 0 : -1}
                      type="button"
                    />
                  );
                })}
                {timedLayoutByDay[index].map((layout) => {
                  const isPacked = layout.isPacked;
                  return (
                    <ScheduleEventBlock
                      dense={layout.height < 38 || isPacked}
                      key={`${layout.occurrence.id}:${layout.top}`}
                      occurrence={layout.occurrence}
                      onOpen={onOpen}
                      showContext={layout.height >= 74 && !isPacked}
                      style={{
                        height: layout.displayHeight,
                        left: isPacked
                          ? timedCardInsetPx
                          : `calc(${layout.leftPercent * 100}% + ${timedCardInsetPx}px)`,
                        top: layout.displayTop,
                        width: isPacked
                          ? `calc(100% - ${timedCardInsetPx * 2}px)`
                          : `calc(${layout.widthPercent * 100}% - ${timedCardInsetPx * 2}px)`,
                        zIndex: isPacked ? layout.stackRowCount + layout.stackRowIndex : layout.laneCount + layout.lane,
                      }}
                    />
                  );
                })}
              </div>
            ))}
            {showNowLine && <div className="scheduler-now-line" style={{ top: nowOffset(timeScale) }} />}
          </div>
        </div>
      </div>
    </div>
  );
}

function useResponsiveRangeLaneLimit(): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [limit, setLimit] = useState(() => initialRangeLaneLimit());

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') {
      return undefined;
    }

    const observer = new ResizeObserver(([entry]) => {
      const { height, width } = entry.contentRect;
      const nextLimit = width < compactRangeLaneWidth || height < compactRangeLaneHeight
        ? compactRangeLaneLimit
        : wideRangeLaneLimit;
      setLimit((current) => current === nextLimit ? current : nextLimit);
    });

    observer.observe(element);
    const header = element.querySelector<HTMLElement>('.scheduler-time-header');
    const headerObserver = new ResizeObserver(([entry]) => {
      element.style.setProperty('--scheduler-header-height', `${entry.contentRect.height}px`);
    });
    if (header) headerObserver.observe(header);
    return () => {
      observer.disconnect();
      headerObserver.disconnect();
    };
  }, []);

  return [ref, limit];
}

function initialRangeLaneLimit() {
  if (typeof window === 'undefined') {
    return wideRangeLaneLimit;
  }

  return window.innerWidth < 900 || window.innerHeight < 720
    ? compactRangeLaneLimit
    : wideRangeLaneLimit;
}

function slotDate(day: Date, minute: number) {
  const slot = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(minute / 60), minute % 60);
  // Date advances nonexistent local times across a clock change.
  return sameDay(slot, day) && slot.getHours() * 60 + slot.getMinutes() === minute ? slot : null;
}

function nowOffset(timeScale: ReturnType<typeof buildPackedTimeScale>) {
  const now = new Date();
  return mapMinuteToTop(timeScale, now.getHours() * 60 + now.getMinutes());
}
