import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useAgendaDisplay, writeAgendaDisplay } from '../../src/features/agenda/agendaDisplayPreference';

afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });

it('switches synchronized page controls when storage fails, then resumes persistence', () => {
  function Control() {
    const mode = useAgendaDisplay('today');
    return <button onClick={() => writeAgendaDisplay('today', mode === 'compact' ? 'detailed' : 'compact')}>{mode}</button>;
  }
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError'); });
  render(<><Control /><Control /></>);
  fireEvent.click(screen.getAllByRole('button', { name: 'compact' })[0]);
  expect(screen.getAllByRole('button', { name: 'detailed' })).toHaveLength(2);
  write.mockRestore();
  fireEvent.click(screen.getAllByRole('button', { name: 'detailed' })[0]);
  expect(screen.getAllByRole('button', { name: 'compact' })).toHaveLength(2);
  expect(localStorage.getItem('kanban-tasker:agenda-display:today')).toBe('compact');
  expect(localStorage.getItem('kanban-tasker:agenda-display:calendar')).toBeNull();
});
