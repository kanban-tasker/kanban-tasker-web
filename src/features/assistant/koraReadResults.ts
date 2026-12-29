import type { AiConversationMessageDto } from '../../models/kanban';

export function readResultContent(message: AiConversationMessageDto): string | undefined {
  if (message.role !== 'assistant') return undefined;
  const completed = message.actions
    .filter((action) => action.status === 'applied' || action.status === 'failed')
    .filter((action) => Boolean(action.resultContent?.trim()));
  if (!completed.some((action) => action.name === 'search_tasks' || action.name === 'list_boards')) return undefined;
  // Retain other completed outcomes if the exchange combined a lookup and a mutation.
  const results = completed
    .map((action) => action.resultContent?.trim())
    .filter((content): content is string => Boolean(content));
  return results.length ? [...new Set(results)].join('\n\n') : undefined;
}

export function isKoraTaskLink(value: string | undefined): boolean {
  if (!value?.startsWith('/boards?') || /[\s#]/.test(value)) return false;
  const parameters = new URLSearchParams(value.slice('/boards?'.length));
  const allowed = new Set(['workspaceId', 'taskId', 'boardId']);
  const entries = [...parameters.entries()];
  if (entries.some(([key]) => !allowed.has(key) || parameters.getAll(key).length !== 1)) return false;
  if (!parameters.has('workspaceId') || !parameters.has('taskId')) return false;
  // Board hints are optional and parameter order is not significant to the existing router.
  return entries.every(([, id]) => /^[1-9][0-9]*$/.test(id) && Number(id) <= 2_147_483_647);
}
