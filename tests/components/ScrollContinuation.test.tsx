import { fireEvent, render, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ScrollContinuation } from '../../src/features/shared/ScrollContinuation';

it('allows a new gesture after a continuation fails before returning a promise', async () => {
  const more = vi.fn().mockImplementationOnce(() => { throw new Error('Read failed'); });
  render(<ScrollContinuation state={{ hasMore: true }} label="cards" more={more} />);

  fireEvent.wheel(window, { deltaY: 1 });
  await waitFor(() => expect(more).toHaveBeenCalledTimes(1));
  fireEvent.wheel(window, { deltaY: 1 });
  expect(more).toHaveBeenCalledTimes(2);
});

it('lets the focused button own Space without also loading on keydown', () => {
  const more = vi.fn();
  const { getByRole } = render(<ScrollContinuation state={{ hasMore: true }} label="cards" more={more} />);
  const button = getByRole('button', { name: 'Continue loading cards' });
  button.focus();
  fireEvent.keyDown(button, { key: ' ' });
  expect(more).not.toHaveBeenCalled();
  fireEvent.keyUp(button, { key: ' ' });
  fireEvent.click(button);
  expect(more).toHaveBeenCalledTimes(1);
});

it('still accepts Space as a scroll gesture outside controls', () => {
  const more = vi.fn();
  render(<ScrollContinuation state={{ hasMore: true }} label="cards" more={more} />);
  fireEvent.keyDown(window, { key: ' ' });
  expect(more).toHaveBeenCalledTimes(1);
});

it.each([
  { name: 'Continue loading cards', state: { hasMore: true } },
  { name: 'Retry cards', state: { error: 'Read failed' } },
  { name: 'Refresh cards', state: { refreshRequired: true } },
])('keeps $name usable after a thrown or rejected read', async ({ name, state }) => {
  const more = vi.fn()
    .mockImplementationOnce(() => { throw new Error('Read failed'); })
    .mockRejectedValueOnce(new Error('Read failed asynchronously'))
    .mockResolvedValueOnce(true);
  const { getByRole } = render(<ScrollContinuation state={state} label="cards" more={more} />);
  const button = getByRole('button', { name });

  for (let attempt = 1; attempt <= 3; attempt++) {
    fireEvent.click(button);
    await waitFor(() => expect(more).toHaveBeenCalledTimes(attempt));
  }
});
