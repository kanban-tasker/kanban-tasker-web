export type TaskDeepLinkTarget = {
  taskId: number;
  workspaceId: number;
};

export function parseTaskDeepLink(pathname: string, search: string): TaskDeepLinkTarget | null {
  if (pathname !== '/boards') {
    return null;
  }

  const params = new URLSearchParams(search);
  const taskId = parsePositiveInteger(params.get('taskId'));
  const workspaceId = parsePositiveInteger(params.get('workspaceId'));
  return taskId && workspaceId ? { taskId, workspaceId } : null;
}

function parsePositiveInteger(value: string | null) {
  if (!value || !/^[1-9]\d*$/.test(value)) {
    return 0;
  }

  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}
