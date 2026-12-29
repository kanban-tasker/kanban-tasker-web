import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TaskCardContent } from '../../src/components/TaskCardContent';
import { task, taskSummary } from '../support/models';
import { taskSummaryCard } from '../../src/models/collectionSummaries';
import {
  CardStepReaderContext,
  type CardStepReader,
} from '../../src/features/boards/useCardChecklist';
import { deferred } from '../support/transport';

describe('task card metadata', () => {
  it('reads tags before the due date and checklist summary', () => {
    const { container } = render(
      <TaskCardContent
        task={task({
          id: 1,
          title: 'Release',
          tags: 'Frontend',
          dueAt: '2099-10-22T17:00:00Z',
          steps: [{ id: 2, taskId: 1, title: 'Review', position: 0, isComplete: false }],
        })}
      />,
    );

    const tag = screen.getByText('Frontend');
    const date = screen.getByLabelText(/^Due /);

    expect(date.tagName).toBe('TIME');
    expect(date.getAttribute('datetime')).toBe('2099-10-22T17:00:00Z');
    expect(tag.compareDocumentPosition(date) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(date.parentElement?.querySelector('svg[aria-hidden="true"]')).not.toBeNull();

    expect(
      container
        .querySelector('.kt-card-meta')
        ?.contains(screen.getByLabelText('0 of 1 steps complete')),
    ).toBe(true);
  });

  it.each([
    { isArchived: false, finishedAt: undefined, overdue: true },
    { isArchived: true, finishedAt: undefined, overdue: false },
    { isArchived: false, finishedAt: '2020-01-02T12:00:00Z', overdue: false },
  ])(
    'preserves overdue meaning for archived=$isArchived, finished=$finishedAt',
    ({ overdue, ...flags }) => {
      render(<TaskCardContent task={task({ id: 1, dueAt: '2020-01-01T12:00:00Z', ...flags })} />);

      const date = screen.getByLabelText(overdue ? /^Overdue:/ : /^Due /);

      expect(date.parentElement?.classList.contains('is-overdue')).toBe(overdue);
    },
  );

  it.each([undefined, 'not-a-date'])('omits a missing or invalid due date (%s)', (dueAt) => {
    const { container } = render(<TaskCardContent task={task({ id: 1, dueAt })} />);

    expect(container.querySelector('time')).toBeNull();
    expect(container.querySelector('.kt-card-meta')).toBeNull();
  });

  it('labels all-day dates and dispatches the actual checklist toggle', async () => {
    const toggle = vi.fn();
    const step = { id: 2, taskId: 1, title: 'Review', position: 0, isComplete: false };

    render(
      <TaskCardContent
        task={task({ id: 1, dueAt: '2099-10-22T00:00:00Z', steps: [step] })}
        onStepToggle={toggle}
      />,
    );

    expect(screen.getByLabelText(/All day/)).toBeTruthy();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Review' }));
    await waitFor(() => expect(toggle).toHaveBeenCalledExactlyOnceWith(step, true));
  });
});

describe('optimistic card checklist', () => {
  it('uses the expanded checklist count rather than an older board summary', async () => {
    const held = deferred<import('../../src/models/kanban').TaskStepDto>();
    const step = { id: 2, taskId: 1, title: 'Newer completion', position: 4, isComplete: true };
    const toggle = vi.fn(() => held.promise);
    let failRead = false;
    const read: CardStepReader = async () => {
      if (failRead) throw new Error('Checklist refresh unavailable');
      return {
        items: [step], totalCount: 5, stepCounts: { completedCount: 2 },
        nextCursor: null, collectionVersion: 'newer',
      };
    };
    render(
      <CardStepReaderContext.Provider value={read}>
        <TaskCardContent task={taskSummaryCard(taskSummary({ id: 1, stepCount: 5, completedStepCount: 0, stepPreview: [] }))}
          areStepsExpanded onStepToggle={toggle} />
      </CardStepReaderContext.Provider>,
    );
    await screen.findByRole('checkbox', { name: 'Newer completion' });
    expect(screen.getByLabelText('2 of 5 steps complete')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.getByLabelText('1 of 5 steps complete')).toBeTruthy();
    expect(toggle).toHaveBeenCalledWith(step, false, { totalCount: 5, completedCount: 2 });
    failRead = true;
    await act(async () => held.resolve({ ...step, isComplete: false }));
    expect(screen.getByLabelText('1 of 5 steps complete')).toBeTruthy();
    expect(screen.getByText('Checklist refresh unavailable')).toBeTruthy();
  });

  const step = { id: 2, taskId: 1, title: 'Review', position: 0, isComplete: false };
  const card = (isComplete: boolean) =>
    taskSummaryCard(
      taskSummary({
        id: 1,
        stepCount: 1,
        completedStepCount: Number(isComplete),
        stepPreview: [{ ...step, isComplete }],
      }),
    );

  it.each([false, true])(
    'keeps expansion changes serialized with a pending save (expanded=%s)',
    async (expanded) => {
      const held = deferred<void>();
      const toggle = vi.fn(() => held.promise);
      const expand = vi.fn();
      const longCard = (isComplete: boolean) => ({ ...card(isComplete), stepCount: 4 });
      const view = (isComplete: boolean) => (
        <TaskCardContent
          task={longCard(isComplete)}
          areStepsExpanded={expanded}
          onStepExpansionToggle={expand}
          onStepToggle={toggle}
        />
      );
      const { rerender } = render(view(false));

      fireEvent.click(screen.getByRole('checkbox', { name: 'Review' }));
      const expansion = screen.getByRole('button', {
        name: expanded ? 'Show less' : '+3 more',
      });

      expect((expansion as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(expansion);
      expect(expand).not.toHaveBeenCalled();
      expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
      expect(toggle).toHaveBeenCalledTimes(1);

      rerender(view(true));
      await act(async () => held.resolve());

      expect((expansion as HTMLButtonElement).disabled).toBe(false);
      fireEvent.click(expansion);
      expect(expand).toHaveBeenCalledTimes(1);
      expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
    },
  );

  it.each([false, true])(
    'immediately toggles a paged preview from completed=%s',
    async (isComplete) => {
      const held = deferred<void>();
      const toggle = vi.fn(() => held.promise);
      const { rerender } = render(
        <TaskCardContent task={card(isComplete)} onStepToggle={toggle} />,
      );

      fireEvent.click(screen.getByRole('checkbox', { name: 'Review' }));

      expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(!isComplete);
      expect(screen.getByLabelText(`${Number(!isComplete)} of 1 steps complete`)).toBeTruthy();
      expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true);
      expect(toggle).toHaveBeenCalledTimes(1);

      // The authoritative column can arrive before the write handler returns.
      rerender(<TaskCardContent task={card(!isComplete)} onStepToggle={toggle} />);
      expect(screen.getByLabelText(`${Number(!isComplete)} of 1 steps complete`)).toBeTruthy();

      await act(async () => held.resolve());

      expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(!isComplete);
      expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(false);
    },
  );

  it('rolls back a rejected collapsed preview and allows an explicit retry', async () => {
    const held = deferred<void>();
    const toggle = vi.fn(() => held.promise);
    render(<TaskCardContent task={card(false)} onStepToggle={toggle} />);

    fireEvent.click(screen.getByRole('checkbox'));
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);

    await act(async () => held.reject(new Error('Could not save step')));

    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(false);
    expect(screen.getByLabelText('0 of 1 steps complete')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('Could not save step');
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it('does not leak an old workspace write or rollback into its replacement', async () => {
    const held = deferred<void>();
    const toggle = vi.fn(() => held.promise);
    const reader = (): CardStepReader => vi.fn();
    const firstReader = reader();
    const secondReader = reader();
    const view = (read: CardStepReader) => (
      <CardStepReaderContext.Provider value={read}>
        <TaskCardContent task={card(false)} onStepToggle={toggle} />
      </CardStepReaderContext.Provider>
    );
    const { rerender } = render(view(firstReader));

    fireEvent.click(screen.getByRole('checkbox'));
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);

    rerender(view(secondReader));
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    await act(async () => held.reject(new Error('Old workspace rejected')));

    expect(screen.queryByRole('alert')).toBeNull();
    expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(false);
  });
});
