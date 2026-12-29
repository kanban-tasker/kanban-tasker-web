import assert from 'node:assert/strict';
import type { MouseEvent } from 'react';
import { describe, test, vi } from 'vitest';
import { jumpToSection } from '../../../src/features/shared/sectionNavigation.ts';
import { parseTaskDeepLink } from '../../../src/utils/navigationTargets.ts';

describe('navigation targets', () => {
  test('keeps modified clicks native and focuses an existing section', () => {
    // Account and editor links must retain native modified-click behavior and focus
    // existing sections without navigating, remounting, or changing browser history.
    const sectionCalls: (
      | string[]
      | (string | FocusOptions | undefined)[]
      | (string | boolean | ScrollIntoViewOptions | undefined)[]
    )[] = [];

    vi.stubGlobal('document', {
      getElementById: (id: string) => {
        sectionCalls.push(['lookup', id]);

        return id === 'existing-section'
          ? {
              focus: (options: FocusOptions) => sectionCalls.push(['focus', options]),
              scrollIntoView: (options: ScrollIntoViewOptions) =>
                sectionCalls.push(['scroll', options]),
            }
          : null;
      },
    });

    const click = (overrides = {}) =>
      ({
        button: 0,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        preventDefault: () => sectionCalls.push(['preventDefault']),
        ...overrides,
      }) as unknown as MouseEvent<HTMLAnchorElement>;

    try {
      for (const modifier of [
        { button: 1 },
        { button: 2 },
        { ctrlKey: true },
        { metaKey: true },
        { shiftKey: true },
        { altKey: true },
      ]) {
        jumpToSection(click(modifier), 'existing-section');

        assert.deepEqual(sectionCalls, [], 'Modified clicks stay native');
      }

      jumpToSection(click(), 'missing-section');

      assert.deepEqual(
        sectionCalls,
        [['lookup', 'missing-section']],
        'Missing targets retain the link fallback',
      );

      sectionCalls.length = 0;
      jumpToSection(click(), 'existing-section');

      assert.deepEqual(sectionCalls, [
        ['lookup', 'existing-section'],
        ['preventDefault'],
        ['focus', { preventScroll: true }],
        ['scroll', { block: 'start', behavior: 'instant' }],
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('parses an owned board task link', () => {
    assert.deepEqual(parseTaskDeepLink('/boards', '?workspaceId=4&taskId=12'), {
      taskId: 12,
      workspaceId: 4,
    });
  });

  test('rejects non-board routes and invalid identities', () => {
    assert.equal(parseTaskDeepLink('/lists', '?workspaceId=4&taskId=12'), null);
    assert.equal(parseTaskDeepLink('/boards', '?workspaceId=0&taskId=12'), null);
    assert.equal(parseTaskDeepLink('/boards', '?workspaceId=4&taskId=-1'), null);
    assert.equal(parseTaskDeepLink('/boards', '?workspaceId=4&taskId=12.5'), null);
    assert.equal(parseTaskDeepLink('/boards', '?workspaceId=4&taskId=abc'), null);
  });
});
