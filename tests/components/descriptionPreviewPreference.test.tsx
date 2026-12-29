import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DescriptionPreviewSettings } from '../../src/features/shared/DescriptionPreviewSettings';
import { readDescriptionLines, writeDescriptionLines } from '../../src/features/shared/descriptionPreviewPreference';
import { TaskCardContent } from '../../src/components/TaskCardContent';
import { task } from '../support/models';

afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });

it('persists independent limits and updates an already rendered card without replacing it', () => {
  const { container } = render(<><DescriptionPreviewSettings /><TaskCardContent task={task({ id: 1, description: 'Long description' })} /></>);
  const description = container.querySelector('.kt-card-description') as HTMLElement;
  expect(description.style.webkitLineClamp).toBe('2');
  expect(readDescriptionLines('agenda')).toBe(4);
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Board card lines' }), { target: { value: '10' } });
  expect(description.style.webkitLineClamp).toBe('10');
  expect(container.querySelector('.kt-card-description')).toBe(description);
  expect(readDescriptionLines('agenda')).toBe(4);
  cleanup();
  render(<DescriptionPreviewSettings />);
  expect((screen.getByRole('spinbutton', { name: 'Board card lines' }) as HTMLInputElement).value).toBe('10');
});

it('normalizes invalid stored and edited values, including empty drafts', () => {
  localStorage.setItem('kanban-tasker:description-preview:board', 'invalid');
  expect(readDescriptionLines('board')).toBe(2);
  render(<DescriptionPreviewSettings />);
  const input = screen.getByRole('spinbutton', { name: 'Board card lines' });
  for (const [draft, expected] of [['99', 10], ['-2', 1], ['3.8', 3], ['', 3]] as const) {
    fireEvent.change(input, { target: { value: draft } });
    fireEvent.blur(input);
    expect(readDescriptionLines('board')).toBe(expected);
  }
});

it('updates controls with storage unavailable and resumes persistence without losing the value', () => {
  render(<DescriptionPreviewSettings />);
  const save = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Unavailable'); });
  act(() => writeDescriptionLines('agenda', 8));
  expect((screen.getByRole('spinbutton', { name: 'Detailed agenda lines' }) as HTMLInputElement).value).toBe('8');
  save.mockRestore();
  act(() => writeDescriptionLines('agenda', 7));
  expect(localStorage.getItem('kanban-tasker:description-preview:agenda')).toBe('7');
});
