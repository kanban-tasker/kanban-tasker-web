import type { Priority, TaskDto } from '../../models/kanban';

export const priorities: Priority[] = ['None', 'Low', 'Medium', 'High', 'Critical'];

export function createBlankTask(boardId: number, columnName: string): TaskDto {
  return {
    boardId,
    category: columnName,
    colorKey: 'None',
    description: '',
    dueAt: toApiDate(defaultDueDate()),
    id: 0,
    positionKey: 0,
    priority: 'None',
    reminderOffsetMinutes: -1,
    reminderTime: 'None',
    tags: '',
    title: '',
  };
}

export function defaultDueDate(now = new Date()) {
  const due = new Date(now);
  due.setHours(17, 0, 0, 0);
  if (due <= now) {
    due.setDate(due.getDate() + 1);
  }

  return due;
}

export function formatDate(value?: string, allDay = false) {
  if (!value || Number.isNaN(new Date(value).getTime())) {
    return 'No due date';
  }

  if (allDay) return `${formatShortDate(value, true)} · All day`;

  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    month: 'short',
  }).format(new Date(value));
}

export function formatShortDate(value?: string, allDay = false) {
  if (!value || Number.isNaN(new Date(value).getTime())) {
    return '';
  }

  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric', month: 'short', ...(allDay ? { timeZone: 'UTC' } : {}),
  }).format(new Date(value));
}

export function formatTaskCardDue(task: Pick<TaskDto, 'dueAt' | 'startAt' | 'endAt'>) {
  if (!task.dueAt || Number.isNaN(new Date(task.dueAt).getTime())) return '';

  return isDateOnlyDue(task) ? formatShortDate(task.dueAt, true) : formatDate(task.dueAt);
}

export function formatTimeRemaining(value?: string, allDay = false, now = new Date()) {
  if (!value || Number.isNaN(new Date(value).getTime())) {
    return 'No due time';
  }

  if (allDay) return formatDaysRemaining(value, now);

  const remaining = new Date(value).getTime() - now.getTime();
  if (remaining === 0) {
    return 'Due now';
  }

  const totalMinutes = Math.floor(Math.abs(remaining) / 60_000);
  if (remaining < 0 && totalMinutes === 0) {
    return 'Overdue by less than a minute';
  }

  const prefix = remaining < 0 ? 'Overdue by ' : '';
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return `${prefix}${days}d ${hours}h`;
  }

  if (hours > 0) {
    return `${prefix}${hours}h ${minutes}m`;
  }

  return `${prefix}${minutes}m`;
}

export function priorityColor(priority?: string) {
  switch (priority) {
    case 'Critical':
      return '#de350b';
    case 'High':
      return '#ff5630';
    case 'Medium':
      return '#ffab00';
    case 'Low':
      return '#36b37e';
    default:
      return '#c1c7d0';
  }
}

export function priorityRank(priority?: string) {
  switch (priority) {
    case 'Critical':
      return 0;
    case 'High':
      return 1;
    case 'Medium':
      return 2;
    case 'Low':
      return 3;
    case 'None':
      return 4;
    default:
      return 5;
  }
}

export function splitTags(tags?: string) {
  return (tags ?? '')
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);
}

export function joinTags(tags: string[]) {
  return tags
    .map((tag) => tag.trim())
    .filter(Boolean)
    .filter((tag, index, all) => all.findIndex((item) => item.toLowerCase() === tag.toLowerCase()) === index)
    .join(', ');
}

export function formatPriorityLabel(priority: string): string {
  return priority === 'None' ? 'No priority' : priority;
}

export function taskPriority(task: TaskDto): Priority {
  const value = task.colorKey || task.priority || 'None';
  return priorities.includes(value as Priority) ? (value as Priority) : 'None';
}

export function toApiDate(date: Date) {
  return date.toISOString();
}

export function toApiDateValue(value: string) {
  return value ? new Date(value).toISOString() : undefined;
}

export function toApiDateOnlyValue(value: string) {
  return value ? `${value}T00:00:00.000Z` : undefined;
}

export function toDateInputDate(value?: string) {
  if (!value) {
    return '';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }

  return isUtcMidnight(value)
    ? date.toISOString().slice(0, 10)
    : toInputDate(value).slice(0, 10);
}

export function toInputDate(value?: string) {
  if (!value) {
    return '';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }

  const offset = date.getTimezoneOffset();
  const local = new Date(date.getTime() - offset * 60_000);
  return local.toISOString().slice(0, 16);
}

export function isDateOnlyDue(task: Pick<TaskDto, 'dueAt' | 'startAt' | 'endAt'>) {
  return Boolean(task.dueAt && !task.startAt && !task.endAt && isUtcMidnight(task.dueAt));
}

export function isUtcMidnight(value: string) {
  const date = new Date(value);
  return !Number.isNaN(date.getTime())
    && date.getUTCHours() === 0
    && date.getUTCMinutes() === 0
    && date.getUTCSeconds() === 0
    && date.getUTCMilliseconds() === 0;
}

export function isSameTaskDate(value: string | undefined, date: Date, allDay = false) {
  if (!value) {
    return false;
  }

  if (allDay && !Number.isNaN(new Date(value).getTime())) {
    return new Date(value).toISOString().slice(0, 10) === toLocalDateKey(date);
  }

  const parsed = new Date(value);
  return !Number.isNaN(parsed.getTime()) && parsed.toDateString() === date.toDateString();
}

export function taskDueSortTime(value?: string, allDay = false) {
  if (!value) {
    return Number.POSITIVE_INFINITY;
  }

  if (allDay && !Number.isNaN(new Date(value).getTime())) {
    return dateOnlyLocalEnd(value).getTime();
  }

  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? Number.POSITIVE_INFINITY : parsed;
}

export function isToday(value?: string, allDay = false) {
  return isSameTaskDate(value, new Date(), allDay);
}

export function isOverdue(task: TaskDto, now = new Date(), allDay = isDateOnlyDue(task)) {
  return Boolean(task.dueAt && taskDueSortTime(task.dueAt, allDay) < now.getTime() && !task.finishedAt && !task.isArchived);
}

export function isUpcoming(task: TaskDto) {
  if (!task.dueAt) {
    return false;
  }

  const due = taskDueSortTime(task.dueAt, isDateOnlyDue(task));
  if (!Number.isFinite(due)) {
    return false;
  }

  const todayEnd = new Date();
  todayEnd.setHours(23, 59, 59, 999);
  const weekEnd = new Date();
  weekEnd.setDate(weekEnd.getDate() + 7);
  weekEnd.setHours(23, 59, 59, 999);
  return due > todayEnd.getTime() && due <= weekEnd.getTime();
}

function toLocalDateKey(date: Date) {
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function dateOnlyLocalEnd(value: string) {
  const [year, month, day] = new Date(value).toISOString().slice(0, 10).split('-').map(Number);
  const date = new Date(year, month - 1, day, 23, 59, 59, 999);
  return Number.isNaN(date.getTime()) ? new Date(Number.NaN) : date;
}

function formatDaysRemaining(value: string, now: Date) {
  // Compare calendar dates, not elapsed hours: DST days are not always 24 hours long.
  const due = new Date(value);
  const dueDay = Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate());
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((dueDay - today) / 86_400_000);
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  if (days > 1) return `Due in ${days} days`;
  return `Overdue by ${-days} ${days === -1 ? 'day' : 'days'}`;
}
