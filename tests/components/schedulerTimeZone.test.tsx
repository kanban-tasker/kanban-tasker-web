import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { useSchedulerTimeZone } from '../../src/features/scheduler/useSchedulerTimeZone';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

test('detects timezone changes on resume and while open, and removes its timer on unmount', () => {
  vi.useFakeTimers();
  let zone = 'America/Detroit';
  const Original = Intl.DateTimeFormat;
  const options = new Original().resolvedOptions();
  vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => Object.assign(new Original(), {
    resolvedOptions: () => ({ ...options, timeZone: zone }),
  }));
  function Probe() { return <output>{useSchedulerTimeZone()}</output>; }
  const view = render(<Probe />);
  expect(screen.getByText('America/Detroit').textContent).toBe('America/Detroit');

  zone = 'Europe/Berlin';
  fireEvent(window, new Event('focus'));
  expect(screen.getByText('Europe/Berlin').textContent).toBe('Europe/Berlin');

  zone = 'Asia/Kathmandu';
  fireEvent(document, new Event('visibilitychange'));
  expect(screen.getByText('Asia/Kathmandu').textContent).toBe('Asia/Kathmandu');
  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
});
