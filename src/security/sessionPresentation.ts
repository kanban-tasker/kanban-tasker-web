import type { KanbanAuthUser } from '../services/kanbanApi';

export function formatSessionSignInLabel(
  user: Pick<KanbanAuthUser, 'currentIdentityId' | 'identities'> | null | undefined,
): string {
  const identity = user?.identities.find((candidate) => candidate.id === user.currentIdentityId);
  switch (identity?.provider.trim().toLowerCase()) {
    case 'oidc': return 'Signed in with single sign-on';
    case 'microsoft': return 'Signed in with Microsoft';
    case 'apple': return 'Signed in with Apple';
    case 'google': return 'Signed in with Google';
    default: return 'Signed in to Kanban Tasker';
  }
}
