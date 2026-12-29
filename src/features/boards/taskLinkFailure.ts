import { independent } from '../../config/env';
import { KanbanApiAuthError, KanbanApiError } from '../../services/kanbanApi';

export type TaskLinkFailure = { message: string; canRetry: boolean };

export const unavailableTaskWorkspace: TaskLinkFailure = {
  message: "This task's workspace isn't available to this account. It may have been removed or your access may have changed.",
  canRetry: false,
};

export function describeTaskLinkFailure(exception: unknown): TaskLinkFailure {
  if (exception instanceof KanbanApiAuthError || (exception instanceof KanbanApiError && exception.status === 401)) {
    return { message: 'Sign in again to open this task. You can check your account from Account.', canRetry: false };
  }
  if (exception instanceof KanbanApiError && (exception.status === 403 || exception.status === 404)) {
    return { message: "This task isn't available or you don't have access to it.", canRetry: false };
  }
  if (exception instanceof KanbanApiError && exception.status === 402) {
    if (independent) return { message: 'Check your workspace access with your server administrator.', canRetry: false };
    return { message: 'Your current plan does not allow this action. Check your access from Account.', canRetry: false };
  }
  // Do not present service outages as deleted tasks, or expose a raw server response.
  return { message: "We couldn't open this task right now. Check your connection and try again.", canRetry: true };
}
