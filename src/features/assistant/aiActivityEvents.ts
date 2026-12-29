export const taskActivityChangedEventName = 'kanban-tasker:task-activity-changed';

export type TaskActivityChangedEventDetail = {
  taskId: number;
};

export function notifyTaskActivityChanged(taskId: number) {
  if (!Number.isFinite(taskId) || taskId <= 0) {
    return;
  }

  window.dispatchEvent(new CustomEvent<TaskActivityChangedEventDetail>(taskActivityChangedEventName, {
    detail: { taskId },
  }));
}
