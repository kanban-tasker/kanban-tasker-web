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
