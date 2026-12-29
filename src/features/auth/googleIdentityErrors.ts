import { KanbanApiError } from '../../services/kanbanApi';

export function googleIdentityErrorMessage(exception: unknown): string {
  if (exception instanceof KanbanApiError && exception.code === 'account_link_required') {
    return 'An account already uses this email. Sign in with Microsoft or Apple, then link Google in Account settings.';
  }

  if (exception instanceof KanbanApiError && exception.code === 'identity_link_conflict') {
    return 'That Google sign-in method is already linked to another Kanban account. Unlink it there before linking it here.';
  }

  if (exception instanceof KanbanApiError && exception.code === 'environment_access_denied') {
    return 'This environment is restricted to approved testers. Choose an approved Google account or ask an administrator to add this address.';
  }

  if (exception instanceof KanbanApiError && exception.code === 'google_credential_invalid') {
    return 'Google sign-in could not be verified. Start a fresh Google sign-in and try again.';
  }

  return exception instanceof Error ? exception.message : 'Google sign-in could not be completed.';
}
