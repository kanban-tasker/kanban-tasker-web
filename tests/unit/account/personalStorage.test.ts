import { plan } from '../../support/models';

import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { planAttachmentStorageBytes } from '../../../src/features/billing/billingUi.ts';

describe('plan attachment storage', () => {
  const personal = { planCode: 'personal_monthly' };

  test('defaults Personal storage to 25 GiB', () => {
    assert.equal(planAttachmentStorageBytes(plan(personal)), 26_843_545_600);
  });

  test.each([0, 5_368_709_120, 10_737_418_240, 26_843_545_600, 32_212_254_720])(
    'honors a storage quota of %s with feature precedence',
    (quota) => {
      assert.equal(
        planAttachmentStorageBytes(
          plan({ ...personal, features: { 'attachments.storage_bytes': quota } }),
        ),
        quota,
      );

      assert.equal(
        planAttachmentStorageBytes(
          plan({ ...personal, entitlements: { 'attachments.storage_bytes': quota } }),
        ),
        quota,
      );

      assert.equal(
        planAttachmentStorageBytes(
          plan({ ...personal, features: {}, entitlements: { 'attachments.storage_bytes': quota } }),
        ),
        quota,
      );

      assert.equal(
        planAttachmentStorageBytes(
          plan({
            ...personal,
            features: { 'attachments.storage_bytes': quota },
            entitlements: { 'attachments.storage_bytes': 1 },
          }),
        ),
        quota,
      );
    },
  );

  test('gives Free no attachment storage', () => {
    assert.equal(planAttachmentStorageBytes(plan({ planCode: 'free' })), 0);
  });

  test.each([NaN, Infinity, -Infinity, '25 GB', null])(
    'falls back safely for invalid quota %s',
    (invalidQuota) => {
      assert.equal(
        planAttachmentStorageBytes(
          plan({ ...personal, features: { 'attachments.storage_bytes': invalidQuota } }),
        ),
        26_843_545_600,
      );

      assert.equal(
        planAttachmentStorageBytes(
          plan({ ...personal, entitlements: { 'attachments.storage_bytes': invalidQuota } }),
        ),
        26_843_545_600,
      );

      assert.equal(
        planAttachmentStorageBytes(
          plan({
            ...personal,
            features: { 'attachments.storage_bytes': invalidQuota },
            entitlements: { 'attachments.storage_bytes': 0 },
          }),
        ),
        0,
      );
    },
  );

  test('retains the legacy Pro storage fallback', () => {
    assert.equal(planAttachmentStorageBytes(plan({ planCode: 'pro_monthly' })), 5_368_709_120);
  });
});
