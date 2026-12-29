import { Box, Chip, Stack, Typography } from '@mui/material';
import type { BoardDto, ColumnDto, TaskDto, TaskTagDto } from '../models/kanban';
import { formatDate, formatTimeRemaining, isDateOnlyDue, isOverdue, priorityColor, splitTags, taskPriority } from '../features/shared/taskUtils';
import { tagChipStyle } from '../features/shared/tagColor';
import { useVisibleTagColors } from '../features/tags/TagColors';
import { AgendaTaskRow } from '../features/agenda/AgendaTaskRow';
import type { AgendaDisplayPage } from '../features/agenda/agendaDisplayPreference';
import type { KanbanApi } from '../services/kanbanApi';

type TaskListProps = {
  agenda?: { api: KanbanApi; page: AgendaDisplayPage };
  boards: BoardDto[];
  columnsByBoard: Map<number, ColumnDto[]>;
  currentWorkspaceId?: number;
  emptyText: string;
  onOpenTask: (task: TaskDto) => void;
  selectedOpenTaskKey?: string;
  tagCatalog?: TaskTagDto[];
  tasks: TaskDto[];
};

export function TaskList({ agenda, boards, columnsByBoard, currentWorkspaceId = 0, emptyText, onOpenTask, selectedOpenTaskKey = '', tagCatalog = [], tasks }: TaskListProps) {

  if (tasks.length === 0) {
    return (
      <Box className="soft-empty">
        <Typography color="text.secondary">{emptyText}</Typography>
      </Box>
    );
  }

  return (
    <Stack spacing={1}>
      {tasks.map((task) => {
        const board = boards.find((item) => item.id === task.boardId);
        const column = columnsByBoard.get(task.boardId)?.find((item) => item.columnName === task.category);
        const agendaTask = task as TaskDto & { boardName?: string; columnName?: string; workspaceName?: string };
        const priority = taskPriority(task);
        const overdue = isOverdue(task);
        const tags = splitTags(task.tags);
        const taskKey = getTaskKey(task, currentWorkspaceId);
        const isOpen = selectedOpenTaskKey !== '' && taskKey === selectedOpenTaskKey;
        if (agenda) return <AgendaTaskRow key={taskKey} api={agenda.api} page={agenda.page} task={task}
          workspaceId={getTaskWorkspace(task, currentWorkspaceId)} context={formatTaskContext(agendaTask, board?.name, column?.columnName)}
          isOpen={isOpen} catalog={tagCatalog} onOpen={() => onOpenTask(task)} />;
        return (
          <button className={isOpen ? 'task-row is-open' : 'task-row'} data-task-id={task.id} key={task.id} onClick={() => onOpenTask(task)} type="button">
            <span className="task-row-priority" style={{ backgroundColor: priorityColor(priority) }} />
            <span className="task-row-main">
              <strong>{task.title || 'Untitled task'}</strong>
              <span>
                {formatTaskContext(agendaTask, board?.name, column?.columnName)}
              </span>
              {tags.length > 0 && (
                <span className="task-row-tags">
                  <TaskTagChips tags={tags.slice(0, 4)} catalog={tagCatalog} workspaceId={getTaskWorkspace(task, currentWorkspaceId)} display={task.tagDisplay} />
                  {tags.length > 4 && <Chip className="task-row-tag" label={`+${tags.length - 4}`} size="small" />}
                </span>
              )}
            </span>
            <span className="task-row-meta">
              {priority !== 'None' && (
                <Chip className="task-row-priority-chip" label={priority} size="small" />
              )}
              {task.dueAt && (
                <span className={overdue ? 'task-row-due is-overdue' : 'task-row-due'}>
                  <span>{formatDate(task.dueAt, isDateOnlyDue(task))}</span>
                  {!task.finishedAt && !task.isArchived && (
                    <small>{formatTimeRemaining(task.dueAt, isDateOnlyDue(task))}</small>
                  )}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </Stack>
  );
}

function TaskTagChips({ tags, catalog, workspaceId, display }: { tags: string[]; catalog: TaskTagDto[]; workspaceId: number; display?: TaskDto['tagDisplay'] }) {
  const { ref, colorFor, labelFor, pendingFor } = useVisibleTagColors<HTMLSpanElement>(tags, catalog, workspaceId, display);
  return <span ref={ref} className="task-row-tag-group">{tags.map(tag => <Chip
    className={`task-row-tag${pendingFor(tag) ? ' tag-color-pending' : ''}`}
    aria-busy={pendingFor(tag)} key={tag} label={labelFor(tag)} size="small" style={tagChipStyle(colorFor(tag))} />)}</span>;
}

function getTaskWorkspace(task: TaskDto, currentWorkspaceId: number) {
  return (task as TaskDto & { workspaceId?: number }).workspaceId || currentWorkspaceId;
}

function getTaskKey(task: TaskDto, currentWorkspaceId: number) {
  const workspaceId = (task as TaskDto & { workspaceId?: number }).workspaceId || currentWorkspaceId || 0;
  return `${workspaceId}:${task.id}`;
}

function formatTaskContext(task: TaskDto & { boardName?: string; columnName?: string; workspaceName?: string }, boardName?: string, columnName?: string) {
  const resolvedBoard = task.boardName || boardName || 'Unknown board';
  const resolvedColumn = task.columnName || columnName || task.category;
  const boardAndColumn = resolvedColumn ? `${resolvedBoard} - ${resolvedColumn}` : resolvedBoard;
  return task.workspaceName ? `${task.workspaceName} - ${boardAndColumn}` : boardAndColumn;
}
