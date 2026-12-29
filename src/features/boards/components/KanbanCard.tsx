import { useCallback, useId } from 'react';
import { defaultCollisionDetection } from '@dnd-kit/collision';
import { KeyboardSensor, PointerSensor, useDraggable, useDroppable } from '@dnd-kit/react';
import type { TaskDto, TaskStepDto, TaskTagDto } from '../../../models/kanban';
import { TaskCardContent } from '../../../components/TaskCardContent';
import { cardId, type DragData } from './kanbanBoardTypes';

const cardSensors = [
  PointerSensor,
  KeyboardSensor.configure({
    preventActivation: (event, source) => event.key === 'Enter'
      || KeyboardSensor.defaults.preventActivation(event, source),
  }),
];

type KanbanCardProps = {
  active: boolean;
  areStepsExpanded: boolean;
  columnName: string;
  disabled: boolean;
  onCardPointerMove: (target: DragData, rect: DOMRect, clientY: number) => void;
  onOpenTask: (task: TaskDto) => void;
  onStepExpansionToggle: (taskId: number) => void;
  onStepToggle?: (task: TaskDto, step: TaskStepDto, isComplete: boolean, counts?: import('../BoardTaskPageCoordinator').ChecklistCountBasis) => void | Promise<TaskStepDto | void>;
  tagCatalog: TaskTagDto[];
  task: TaskDto;
};

export function KanbanCard({
  active,
  areStepsExpanded,
  columnName,
  disabled,
  onCardPointerMove,
  onOpenTask,
  onStepExpansionToggle,
  onStepToggle,
  tagCatalog,
  task,
}: KanbanCardProps) {
  const instructionsId = useId();
  const { isDragging, ref: draggableRef } = useDraggable<DragData>({
    data: { columnName, taskId: task.id, type: 'card' },
    disabled,
    id: cardId(task.id),
    sensors: cardSensors,
    type: 'card',
  });
  const { ref: droppableRef } = useDroppable<DragData>({
    accept: 'card',
    collisionDetector: defaultCollisionDetection,
    collisionPriority: 2,
    data: { columnName, taskId: task.id, type: 'card' },
    id: `${cardId(task.id)}:drop`,
  });
  const setRefs = useCallback((element: Element | null) => {
    // A disabled drag activator receives aria-disabled from dnd-kit. The card's
    // separate open action must remain available while filtering or sorting.
    draggableRef(disabled ? null : element);
    if (disabled) element?.removeAttribute('aria-disabled');
    droppableRef(element);
  }, [disabled, draggableRef, droppableRef]);

  return (
    <div
      aria-describedby={instructionsId}
      className={`kanban-card${isDragging || active ? ' drag-source-placeholder' : ''}`}
      data-kanban-column-name={columnName}
      data-kanban-task-id={task.id}
      data-testid={`kanban-card-${task.id}`}
      onClick={() => onOpenTask(task)}
      // Card movement uses dnd-kit pointer/keyboard sensors, not HTML text drag.
      // A quick gesture while saving can otherwise drag selected card text.
      onDragStart={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || (disabled && event.key === ' ')) {
          event.preventDefault();
          onOpenTask(task);
        }
      }}
      onPointerMove={(event) => {
        if (!task.id) {
          return;
        }

        onCardPointerMove({
          columnName,
          taskId: task.id,
          type: 'card',
        }, event.currentTarget.getBoundingClientRect(), event.clientY);
      }}
      ref={setRefs}
      role="button"
      tabIndex={0}
    >
      <span hidden id={instructionsId}>
        {disabled
          ? 'Press Enter or Space to open.'
          : 'Press Enter to open. Press Space to pick up, arrow keys to move, and Escape to cancel.'}
      </span>
      <TaskCardContent
        areStepsExpanded={areStepsExpanded}
        onStepExpansionToggle={() => onStepExpansionToggle(task.id)}
        onStepToggle={onStepToggle ? (step, isComplete, counts) => onStepToggle(task, step, isComplete, counts) : undefined}
        tagCatalog={tagCatalog}
        task={task}
      />
    </div>
  );
}
