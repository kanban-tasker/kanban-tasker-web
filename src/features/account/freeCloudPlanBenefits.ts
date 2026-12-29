import type { BillingPlan } from '../../models/kanban';

function limit(plan: BillingPlan, key: string, fallback: number): number {
  for (const features of [plan.features, plan.entitlements]) {
    const value = features?.[key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0 &&
        (value >= Number.MAX_SAFE_INTEGER / 2 || Number.isSafeInteger(value))) return value;
  }
  return fallback;
}

export function freeCloudPlanBenefits(plan: BillingPlan): string[] {
  const workspaces = limit(plan, 'max_workspaces', 1);
  const boards = limit(plan, 'max_boards', 3);
  const tasks = limit(plan, 'max_tasks', 75);
  const lists = limit(plan, 'max_lists', 3);
  const items = limit(plan, 'max_list_items', 30);
  return [
    `${formatLimit(workspaces)} ${workspaces === 1 ? 'workspace' : 'workspaces'}`,
    `${formatLimit(boards)} ${boards === 1 ? 'board' : 'boards'}`,
    `${formatLimit(tasks)} ${tasks === 1 ? 'task' : 'tasks'} total across your account`,
    'Completed tasks count until archived',
    `${formatLimit(lists)} ${lists === 1 ? 'list' : 'lists'}`,
    `${formatLimit(items)} ${items === 1 ? 'list item' : 'list items'}`,
    'Due reminders and notifications',
    'No attachment uploads',
    'No Kora AI',
    'No Microsoft To Do import',
  ];
}

function formatLimit(value: number): string {
  return value >= Number.MAX_SAFE_INTEGER / 2 ? 'Unlimited' : value.toLocaleString();
}
