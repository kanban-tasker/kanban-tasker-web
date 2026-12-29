import type { MoveTaskRequestDto, TaskDto } from '../../models/kanban';

/** Keep a dropped card at its requested visible neighbors while targeted reads reconcile. */
export function optimisticBoardMove(cards: TaskDto[], task: TaskDto, request: MoveTaskRequestDto): TaskDto[] {
  const remaining = cards.filter(card => card.id !== task.id);
  const before = remaining.findIndex(card => card.id === request.beforeTaskId);
  const after = remaining.findIndex(card => card.id === request.afterTaskId);
  const last = remaining.findLastIndex(card => card.category === request.category);
  const index = before >= 0 ? before : after >= 0 ? after + 1 : last >= 0 ? last + 1 : remaining.length;
  return [...remaining.slice(0, index), { ...task, category: request.category }, ...remaining.slice(index)];
}
