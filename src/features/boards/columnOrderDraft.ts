import type { ColumnDto } from '../../models/kanban';
import type { ColumnOrderIntent } from '../../models/columnPaging';

export function moveColumnDraft(items: ColumnDto[], moves: ColumnOrderIntent[], from: number, to: number) {
  if (from < 0 || to < 0 || from >= items.length || to >= items.length || from === to) return { items, moves };
  const count = Math.abs(to - from);
  if (moves.length + count > 100) throw new Error('Save this column order before making more moves.');
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  const direction = (to > from ? 1 : -1) as -1 | 1;
  return { items: next, moves: [...moves, ...Array.from({ length: count }, () => ({ columnId: item.id, direction }))] };
}
