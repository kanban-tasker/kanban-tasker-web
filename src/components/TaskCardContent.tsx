import { CalendarDays, CheckSquare } from 'lucide-react';
import type { KanbanCard, TaskDto, TaskStepDto, TaskTagDto } from '../models/kanban';
import { formatTaskCardDue, isDateOnlyDue, isOverdue, splitTags, taskPriority } from '../features/shared/taskUtils';
import { tagChipStyle } from '../features/shared/tagColor';
import { isTaskCardSummary } from '../models/collectionSummaries';
import { useCardChecklist } from '../features/boards/useCardChecklist';
import type { ChecklistCountBasis } from '../features/boards/BoardTaskPageCoordinator';
import { useVisibleTagColors } from '../features/tags/TagColors';
import { useDescriptionLines } from '../features/shared/descriptionPreviewPreference';

type TaskCardContentProps = {
  areStepsExpanded?: boolean;
  onStepExpansionToggle?: () => void;
  onStepToggle?: (step: TaskStepDto, isComplete: boolean, counts?: ChecklistCountBasis) => void | Promise<TaskStepDto | void>;
  stepPreviewLimit?: number;
  tagCatalog?: TaskTagDto[];
  task: KanbanCard | TaskDto;
};

export function TaskCardContent({
  areStepsExpanded = false,
  onStepExpansionToggle,
  onStepToggle,
  stepPreviewLimit = 3,
  tagCatalog = [],
  task,
}: TaskCardContentProps) {
  const descriptionLines = useDescriptionLines('board');
  const summary = isTaskCardSummary(task) ? task : null;
  const checklist = useCardChecklist(task.id, Boolean(summary && areStepsExpanded));
  const description = (summary ? summary.descriptionPreview : task.description)?.trim();
  const tags = splitTags(task.tags);
  const { ref: colorViewport, colorFor, labelFor, pendingFor } = useVisibleTagColors<HTMLDivElement>(tags, tagCatalog, undefined, task.tagDisplay);
  const priority = taskPriority(task);
  const steps = [...(summary ? checklist.page?.items ?? summary.stepPreview : task.steps ?? [])]
    .map(step => checklist.optimistic?.step.id === step.id ? checklist.optimistic.step : step)
    .sort((left, right) => left.position - right.position || left.id - right.id);
  const stepCount = checklist.page?.totalCount ?? summary?.stepCount ?? steps.length;
  const completedStepCount = checklist.optimistic?.completedCount
    ?? checklist.page?.stepCounts?.completedCount ?? summary?.completedStepCount ?? steps.filter(step => step.isComplete).length;
  const previewSteps = areStepsExpanded ? steps : steps.slice(0, stepPreviewLimit);
  const hiddenStepCount = Math.max(0, stepCount - previewSteps.length);
  const dueLabel = formatTaskCardDue(task);
  const overdue = isOverdue(task);
  const dueDescription = dueLabel ? `${overdue ? 'Overdue:' : 'Due'} ${dueLabel}${isDateOnlyDue(task) ? ' · All day' : ''}` : '';
  const hasMeta = Boolean(dueLabel || stepCount > 0);

  const handleStepToggle = async (step: TaskStepDto, checked: boolean) => {
    const updatedStep = {
      ...step,
      isComplete: checked,
      completedAt: checked ? new Date().toISOString() : undefined,
    };
    const completedCount = Math.max(0, Math.min(stepCount, completedStepCount + Number(checked) - Number(step.isComplete)));
    const counts = checklist.page?.stepCounts && checklist.page.totalCount !== null
      ? { totalCount: checklist.page.totalCount, completedCount: checklist.page.stepCounts.completedCount }
      : undefined;

    await checklist.mutate(updatedStep, completedCount, async () => {
      return counts ? await onStepToggle?.(step, checked, counts) : await onStepToggle?.(step, checked);
    });
  };

  return (
    <div ref={colorViewport} className={`kt-card-content priority-${priority.toLowerCase()}`}>
      <span className="kt-grabber" aria-hidden="true" />
      <div className="kt-card-header">
        <strong className="kt-card-title">{task.title || 'Untitled task'}</strong>
        {priority !== 'None' && <span className="kt-priority-chip">{priority}</span>}
      </div>
      {description && <p className="kt-card-description" style={{ WebkitLineClamp: descriptionLines }}>{description}</p>}
      {(previewSteps.length > 0 || Boolean(summary && areStepsExpanded)) && (
        <div className="kt-card-steps" aria-label="Task steps">
          {previewSteps.map((step) => (
            <label
              className="kt-card-step"
              key={step.id || `${step.taskId}-${step.position}-${step.title}`}
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => event.stopPropagation()}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <input
                checked={step.isComplete}
                disabled={!onStepToggle || !step.id || checklist.pending || Boolean(summary && checklist.page?.loading)}
                onChange={async (event) => {
                  event.stopPropagation();
                  await handleStepToggle(step, event.target.checked);
                }}
                onClick={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
                type="checkbox"
              />
              <span title={step.title}>{step.title}</span>
            </label>
          ))}
          {stepCount > stepPreviewLimit && onStepExpansionToggle ? (
            <button
              className="kt-card-step-more"
              disabled={checklist.pending}
              onClick={(event) => {
                event.stopPropagation();
                onStepExpansionToggle();
              }}
              onKeyDown={(event) => event.stopPropagation()}
              onPointerDown={(event) => event.stopPropagation()}
              type="button"
            >
              {areStepsExpanded ? 'Show less' : `+${hiddenStepCount} more`}
            </button>
          ) : null}
          {summary && areStepsExpanded && checklist.page?.error && <span role="alert">{checklist.page.error}</span>}
          {checklist.writeError && <span role="alert">{checklist.writeError}</span>}
          {summary && areStepsExpanded && checklist.page?.hasPrevious && (
            <>
              <button
                type="button"
                disabled={checklist.pending || checklist.page.loading}
                onPointerDown={event => event.stopPropagation()}
                onClick={event => {
                  event.stopPropagation();
                  void checklist.previous();
                }}
              >
                Previous steps
              </button>
              <button
                type="button"
                disabled={checklist.pending || checklist.page.loading}
                onPointerDown={event => event.stopPropagation()}
                onClick={event => {
                  event.stopPropagation();
                  void checklist.start();
                }}
              >
                Start of steps
              </button>
            </>
          )}
          {summary && areStepsExpanded && (!checklist.page?.loaded || checklist.page?.hasMore || checklist.page?.error || checklist.page?.refreshRequired) && (
            <button type="button" disabled={checklist.pending || checklist.page?.loading} onPointerDown={event => event.stopPropagation()}
              onClick={event => { event.stopPropagation(); void checklist.more(); }}>
              {checklist.page?.loading ? 'Loading steps…' : checklist.page?.refreshRequired ? 'Refresh steps' : checklist.page?.error ? 'Retry steps' : 'Load more steps'}
            </button>
          )}
        </div>
      )}
      {tags.length > 0 && (
        <div className="kt-tags">
          {tags.map((tag) => (
            <span key={tag} className={pendingFor(tag) ? 'tag-color-pending' : undefined}
              aria-busy={pendingFor(tag)} style={tagChipStyle(colorFor(tag))}>
              {labelFor(tag)}
            </span>
          ))}
        </div>
      )}
      {hasMeta && (
        <div className="kt-card-meta">
          {dueLabel && (
            <span className={overdue ? 'kt-card-due is-overdue' : 'kt-card-due'} title={dueDescription}>
              <CalendarDays aria-hidden="true" size={13} />
              <time aria-label={dueDescription} dateTime={task.dueAt}>{dueLabel}</time>
            </span>
          )}
          {stepCount > 0 && (
            <span aria-label={`${completedStepCount} of ${stepCount} steps complete`}>
              <CheckSquare aria-hidden="true" size={13} /> {completedStepCount}/{stepCount}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
