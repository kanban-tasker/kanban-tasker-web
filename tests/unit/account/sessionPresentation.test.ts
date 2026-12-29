import { wireValue } from '../../support/transport';

import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { formatSessionSignInLabel } from '../../../src/security/sessionPresentation.ts';

describe('session sign-in label', () => {
  const identities = [
    { id: 1, provider: 'microsoft' },
    { id: 2, provider: 'google' },
    { id: 3, provider: 'apple' },
  ];

  test.each([
    [1, 'Microsoft'],
    [2, 'Google'],
    [3, 'Apple'],
  ])('labels current identity %s as %s', (currentIdentityId, provider) => {
    assert.equal(
      formatSessionSignInLabel(wireValue({ currentIdentityId, identities })),
      `Signed in with ${provider}`,
    );
  });

  test('trims provider names', () => {
    assert.equal(
      formatSessionSignInLabel(
        wireValue({ currentIdentityId: 2, identities: [{ id: 2, provider: ' Google ' }] }),
      ),
      'Signed in with Google',
    );
  });

  test.each([
    null,
    undefined,
    { identities },
    { currentIdentityId: 99, identities },
    { currentIdentityId: 4, identities: [{ id: 4, provider: 'unknown-provider' }] },
  ])('uses a neutral label for missing or unknown current identity %j', (user) => {
    assert.equal(formatSessionSignInLabel(wireValue(user)), 'Signed in to Kanban Tasker');
  });
});
