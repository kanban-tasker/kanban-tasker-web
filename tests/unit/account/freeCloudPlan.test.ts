import { plan } from '../../support/models';

import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { freeCloudPlanBenefits } from '../../../src/features/account/freeCloudPlanBenefits.ts';

describe('Free Cloud plan', () => {
  const fallback = freeCloudPlanBenefits(plan({ planCode: 'free' }));

  test('shows default limits and explains completed-task counting', () => {
    assert.deepEqual(fallback.slice(0, 4), [
      '1 workspace',
      '3 boards',
      '75 tasks total across your account',
      'Completed tasks count until archived',
    ]);
  });

  test.each(['features', 'entitlements'])('honors zero limits from %s', (key) => {
    const benefits = freeCloudPlanBenefits(
      plan({ planCode: 'free', [key]: { max_workspaces: 0, max_boards: 0, max_tasks: 0 } }),
    );

    assert.deepEqual(benefits.slice(0, 3), [
      '0 workspaces',
      '0 boards',
      '0 tasks total across your account',
    ]);
  });

  test('uses singular labels for one item', () => {
    assert.equal(freeCloudPlanBenefits(plan({ features: { max_boards: 1 } }))[1], '1 board');

    const singular = freeCloudPlanBenefits(
      plan({ features: { max_tasks: 1, max_lists: 1, max_list_items: 1 } }),
    );

    assert.equal(singular[2], '1 task total across your account');
    assert.deepEqual(singular.slice(4, 6), ['1 list', '1 list item']);
  });

  test('labels unlimited limits', () => {
    const unlimited = freeCloudPlanBenefits(
      plan({
        features: Object.fromEntries(
          ['max_workspaces', 'max_boards', 'max_tasks', 'max_lists', 'max_list_items'].map(
            (key) => [key, Number.MAX_SAFE_INTEGER],
          ),
        ),
      }),
    );

    assert.deepEqual(unlimited.slice(0, 3), [
      'Unlimited workspaces',
      'Unlimited boards',
      'Unlimited tasks total across your account',
    ]);

    assert.deepEqual(unlimited.slice(4, 6), ['Unlimited lists', 'Unlimited list items']);
  });

  test.each(['features', 'entitlements'])(
    'recognizes all unlimited sentinels from %s',
    (source) => {
      for (const sentinel of [
        Number.MAX_SAFE_INTEGER / 2,
        Number.MAX_SAFE_INTEGER + 1,
        Number.MAX_VALUE,
      ]) {
        const result = freeCloudPlanBenefits(
          plan({ [source]: { max_boards: sentinel, max_tasks: sentinel } }),
        );

        assert.equal(result[1], 'Unlimited boards');
        assert.equal(result[2], 'Unlimited tasks total across your account');
      }
    },
  );

  test('keeps explicit zero features ahead of unlimited entitlements', () => {
    assert.equal(
      freeCloudPlanBenefits(
        plan({ features: { max_tasks: 0 }, entitlements: { max_tasks: Number.MAX_VALUE } }),
      )[2],
      '0 tasks total across your account',
    );
  });

  test('prefers explicit feature limits over entitlements', () => {
    assert.equal(
      freeCloudPlanBenefits(
        plan({ features: { max_boards: 2 }, entitlements: { max_boards: 3 } }),
      )[1],
      '2 boards',
    );
  });

  test('uses entitlements when the feature limit is absent', () => {
    assert.equal(
      freeCloudPlanBenefits(plan({ features: {}, entitlements: { max_tasks: 40 } }))[2],
      '40 tasks total across your account',
    );
  });

  test.each([null, '75', NaN, Infinity, -1, 1.5])(
    'falls back for invalid task limit %s',
    (invalid) => {
      assert.equal(
        freeCloudPlanBenefits(plan({ features: { max_tasks: invalid } }))[2],
        fallback[2],
      );
    },
  );
});
