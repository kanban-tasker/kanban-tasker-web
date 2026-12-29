import { Box, IconButton, Tooltip, Typography } from '@mui/material';
import { useSortable } from '@dnd-kit/react/sortable';
import { ArrowDown, ArrowUp, GripVertical, Pencil, Trash2 } from 'lucide-react';
import type { ColumnDto } from '../../../models/kanban';

type ColumnManagerRowProps = {
  column: ColumnDto;
  index: number;
  count: number;
  isEditing: boolean;
  disabled?: boolean;
  reorderDisabled?: boolean;
  onMove: (columnId: number, direction: -1 | 1) => void;
  onEdit: (column: ColumnDto) => void;
  onDelete: (column: ColumnDto) => void;
};

export function ColumnManagerRow({ column, index, count, isEditing, disabled = false, reorderDisabled = false, onMove, onEdit, onDelete }: ColumnManagerRowProps) {
  const { ref, handleRef, isDragging } = useSortable({
    id: column.id,
    index,
    type: 'managed-column',
    accept: 'managed-column',
    transition: { duration: 180, easing: 'ease-out' },
    disabled: disabled || reorderDisabled,
  });

  return (
    <Box data-column-id={column.id} className={`column-manager-row${isDragging ? ' dragging' : ''}${isEditing ? ' editing' : ''}`} ref={ref}>
      <IconButton
        aria-label={`Reorder ${column.columnName}`}
        className="column-drag-handle"
        ref={handleRef}
        size="small"
        disabled={disabled || reorderDisabled}
        title="Drag to reorder, or press Space and use arrow keys"
      >
        <GripVertical size={18} />
      </IconButton>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography noWrap sx={{ fontWeight: 700 }}>
          {column.columnName}
        </Typography>
        <Typography color="text.secondary" variant="caption">
          {column.maxTaskLimit > 0 ? `Max ${column.maxTaskLimit}` : 'No max'}
        </Typography>
      </Box>
      <Box className="column-manager-actions">
        <Tooltip title="Move up">
          <span>
            <IconButton aria-label="Move up" disabled={disabled || reorderDisabled || index === 0} onClick={() => onMove(column.id, -1)} size="small">
              <ArrowUp size={16} />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title="Move down">
          <span>
            <IconButton aria-label="Move down" disabled={disabled || reorderDisabled || index === count - 1} onClick={() => onMove(column.id, 1)} size="small">
              <ArrowDown size={16} />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title="Edit column">
          <IconButton aria-label="Edit column" disabled={disabled} onClick={() => onEdit(column)} size="small">
            <Pencil size={16} />
          </IconButton>
        </Tooltip>
        <Tooltip title="Delete column and tasks">
          <IconButton aria-label="Delete column and tasks" disabled={disabled} color="error" onClick={() => onDelete(column)} size="small">
            <Trash2 size={16} />
          </IconButton>
        </Tooltip>
      </Box>
    </Box>
  );
}
