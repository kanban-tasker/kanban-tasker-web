import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { KanbanBoard } from '../../src/features/boards/components/KanbanBoard';
import type { BoardColumnPage } from '../../src/features/boards/useBoardTaskPages';
import { column } from '../support/models';

describe('column loading and empty states', () => {
  const readyEmpty: BoardColumnPage = {
    items: [],
    nextCursor: null,
    collectionVersion: 'v1',
    totalCount: 0,
    counts: null,
    loaded: true,
    loading: false,
    refreshRequired: false,
    error: null,
  };
  const view = (page?: BoardColumnPage) => (
    <KanbanBoard
      cards={[]}
      columns={[column({ id: 1 }), column({ id: 2, columnName: 'Closed' })]}
      columnPages={{ ...(page ? { Open: page } : {}), Closed: readyEmpty }}
      dragDisabled
      onMoveTask={() => {}}
      onOpenTask={() => {}}
      tagCatalog={[]}
    />
  );

  it.each([
    ['queued first read', undefined],
    ['pending first read', { ...readyEmpty, loaded: false, loading: true }],
    ['pending refresh of an empty column', { ...readyEmpty, loading: true }],
  ] as const)(
    'shows one centered loading status for %s while ready columns remain empty',
    (_, page) => {
      const { rerender } = render(view(page));
      const pending = within(screen.getByTestId('kanban-column-Open'));
      const ready = within(screen.getByTestId('kanban-column-Closed'));

      expect(pending.getByRole('status', { name: 'Loading Open cards' }).textContent).toBe(
        'Loading cards…',
      );
      expect(pending.queryByText('Drop cards here')).toBeNull();
      expect(pending.getAllByText('Loading cards…')).toHaveLength(1);
      expect(ready.getByText('Drop cards here')).toBeTruthy();

      rerender(view(readyEmpty));

      expect(pending.queryByRole('status')).toBeNull();
      expect(pending.getByText('Drop cards here')).toBeTruthy();
    },
  );

  it.each([
    { ...readyEmpty, error: 'Cards unavailable' },
    { ...readyEmpty, refreshRequired: true },
  ])('keeps failed or invalidated reads out of the empty state', (page) => {
    render(view(page));
    const pending = within(screen.getByTestId('kanban-column-Open'));

    expect(pending.queryByText('Drop cards here')).toBeNull();
    expect(pending.queryByText('Loading cards…')).toBeNull();
    expect(
      pending.getByRole('button', {
        name: page.refreshRequired ? 'Refresh Open cards' : 'Retry Open cards',
      }),
    ).toBeTruthy();
  });
});
