import { wireValue } from '../../support/transport';

import assert from 'node:assert/strict';
import { test } from 'vitest';
import { requireCompletedAccountDeletion } from '../../../src/services/accountDeletionResult.ts';

test('only explicit deletion completion permits legacy session cleanup', () => {
  for (const response of [
    null,
    undefined,
    {},
    { deleted: false },
    { deleted: 'true' },
    { deleted: 1 },
  ]) {
    let removedSession = false;

    assert.throws(() => {
      requireCompletedAccountDeletion(wireValue(response));
      removedSession = true;
    }, /has not completed/);

    assert.equal(removedSession, false);
  }

  assert.throws(
    () =>
      requireCompletedAccountDeletion(
        wireValue({ deleted: false, message: 'Deletion is still processing.' }),
      ),
    /still processing/,
  );

  const complete = { deleted: true, message: 'Account deleted.' };

  assert.equal(requireCompletedAccountDeletion(wireValue(complete)), complete);
});
