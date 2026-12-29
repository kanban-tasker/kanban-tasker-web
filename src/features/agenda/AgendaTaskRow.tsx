import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Button, Checkbox, Chip } from '@mui/material';
import { CalendarDays } from 'lucide-react';
import type { AgendaTaskDto, TaskDto, TaskTagDto } from '../../models/kanban';
import type { KanbanApi } from '../../services/kanbanApi';
import { formatDate, formatTimeRemaining, isDateOnlyDue, isOverdue, priorityColor, taskPriority } from '../shared/taskUtils';
import { readViewportAnchor, restoreViewportAnchor } from '../shared/viewportAnchor';
import { agendaChecklistFor } from './AgendaChecklistCoordinator';
import { AgendaTags } from './AgendaTags';
import { useAgendaDisplay, type AgendaDisplayPage } from './agendaDisplayPreference';
import './agendaTaskRow.css';
import { useDescriptionLines } from '../shared/descriptionPreviewPreference';

type Props = { api: KanbanApi; page: AgendaDisplayPage; task: TaskDto; workspaceId: number;
  context: string; isOpen: boolean; catalog: TaskTagDto[]; onOpen: () => void };

/** Interactive agenda content is deliberately separate from the legacy TaskList button. */
export function AgendaTaskRow({ api, page, task, workspaceId, context, isOpen, catalog, onOpen }: Props) {
  const mode = useAgendaDisplay(page);
  const descriptionLines = useDescriptionLines('agenda');
  const detailed = mode === 'detailed';
  const row = useRef<HTMLDivElement>(null);
  const stepsPanel = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const scope = agendaChecklistFor(api);
  const subscribe = useCallback((changed: () => void) => scope.subscribe(workspaceId, task.id, changed), [scope, workspaceId, task.id]);
  const snapshot = useCallback(() => scope.snapshot(workspaceId, task.id), [scope, workspaceId, task.id]);
  const state = useSyncExternalStore(subscribe, snapshot);
  const summary = task as AgendaTaskDto;
  useEffect(() => { scope.acceptSummary(workspaceId, summary); }, [scope, workspaceId, task]);
  const count = state.page?.totalCount ?? summary.checklistCount ?? 0;
  const completed = state.page?.stepCounts?.completedCount ?? summary.completedChecklistCount ?? 0;
  const bookmark = useCallback(() => readViewportAnchor(stepsPanel.current, 'data-agenda-step-id') ?? null, []);
  useEffect(() => {
    const element = row.current;
    if (!element) return;
    const observer = new IntersectionObserver(entries => setVisible(entries.some(entry => entry.isIntersecting)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (visible && detailed && count > 0 && workspaceId > 0) return scope.observe(workspaceId, task.id, expanded, bookmark);
  }, [scope, workspaceId, task.id, detailed, visible, expanded, count > 0, bookmark]);
  const priority = taskPriority(task);
  const remaining = formatTimeRemaining(task.dueAt, isDateOnlyDue(task));
  const dueStatus = /^(Due|Overdue)/.test(remaining) ? remaining : `Due in ${remaining}`;
  const steps = expanded ? state.page?.items ?? [] : state.preview;
  const [showLoading, setShowLoading] = useState(false);
  const initialLoading = detailed && Boolean(state.page?.loading) && steps.length === 0;
  useEffect(() => {
    setShowLoading(false);
    if (!initialLoading) return;
    const timer = window.setTimeout(() => setShowLoading(true), 800);
    return () => window.clearTimeout(timer);
  }, [initialLoading]);
  const progress = <span className="agenda-checklist-count" aria-label={`${completed}/${count} steps completed`}
    title={`${completed}/${count} steps completed`}>{detailed ? `Checklist · ${completed}/${count}` : `${completed}/${count} steps complete`}</span>;
  const keepAnchor = async (action: () => void | Promise<unknown>) => {
    const anchor = readViewportAnchor(row.current, 'data-task-id') ?? { id: task.id, offset: row.current?.getBoundingClientRect().top ?? 0 };
    const stepAnchor = bookmark();
    const owner = row.current;
    let interrupted = false;
    const interrupt = () => { interrupted = true; };
    const events = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const;
    events.forEach(event => window.addEventListener(event, interrupt, { capture: true, passive: true }));
    try {
      await action();
      await new Promise<void>(resolve => requestAnimationFrame(() => {
        if (!interrupted && owner?.isConnected && row.current === owner) {
          restoreViewportAnchor(owner.parentElement, 'data-task-id', anchor);
          if (stepAnchor) restoreViewportAnchor(stepsPanel.current, 'data-agenda-step-id', stepAnchor);
        }
        resolve();
      }));
    } finally {
      events.forEach(event => window.removeEventListener(event, interrupt, true));
    }
  };
  return <div ref={row} data-task-id={task.id} data-agenda-mode={mode}
    className={`task-row agenda-task-row ${detailed ? 'is-detailed' : 'is-compact'}${task.dueAt ? ' has-due' : ''}${isOpen ? ' is-open' : ''}`}
    onClick={event => { if (!(event.target as Element).closest('button, input, [data-agenda-control]')) onOpen(); }}>
    <span className="task-row-priority" style={{ backgroundColor: priorityColor(priority) }} />
    <div className="task-row-main">
      <div className="agenda-task-heading">
        <button type="button" className="agenda-task-title" onClick={onOpen}>{task.title || 'Untitled task'}</button>
        {priority !== 'None' && <Chip className={`agenda-task-priority priority-${priority.toLowerCase()}`} size="small" label={priority} />}
      </div>
      {detailed && task.description && <span className="agenda-task-description" style={{ WebkitLineClamp: descriptionLines }}>{task.description}</span>}
      <div className="agenda-task-metadata">
        <span className="agenda-task-context">{context}</span>
        {count > 0 && !detailed && progress}
      </div>
      {count > 0 && detailed && <div className="agenda-checklist">
          {progress}
          <div ref={stepsPanel} className="agenda-checklist-steps">
            {steps.map(step => <div key={step.id} data-agenda-step-id={step.id} className="agenda-checklist-step">
              <span data-agenda-control>
                <Checkbox size="small" checked={step.isComplete} disabled={state.uncertain || state.page?.accessDenied}
                  slotProps={{ input: { 'aria-label': `${step.isComplete ? 'Mark incomplete' : 'Complete'}: ${step.title}`,
                    'aria-disabled': state.pending, 'aria-busy': state.pending } }}
                  onChange={(_, checked) => { if (!state.pending) void scope.toggle(workspaceId, task.id, step.id, checked); }} />
              </span>
              <span className={step.isComplete ? 'is-complete' : ''}>{step.title || 'Untitled step'}</span>
            </div>)}
          </div>
          <span role="status" aria-live="polite" className="agenda-sr-only">{state.pending ? 'Saving step…' : state.page?.loading ? 'Loading steps…' : ''}</span>
          {initialLoading && showLoading && <span className="agenda-loading">Loading steps…</span>}
          {(state.error || state.page?.error) && <div role="alert" className="agenda-checklist-error">
            <span>{state.error || state.page?.error}</span>
            <Button size="small" disabled={state.pending || state.page?.loading} onClick={() => void scope.refresh(workspaceId, task.id)}>Retry steps</Button>
          </div>}
          <div className="agenda-checklist-actions">
            {count > 3 && <Button size="small" aria-expanded={expanded} aria-label={expanded ? 'Show fewer checklist steps' : `Show ${count - 3} more checklist steps`} onClick={() => void keepAnchor(() => setExpanded(value => !value))}>{expanded ? 'Show less' : `+${count - 3} more`}</Button>}
            {expanded && state.page?.hasPrevious && <Button size="small" disabled={state.pending || state.uncertain || state.page.loading}
              onClick={() => void keepAnchor(() => scope.navigate(workspaceId, task.id, 'previous'))}>Previous steps</Button>}
            {expanded && state.page?.hasMore && <Button size="small" disabled={state.pending || state.uncertain || state.page.loading}
              onClick={() => void keepAnchor(() => scope.navigate(workspaceId, task.id, 'more'))}>Next steps</Button>}
          </div>
      </div>}
      <AgendaTags task={task} workspaceId={workspaceId} catalog={catalog} detailed={detailed} />
    {task.dueAt && <div className="agenda-task-footer">
      {task.dueAt && <span className={isOverdue(task) ? 'task-row-due is-overdue' : 'task-row-due'}>
        <span><CalendarDays size={14} aria-hidden="true" />{formatDate(task.dueAt, isDateOnlyDue(task))}</span>
        {!task.finishedAt && !task.isArchived && <small>{dueStatus}</small>}
      </span>}
    </div>}
    </div>
  </div>;
}
