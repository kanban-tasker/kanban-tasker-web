import type { TaskSummaryDto } from '../../src/models/collectionSummaries';
import type {
  AgendaTaskDto,
  BillingPlan,
  ColumnDto,
  TaskDto,
  WorkspaceDto,
} from '../../src/models/kanban';

export function taskSummary<T extends Partial<TaskSummaryDto> & Pick<TaskSummaryDto, 'id'>>(
  values: T,
): TaskSummaryDto & T {
  return {
    boardId: 7,
    title: 'Task',
    descriptionPreview: '',
    category: 'Open',
    positionKey: 0,
    colorKey: 'None',
    tags: '',
    isArchived: false,
    isTitleCollapsed: false,
    stepCount: 0,
    completedStepCount: 0,
    attachmentCount: 0,
    ...values,
  };
}

export function task<T extends Partial<TaskDto> & Pick<TaskDto, 'id'>>(values: T): TaskDto & T {
  return { boardId: 7, title: 'Task', category: 'Open', positionKey: values.id, ...values };
}

export function column<T extends Partial<ColumnDto> & Pick<ColumnDto, 'id'>>(
  values: T,
): ColumnDto & T {
  return {
    boardId: 7,
    columnName: 'Open',
    position: 0,
    maxTaskLimit: 0,
    isCompleted: false,
    ...values,
  };
}

export function workspace(values: Partial<WorkspaceDto> & Pick<WorkspaceDto, 'id'>): WorkspaceDto {
  return {
    name: 'Workspace',
    slug: 'workspace',
    role: 'Owner',
    createdAt: '2026-10-01T00:00:00Z',
    ...values,
  };
}

export function agendaTask(
  values: Partial<AgendaTaskDto> & Pick<AgendaTaskDto, 'id'>,
): AgendaTaskDto {
  return {
    ...task(values),
    workspaceId: 1,
    workspaceName: 'Workspace',
    boardName: 'Board',
    columnName: 'Open',
    ...values,
  };
}

export function plan<T extends Partial<BillingPlan>>(values: T): BillingPlan & T {
  return { planCode: 'free', displayName: 'Fixture plan', billingInterval: 'none', ...values };
}
