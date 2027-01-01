import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  IconButton,
  InputAdornment,
  InputLabel,
  MenuItem,
  Select,
  Skeleton,
  Stack,
  TextField,
  Toolbar,
  Tooltip,
  Typography,
} from '@mui/material';
import { Archive, ChevronDown, Columns3, FolderKanban, Plus, RefreshCcw, Search, X } from 'lucide-react';
import type { BoardDto, ColumnDto, MoveTaskRequestDto, MoveTaskResultDto, TaskDto, TaskStepDto, TaskTagDto } from '../../models/kanban';
import { BoardErrorBoundary } from '../../components/BoardErrorBoundary';
import { ScrollContinuation } from '../shared/ScrollContinuation';
import { useRetryDeadline } from '../shared/useRetryDeadline';
import { optimisticBoardMove } from './optimisticBoardMove';
import { createBlankTask, isDateOnlyDue, priorityRank, taskDueSortTime } from '../shared/taskUtils';
import { BoardNavigation, boardDescription, boardDisplayName } from './components/BoardNavigation';
import { useDialogInputFocus } from '../shared/useDialogInputFocus';
import { KanbanBoard } from './components/KanbanBoard';
import { PagedColumnManager } from './components/PagedColumnManager';
import type { KanbanApi } from '../../services/kanbanApi';
import { useBoardTaskPages } from './useBoardTaskPages';
import { useRenderedBoardColumns } from './useRenderedBoardColumns';
import { CardStepReaderContext, type CardStepReader } from './useCardChecklist';
import './BoardPage.css';

type BoardPageProps = {
  api?: KanbanApi;
  workspaceId?: number;
  dataRevision?: number;
  boards: BoardDto[];
  columns: ColumnDto[];
  error: string;
  readRetryAt?: number;
  hasLoadedWorkspace: boolean;
  isBusy: boolean;
  onBoardDelete: (board: BoardDto) => void;
  onBoardSave: (board: BoardDto) => Promise<boolean>;
  onMoveTask: (task: TaskDto, request: MoveTaskRequestDto, paged?: boolean) => void | Promise<MoveTaskResultDto | void>;
  onOpenTask: (task: TaskDto) => void;
  onRefresh: () => void | Promise<boolean | void>;
  onSelectBoard: (boardId: number) => void;
  onStartTask: (task: TaskDto) => void;
  onStepToggle?: (task: TaskDto, step: TaskStepDto, isComplete: boolean) => void | Promise<TaskStepDto | void>;
  selectedBoardId: number;
  tagCatalog: TaskTagDto[];
  tasks: TaskDto[];
};

const blankBoard: BoardDto = { id: 0, name: '', notes: '' };
type BoardSortMode = 'Manual' | 'Priority' | 'Due date' | 'Title';

export function BoardPage({
  api,
  workspaceId,
  dataRevision = 0,
  boards,
  columns: legacyColumns,
  error,
  readRetryAt,
  hasLoadedWorkspace,
  isBusy,
  onBoardDelete,
  onBoardSave,
  onMoveTask,
  onOpenTask,
  onRefresh,
  onSelectBoard,
  onStartTask,
  onStepToggle,
  selectedBoardId,
  tagCatalog,
  tasks,
}: BoardPageProps) {
  const [searchText, setSearchText] = useState('');
  const [isBoardDrawerOpen, setIsBoardDrawerOpen] = useState(false);
  const [isBoardDialogOpen, setIsBoardDialogOpen] = useState(false);
  const boardNameInput = useDialogInputFocus();
  const boardFormId = useId();
  const [isColumnManagerOpen, setIsColumnManagerOpen] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [sortMode, setSortMode] = useState<BoardSortMode>('Manual');
  const [boardDraft, setBoardDraft] = useState<BoardDto>(blankBoard);
  const [boardNameEdited, setBoardNameEdited] = useState(false);
  const [boardNameTouched, setBoardNameTouched] = useState(false);
  const [boardSaveFailed, setBoardSaveFailed] = useState(false);
  const [isBoardSubmitting, setIsBoardSubmitting] = useState(false);
  const [boardReadError, setBoardReadError] = useState('');
  const boardReadRequest = useRef<AbortController | null>(null);
  const [columnDraft, setColumnDraft] = useState<ColumnDto | null>(null);
  const [isMovePending, setIsMovePending] = useState(false);
  const [moveRetryAt, setMoveRetryAt] = useState(0);
  const isMovePendingRef = useRef(false);
  const moveGeneration = useRef(0);
  const explicitRefreshSequence = useRef(0);
  const [feedbackReset, setFeedbackReset] = useState(0);
  const [explicitRefresh, setExplicitRefresh] = useState<{ sequence: number; generation: number; revision: number } | null>(null);
  const [visualMove, setVisualMove] = useState<{ api: typeof api; ownerToken: unknown; workspaceId: typeof workspaceId; boardId: number; viewKey: string; sourceColumn: string; task: TaskDto; request: MoveTaskRequestDto; saved: boolean } | null>(null);
  const boardRoot = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const protectedMoveColumns = useRef<string[]>([]);
  const readProtectedColumns = useCallback(() => protectedMoveColumns.current, []);
  const readVisibleColumns = useCallback(() => {
    const scroller = boardRoot.current?.querySelector<HTMLElement>('.kanban-board');
    if (!scroller) return [];
    const bounds = scroller.getBoundingClientRect();
    const elements = [...scroller.querySelectorAll<HTMLElement>('[data-kanban-column-id]')];
    const admitted = new Set<number>();
    elements.forEach((element, index) => {
      const column = element.getBoundingClientRect();
      if (column.right <= bounds.left || column.left >= bounds.right) return;
      for (const neighbor of elements.slice(Math.max(0, index - 1), index + 2))
        admitted.add(Number(neighbor.dataset.kanbanColumnId));
    });
    const focused = document.activeElement?.closest<HTMLElement>('[data-kanban-column-id]');
    if (focused && scroller.contains(focused)) admitted.add(Number(focused.dataset.kanbanColumnId));
    for (const placeholder of scroller.querySelectorAll<HTMLElement>('.drag-source-placeholder')) {
      const column = placeholder.closest<HTMLElement>('[data-kanban-column-id]');
      if (column) admitted.add(Number(column.dataset.kanbanColumnId));
    }
    return [...admitted];
  }, []);
  const readColumnAnchor = useCallback(() => {
    const scroller = boardRoot.current?.querySelector<HTMLElement>('.kanban-board');
    if (!scroller) return null;
    const bounds = scroller.getBoundingClientRect();
    const column = [...scroller.querySelectorAll<HTMLElement>('[data-kanban-column-id]')]
      .find(item => item.getBoundingClientRect().right > bounds.left);
    const focused = document.activeElement?.closest<HTMLElement>('[data-kanban-column-id]');
    const dragged = [...scroller.querySelectorAll<HTMLElement>('.drag-source-placeholder')]
      .map(item => item.closest<HTMLElement>('[data-kanban-column-id]'));
    const pinnedColumnIds = [...dragged, focused].filter((item): item is HTMLElement => Boolean(item && scroller.contains(item)))
      .map(item => Number(item.dataset.kanbanColumnId));
    return column ? { columnId: Number(column.dataset.kanbanColumnId), offset: column.getBoundingClientRect().left - bounds.left, pinnedColumnIds } : null;
  }, []);
  const serverSort = { Manual: 'manual', Priority: 'priority', 'Due date': 'due-date', Title: 'title' }[sortMode];
  const columnPages = useRenderedBoardColumns(api, workspaceId, selectedBoardId, searchText,
    showArchived ? 'archived' : 'active', serverSort, dataRevision, readColumnAnchor);
  const columns = columnPages.discovering ? [] : columnPages.enabled ? columnPages.columns : legacyColumns;
  const columnReadBusy = columnPages.discovering || Boolean(columnPages.state?.loading);
  const columnReadError = columnPages.error || columnPages.state?.error;
  useLayoutEffect(() => {
    if (!columnPages.state?.loaded) return;
    const scroller = boardRoot.current?.querySelector<HTMLElement>('.kanban-board');
    const anchorId = columnPages.state.scrollRestore?.columnId;
    const anchor = [...(scroller?.querySelectorAll<HTMLElement>('[data-kanban-column-id]') ?? [])]
      .find(item => Number(item.dataset.kanbanColumnId) === anchorId);
    if (scroller && anchor) scroller.scrollLeft += anchor.getBoundingClientRect().left - scroller.getBoundingClientRect().left
      - (columnPages.state.scrollRestore?.offset ?? 0);
  }, [columnPages.state?.scrollRestore?.sequence]);
  const readScrollAnchor = useCallback((column: string) => {
    const element = [...(boardRoot.current?.querySelectorAll<HTMLElement>('[data-kanban-column-name]') ?? [])]
      .find(item => item.dataset.kanbanColumnName === column);
    const scroller = element?.querySelector<HTMLElement>('.kanban-column-scroll');
    if (!scroller) return null;
    const bounds = scroller.getBoundingClientRect();
    const card = [...scroller.querySelectorAll<HTMLElement>('[data-kanban-task-id]')]
      .find(item => item.getBoundingClientRect().bottom > bounds.top);
    const focused = document.activeElement?.closest<HTMLElement>('[data-kanban-task-id]');
    const pinnedTaskIds = [...scroller.querySelectorAll<HTMLElement>('.drag-source-placeholder[data-kanban-task-id]'),
      ...(focused && scroller.contains(focused) ? [focused] : [])].map(item => Number(item.dataset.kanbanTaskId));
    return card ? { taskId: Number(card.dataset.kanbanTaskId), offset: card.getBoundingClientRect().top - bounds.top, pinnedTaskIds } : null;
  }, []);
  const selectedBoard = boards.find((board) => board.id === selectedBoardId);
  const firstColumn = columnPages.enabled ? columnPages.columns[0]?.defaultCategory || 'Open' : columns[0]?.columnName || 'Open';
  const boardIdentityDescription = selectedBoard ? boardDescription(selectedBoard) : '';
  const boardNameIsInvalid = !boardDraft.name.trim();
  const acceptedHeaderVersion = columnPages.state?.loaded && !columnPages.state.loading && !columnPages.state.error
    && !columnPages.state.refreshRequired && !columnPages.state.accessDenied
    ? columnPages.state.collectionVersion ?? undefined : undefined;
  const paged = useBoardTaskPages(api, workspaceId, selectedBoardId, columns, searchText,
    showArchived ? 'archived' : 'active', serverSort, dataRevision, readScrollAnchor, readVisibleColumns,
    acceptedHeaderVersion ? { version: acceptedHeaderVersion, observation: columnPages.state!.items } : undefined, readProtectedColumns);
  const latestViewportAdmission = useRef(paged.admitViewport);
  latestViewportAdmission.current = paged.admitViewport;
  const columnIdsKey = columns.map(column => column.id).join(',');
  useLayoutEffect(() => {
    const scroller = boardRoot.current?.querySelector<HTMLElement>('.kanban-board');
    if (!scroller) return;
    let frame = 0;
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        void latestViewportAdmission.current();
      });
    };
    scroller.addEventListener('scroll', schedule, { passive: true });
    scroller.addEventListener('focusin', schedule);
    const resize = new ResizeObserver(schedule);
    resize.observe(scroller);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      scroller.removeEventListener('scroll', schedule);
      scroller.removeEventListener('focusin', schedule);
    };
  }, [columnIdsKey, paged.ownerToken]);
  const handleRefreshBoard = async () => {
    const sequence = ++explicitRefreshSequence.current, generation = moveGeneration.current, revision = dataRevision;
    setExplicitRefresh(null);
    try {
      const successful = await onRefresh();
      if (successful === true && sequence === explicitRefreshSequence.current && generation === moveGeneration.current)
        setExplicitRefresh({ sequence, generation, revision });
    } catch (exception) {
      if (sequence === explicitRefreshSequence.current && generation === moveGeneration.current)
        setBoardReadError(exception instanceof Error ? exception.message : 'Could not refresh this board.');
    }
  };
  useEffect(() => {
    if (!explicitRefresh || explicitRefresh.generation !== moveGeneration.current || error || boardReadError
      || paged.discovering || columnPages.discovering) return;
    // Completion belongs to the actual existing reads, not merely a click or changed metadata revision.
    if ((paged.enabled && (paged.completedRevision === null || paged.completedRevision <= explicitRefresh.revision))
      || (columnPages.enabled && (columnPages.completedRevision === null || columnPages.completedRevision <= explicitRefresh.revision))) return;
    setFeedbackReset(value => value + 1); setExplicitRefresh(null);
  }, [explicitRefresh, error, boardReadError, paged.discovering, paged.enabled, paged.completedRevision,
    columnPages.discovering, columnPages.enabled, columnPages.completedRevision]);
  useLayoutEffect(() => {
    moveGeneration.current++;
    isMovePendingRef.current = false; setIsMovePending(false); setMoveRetryAt(0);
  }, [paged.ownerToken, api, workspaceId, selectedBoardId, searchText, sortMode, showArchived]);
  const admittedColumns = new Set(readVisibleColumns());
  const pagedBusy = paged.discovering || (paged.enabled && columns.some(column => admittedColumns.has(column.id)
    && (!paged.pages[column.columnName]?.loaded || paged.pages[column.columnName]?.loading)));
  const readCardSteps = useMemo<CardStepReader | null>(() => api && workspaceId
    ? (taskId, seek, signal) => api.getStepPage(taskId, workspaceId, seek.cursor, signal,
      seek.anchorId, true, seek.beforeId, true) : null, [api, workspaceId]);

  const legacyVisibleTasks = useMemo(
    () =>
      tasks
        .filter((task) => (showArchived ? task.isArchived : !task.isArchived))
        .filter((task) => matchesTask(task, searchText))
        .sort((left, right) => compareBoardTasks(left, right, sortMode)),
    [searchText, showArchived, sortMode, tasks],
  );
  const viewKey = JSON.stringify([searchText, sortMode, showArchived]);
  const currentMove = visualMove && visualMove.api === api && visualMove.workspaceId === workspaceId && visualMove.boardId === selectedBoardId
    && visualMove.ownerToken === paged.ownerToken && visualMove.viewKey === viewKey && !paged.pages[visualMove.sourceColumn]?.accessDenied && !paged.pages[visualMove.request.category]?.accessDenied ? visualMove : null;
  protectedMoveColumns.current = currentMove ? [currentMove.sourceColumn, currentMove.request.category] : [];
  const presentationPages = currentMove ? Object.fromEntries(Object.entries(paged.pages).map(([name, page]) => {
    const crossColumn = currentMove.sourceColumn !== currentMove.request.category;
    const retained = page.items.some(item => item.id === currentMove.task.id);
    const adjustment = !crossColumn ? 0 : name === currentMove.sourceColumn && retained ? -1
      : name === currentMove.request.category && !retained ? 1 : 0;
    return [name, { ...page, loaded: true, totalCount: page.totalCount === null ? null : Math.max(0, page.totalCount + adjustment) }];
  })) : paged.pages;
  const visibleTasks = paged.discovering ? [] : paged.enabled
    ? currentMove ? optimisticBoardMove(paged.cards, currentMove.task, currentMove.request) : paged.cards
    : legacyVisibleTasks;
  useEffect(() => {
    if (visualMove && visualMove.ownerToken !== paged.ownerToken) { setVisualMove(null); return; }
    if (visualMove && (paged.pages[visualMove.sourceColumn]?.accessDenied || paged.pages[visualMove.request.category]?.accessDenied)) {
      setVisualMove(null); return;
    }
    if (!currentMove?.saved) return;
    const source = paged.pages[currentMove.sourceColumn];
    const target = paged.pages[currentMove.request.category];
    if (source?.loaded && target?.loaded && !source.loading && !target.loading
      && source.collectionVersion !== currentMove.request.collectionVersion
      && target.collectionVersion !== currentMove.request.collectionVersion
      && source.collectionVersion === target.collectionVersion
      && !source.error && !target.error) setVisualMove(null);
  }, [currentMove, visualMove, paged.pages, paged.ownerToken]);

  const moveCoolingDown = useRetryDeadline(moveRetryAt);
  const pageRetryAt = Math.max(0, ...Object.values(paged.pages).map(page => page.retryAt ?? 0));
  const recoveryRetryAt = Math.max(moveRetryAt, pageRetryAt, paged.retryAt ?? 0, columnPages.retryAt ?? 0, readRetryAt ?? 0);
  const recoveryCoolingDown = useRetryDeadline(recoveryRetryAt);
  const hasCooldownRecovery = Boolean(pageRetryAt || paged.retryAt || columnPages.retryAt || (readRetryAt && error) || moveCoolingDown);
  const displayPages = hasCooldownRecovery ? Object.fromEntries(Object.entries(presentationPages).map(([name, page]) => [name,
    { ...page, ...(page.retryAt ? { error: null, refreshRequired: false } : {}), nextCursor: null, retryAt: undefined },
  ])) : presentationPages;
  const headerCountVersion = !currentMove && acceptedHeaderVersion
    && !Object.values(paged.pages).some(page => page.collectionVersion && page.collectionVersion !== acceptedHeaderVersion)
    ? acceptedHeaderVersion : undefined;
  const hasTaskReadFailure = Object.values(paged.pages).some(page => Boolean(page.error || page.refreshRequired));
  const dragDisabled = Boolean(searchText.trim()) || sortMode !== 'Manual' || showArchived || isMovePending || Boolean(currentMove?.saved) || recoveryCoolingDown || pagedBusy || hasTaskReadFailure || columnReadBusy || Boolean(columnReadError);
  const dragDisabledReason = dragDisabled && !isMovePending ? currentMove?.saved ? 'Recover the updated columns before moving another card.'
    : moveCoolingDown ? 'Moving is paused until the request cooldown ends.' : dragDisabledCopy(searchText, sortMode, showArchived) : undefined;

  const handleMoveTask = useCallback(async (task: TaskDto, request: MoveTaskRequestDto) => {
    if (isMovePendingRef.current || currentMove?.saved || moveRetryAt > Date.now()) {
      return;
    }

    isMovePendingRef.current = true;
    setIsMovePending(true);
    const generation = moveGeneration.current;
    const ownsMove = () => generation === moveGeneration.current && (!paged.enabled || paged.isCurrent());
    const sourceColumn = Object.entries(paged.pages).find(([, page]) => page.items.some(item => item.id === task.id))?.[0] ?? task.category;
    let saved = false;
    let acknowledged = false;
    let writeAttempted = false;
    if (paged.enabled && ownsMove()) {
      protectedMoveColumns.current = [sourceColumn, request.category];
      paged.pin(task.id, protectedMoveColumns.current);
    }
    try {
      let mutation = request;
      if (paged.enabled) {
        const destination = columns.find(column => column.columnName === request.category);
        const version = paged.pages[request.category]?.collectionVersion;
        if (!destination || !version) throw Object.assign(new Error('Refresh the destination column before moving this card.'), { code: 'board_move_boundary' });
        mutation = { ...request, effectiveColumnId: destination.id, collectionVersion: version };
      }
      if (paged.enabled) setVisualMove({ api, ownerToken: paged.ownerToken, workspaceId, boardId: selectedBoardId, viewKey,
        sourceColumn,
        task, request: mutation, saved: false });
      if (paged.enabled) {
        const target = await paged.prepareMove(request.category, request);
        if (!ownsMove()) return;
        if (!target?.loaded || target.loading || target.error || target.refreshRequired || !target.collectionVersion)
          throw Object.assign(new Error(target?.error || 'Refresh the destination column before moving this card.'),
            target?.retryAt ? { status: 429, retryAfterMs: Math.max(0, target.retryAt - Date.now()) } : {});
        const neighbors = target.items.filter(item => item.id !== task.id);
        const before = neighbors.findIndex(item => item.id === request.beforeTaskId);
        const after = neighbors.findIndex(item => item.id === request.afterTaskId);
        const hasEarlier = target.isAnchoredWindow && !(target.nextCursor === null && target.totalCount === target.items.length);
        if ((request.beforeTaskId != null && before < 0) || (request.afterTaskId != null && after < 0)
          || (request.beforeTaskId == null && target.nextCursor !== null)
          || (request.afterTaskId == null && hasEarlier)
          || (before >= 0 && after >= 0 && before !== after + 1))
          throw Object.assign(new Error('The destination changed. Refresh it and choose the position again.'), { code: 'board_move_boundary' });
        mutation = { ...mutation, collectionVersion: target.collectionVersion };
        setVisualMove(previous => previous && previous.ownerToken === paged.ownerToken ? { ...previous, request: mutation } : previous);
      }
      writeAttempted = true;
      const result = await onMoveTask(task, mutation, paged.enabled);
      if (!ownsMove()) return;
      saved = true;
      setMoveRetryAt(0);
      acknowledged = paged.enabled && Boolean(result) && paged.acknowledgeMove(task.id, mutation, result!);
      setVisualMove(previous => previous && previous.ownerToken === paged.ownerToken ? acknowledged ? null : { ...previous, saved: true } : previous);
    } catch (exception) {
      if (!ownsMove()) return;
      saved = false;
      setVisualMove(previous => previous?.ownerToken === paged.ownerToken ? null : previous);
      const failure = exception as { status?: number; retryAfterMs?: number };
      if (failure.status === 429) {
        setMoveRetryAt(Date.now() + (Number.isFinite(failure.retryAfterMs) ? Math.max(1000, failure.retryAfterMs!) : 60000));
        return;
      }
      // A lost response is an uncertain outcome, not permission to replay the write.
      if (paged.enabled && writeAttempted && (failure.status === 409 || failure.status === undefined || failure.status >= 500))
        await paged.reconcileMove(sourceColumn, request.category);
      if (!ownsMove()) return;
      throw exception;
    } finally {
      try {
        // Untouched windows retain their geometry but need an authorized fresh read before another write.
        if (paged.enabled && saved && !acknowledged) await paged.reconcileMove(sourceColumn, request.category);
      } finally {
        // Keep a saved, unacknowledged overlay protected until its recovery render retires it.
        if (ownsMove() && (!saved || acknowledged)) protectedMoveColumns.current = [];
        if (paged.enabled) paged.unpin(task.id);
        if (ownsMove()) { isMovePendingRef.current = false; setIsMovePending(false); }
      }
    }
  }, [onMoveTask, paged, columns, api, workspaceId, selectedBoardId, viewKey, currentMove, moveRetryAt]);

  useEffect(() => () => boardReadRequest.current?.abort(), [api, workspaceId]);

  const startBoard = async (board?: BoardDto) => {
    boardReadRequest.current?.abort();
    const request = new AbortController();
    boardReadRequest.current = request;
    setBoardReadError('');
    let detail = board;
    try {
      if (board && 'readKind' in board && board.readKind === 'summary') {
        if (!api || !workspaceId) throw new Error('Board details are unavailable.');
        detail = await api.getBoardMetadata(board.id, workspaceId, request.signal);
        if (detail.id !== board.id) throw new Error('Board details did not match the selected board.');
      }
    } catch (exception) {
      if (!request.signal.aborted) setBoardReadError(exception instanceof Error ? exception.message : 'Could not open this board.');
      return;
    }
    if (request.signal.aborted) return;
    setBoardDraft(detail ? { ...detail } : blankBoard);
    setBoardNameEdited(false);
    setBoardNameTouched(false);
    setBoardSaveFailed(false);
    setIsBoardDialogOpen(true);
  };

  const closeBoardDialog = () => {
    if (!isBoardSubmitting) {
      setBoardNameEdited(false);
      setBoardNameTouched(false);
      setIsBoardDialogOpen(false);
    }
  };

  const saveBoard = async () => {
    setBoardNameTouched(true);
    setBoardSaveFailed(false);
    if (boardNameIsInvalid || boardDraft.name.length > 160 || (boardDraft.notes ?? '').length > 2048) {
      return;
    }

    setIsBoardSubmitting(true);
    try {
      const saved = await onBoardSave({
        ...boardDraft,
        name: boardDraft.name.trim(),
        notes: (boardDraft.notes ?? '').trim(),
      });
      if (saved) {
        setIsBoardDialogOpen(false);
      } else {
        setBoardSaveFailed(true);
      }
    } finally {
      setIsBoardSubmitting(false);
    }
  };

  const startColumn = (column?: ColumnDto) => {
    setColumnDraft(
      column
        ? { ...column }
        : {
            boardId: selectedBoardId,
            columnName: '',
            id: 0,
            isCompleted: false,
            maxTaskLimit: 10,
            position: columnPages.enabled ? 0 : columns.length,
          },
    );
    setIsColumnManagerOpen(true);
  };

  const openColumnManager = () => {
    setColumnDraft(null);
    setIsColumnManagerOpen(true);
  };

  const hasBoards = boards.length > 0;
  const hasColumns = columns.length > 0;
  const canRenderBoard = Boolean(hasLoadedWorkspace && selectedBoard && hasColumns && !paged.error);
  const conflictingRows = paged.conflictingIds.some(id => id !== currentMove?.task.id);

  return (
    <Box className="web-board" ref={boardRoot}>
      <BoardNavigation
        api={api}
        workspaceId={workspaceId}
        boards={boards}
        drawerOpen={isBoardDrawerOpen}
        hasLoadedWorkspace={hasLoadedWorkspace}
        isBusy={isBusy}
        onClose={() => setIsBoardDrawerOpen(false)}
        onCreate={() => startBoard()}
        onEdit={startBoard}
        onSelect={onSelectBoard}
        selectedBoardId={selectedBoardId}
      />
      <Toolbar className="web-topbar board-topbar" disableGutters>
        <Box className="board-title-group">
          <Box className="board-identity-row">
            <Button
              aria-controls="board-navigation"
              aria-expanded={isBoardDrawerOpen ? 'true' : 'false'}
              aria-haspopup="dialog"
              aria-label="Switch board"
              className="board-switcher-trigger"
              onClick={() => setIsBoardDrawerOpen(true)}
            >
              <FolderKanban aria-hidden="true" className="board-switcher-trigger-icon" size={20} />
              <span className="board-switcher-trigger-copy">
                <span className="board-switcher-trigger-heading">
                  <span className="board-switcher-trigger-label">{selectedBoard ? boardDisplayName(selectedBoard) : 'Boards'}</span>
                  <ChevronDown aria-hidden="true" className="board-switcher-trigger-chevron" size={17} />
                </span>
                {boardIdentityDescription && (
                  <span className="board-identity-description">{boardIdentityDescription}</span>
                )}
              </span>
            </Button>
          </Box>
        </Box>
        <Box className="board-selector-row">
          <FormControl className="board-sort-picker" size="small">
            <InputLabel>Sort</InputLabel>
            <Select inputProps={{ 'aria-label': 'Sort' }} label="Sort" value={sortMode} onChange={(event) => setSortMode(event.target.value as BoardSortMode)}>
              <MenuItem value="Manual">Manual</MenuItem>
              <MenuItem value="Priority">Priority</MenuItem>
              <MenuItem value="Due date">Due date</MenuItem>
              <MenuItem value="Title">Title</MenuItem>
            </Select>
          </FormControl>
        </Box>
        <TextField
          className="topbar-search"
          inputRef={searchInput}
          onChange={(event) => setSearchText(event.target.value)}
          placeholder="Search cards"
          size="small"
          slotProps={{
            htmlInput: { 'aria-label': 'Search cards' },
            input: {
              startAdornment: <InputAdornment position="start"><Search aria-hidden="true" size={16} /></InputAdornment>,
              endAdornment: searchText ? (
                <InputAdornment position="end">
                  <IconButton aria-label="Clear card search" onClick={() => {
                    setSearchText('');
                    searchInput.current?.focus();
                  }} size="small"><X size={16} /></IconButton>
                </InputAdornment>
              ) : undefined,
            },
          }}
          value={searchText}
        />
        <Box className="board-action-row">
          <Tooltip title={selectedBoard ? 'Manage columns' : ''}>
            <Button aria-label="Columns" className="board-tool" disabled={!selectedBoard} onClick={openColumnManager} variant="outlined">
              <Columns3 size={17} /><span className="board-tool-label">Columns</span>
            </Button>
          </Tooltip>
          <Tooltip title={selectedBoard ? (showArchived ? 'Show active tasks' : 'Show archived tasks') : ''}>
            <Button aria-label="Archived" aria-pressed={showArchived} className="board-tool" disabled={!selectedBoard} onClick={() => setShowArchived((value) => !value)} variant={showArchived ? 'contained' : 'outlined'}>
              <Archive size={17} /><span className="board-tool-label">Archived</span>
            </Button>
          </Tooltip>
          <Button className="board-create-task" disabled={!selectedBoard || !hasColumns || columnReadBusy || Boolean(columnReadError)} onClick={() => onStartTask(createBlankTask(selectedBoardId, firstColumn))} startIcon={<Plus size={16} />} variant="contained">
            New task
          </Button>
          <Tooltip title="Refresh">
            <span>
              <IconButton aria-label="Refresh board" disabled={isBusy} onClick={() => void handleRefreshBoard()}>
                <RefreshCcw size={18} />
              </IconButton>
            </span>
          </Tooltip>
        </Box>
      {(searchText.trim() || sortMode !== 'Manual' || showArchived) && (
        <Box className="board-view-helper">
          <Typography className="kanban-drag-disabled-note" variant="caption">{dragDisabledCopy(searchText, sortMode, showArchived)}</Typography>
          {searchText.trim() && !pagedBusy && !columnReadBusy && !paged.error && !columnReadError
            && (columnPages.enabled ? columnPages.state?.boardColumnCounts?.matchedTaskCount === 0 : visibleTasks.length === 0)
            && <Typography role="status" variant="body2">No cards match this search.</Typography>}
        </Box>
      )}
      {columnPages.enabled && !hasCooldownRecovery && (columnReadError || columnPages.state?.refreshRequired) && <Stack className="board-view-summary" direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <ScrollContinuation
          state={columnPages.state ?? { error: columnReadError, retryAt: columnPages.retryAt }} label="columns" more={columnPages.more} />
      </Stack>}
      </Toolbar>

      <Box className="board-feedback">
      {error && !readRetryAt && <Alert className="board-error-alert" severity="error" action={<Button onClick={() => void handleRefreshBoard()}>Retry board</Button>}>{error}</Alert>}
      {boardReadError && boardReadError !== error && <Alert severity="error" sx={{ m: 2 }}>{boardReadError}</Alert>}
      {columnReadError && columnReadError !== error && columnReadError !== boardReadError && !columnPages.retryAt && <Alert severity="error">{columnReadError}</Alert>}
      {paged.error && paged.error !== error && paged.error !== boardReadError && !paged.retryAt && paged.error !== columnReadError && <Alert severity="error">{paged.error}</Alert>}
      {paged.error && paged.error !== error && !hasCooldownRecovery && <ScrollContinuation state={{ error: paged.error }} label="board cards" more={paged.retry} />}
      {hasCooldownRecovery && <Alert className="board-cooldown-recovery" severity="warning" role="status" action={<Button disabled={recoveryCoolingDown || isMovePending || paged.discovering || Object.values(paged.pages).some(page => page.loading)}
        onClick={() => {
          if (!hasLoadedWorkspace) void handleRefreshBoard();
          else if (paged.error) paged.retry();
          else if (columnReadError) void columnPages.more();
          else void paged.refresh();
        }}>
        {recoveryCoolingDown ? 'Waiting before retry' : 'Retry board'}
      </Button>}>{error || paged.error || columnReadError || 'Too many requests.'} {recoveryCoolingDown ? `Requests are paused briefly.${visibleTasks.length ? ' Your loaded cards are kept in place.' : ''}` : 'Retry to refresh the board.'}</Alert>}
      {conflictingRows && <Alert severity="warning" action={<Button onClick={() => void paged.refresh()}>Refresh cards</Button>}>
        Some retained columns disagree about card placement. Refresh before moving cards.
      </Alert>}
      </Box>

      <Box className={`board-canvas${canRenderBoard ? '' : ' board-canvas-status'}`} data-testid="board-canvas">
        {canRenderBoard ? (
          <BoardErrorBoundary resetKey={`kanban:${selectedBoardId}:${columns.map((column) => column.id).join(',')}`}>
            <CardStepReaderContext.Provider value={readCardSteps}>
            <KanbanBoard
              feedbackReset={feedbackReset}
              precedingContinuation={columnPages.enabled && columnPages.state?.hasPrevious
                ? <ScrollContinuation horizontal reverse silentLoading state={{ ...columnPages.state, hasMore: true }} label="previous columns" more={columnPages.previous} /> : undefined}
              continuation={columnPages.enabled ? <ScrollContinuation horizontal silentLoading state={columnPages.state} label="columns" more={columnPages.more} /> : undefined}
              cards={visibleTasks}
              columnPages={paged.enabled || paged.discovering ? displayPages : undefined}
              headerCountVersion={headerCountVersion}
              onLoadMore={paged.more}
              onLoadPrevious={paged.previous}
              preserveInputOrder={paged.enabled || sortMode !== 'Manual'}
              columns={columns}
              dragDisabled={dragDisabled || conflictingRows}
              dragDisabledReason={dragDisabledReason}
              isMovePending={isMovePending}
              onAddTask={(column) => onStartTask(createBlankTask(selectedBoardId, column.columnName))}
              onEditColumn={startColumn}
              onMoveTask={handleMoveTask}
              onOpenTask={onOpenTask}
              onStepToggle={onStepToggle ? async (task, step, isComplete, counts) => {
                const receipt = paged.beginStep(step, counts);
                let saved: TaskStepDto | void;
                try {
                  saved = await onStepToggle(task, step, isComplete);
                  if (saved) receipt?.complete(saved);
                } finally {
                  receipt?.release();
                }
                const sourceColumn = columns.find(column => column.columnName === task.category)?.columnName ?? columns[0]?.columnName;
                if (paged.enabled) await paged.refresh([sourceColumn ?? task.category]);
                return saved;
              } : undefined}
              tagCatalog={tagCatalog}
            />
            </CardStepReaderContext.Provider>
          </BoardErrorBoundary>
        ) : columnReadError || paged.error || (!hasLoadedWorkspace && error && !isBusy) ? null : (
          <BoardStatusState
            hasBoards={hasBoards}
            hasColumns={hasColumns}
            hasLoadedWorkspace={hasLoadedWorkspace && !columnReadBusy}
            hasSelectedBoard={Boolean(selectedBoard)}
            onAddBoard={() => startBoard()}
            onAddColumn={() => startColumn()}
          />
        )}
      </Box>

      <Dialog className="management-dialog" fullWidth maxWidth="sm" open={isBoardDialogOpen} onClose={closeBoardDialog}
        slotProps={{ transition: { onEntered: boardNameInput.onEntered } }}>
        <DialogTitle>{boardDraft.id ? 'Edit board' : 'New board'}</DialogTitle>
        <DialogContent>
          <Stack component="form" id={boardFormId} spacing={2} sx={{ pt: 1 }} onSubmit={(event) => {
            event.preventDefault();
            if (!isBusy && !isBoardSubmitting && !boardNameIsInvalid) void saveBoard();
          }}>
            <TextField
              inputRef={boardNameInput.inputRef}
              error={boardNameEdited && boardNameTouched && boardNameIsInvalid}
              helperText={boardNameEdited && boardNameTouched && boardNameIsInvalid ? 'Board name is required.' : undefined}
              label="Name"
              onBlur={() => setBoardNameTouched(true)}
              onChange={(event) => {
                setBoardNameEdited(true);
                setBoardDraft({ ...boardDraft, name: event.target.value });
              }}
              required
              slotProps={{ htmlInput: { maxLength: 160 } }}
              value={boardDraft.name}
            />
            <TextField
              label="Description"
              minRows={3}
              multiline
              onChange={(event) => setBoardDraft({ ...boardDraft, notes: event.target.value })}
              slotProps={{ htmlInput: { maxLength: 2048 } }}
              value={boardDraft.notes ?? ''}
            />
            {boardSaveFailed && (
              <Alert severity="error">{error || 'Board could not be saved. Try again.'}</Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          {boardDraft.id !== 0 && (
            <Button color="error" disabled={isBoardSubmitting || isBusy} onClick={() => onBoardDelete(boardDraft)} sx={{ marginInlineEnd: 'auto' }}>
              Delete
            </Button>
          )}
          <Button disabled={isBoardSubmitting} onClick={closeBoardDialog}>Cancel</Button>
          <Button
            disabled={boardNameIsInvalid || isBoardSubmitting || isBusy}
            form={boardFormId}
            type="submit"
            variant="contained"
          >
            {boardDraft.id ? 'Save' : 'Create'}
          </Button>
        </DialogActions>
      </Dialog>

      {isColumnManagerOpen && api && workspaceId && <PagedColumnManager
        api={api} workspaceId={workspaceId} boardId={selectedBoardId} initialColumn={columnDraft}
        onClose={() => setIsColumnManagerOpen(false)} onChanged={async () => { await onRefresh(); }}
      />}
    </Box>
  );
}

function BoardStatusState({
  hasBoards,
  hasColumns,
  hasLoadedWorkspace,
  hasSelectedBoard,
  onAddBoard,
  onAddColumn,
}: {
  hasBoards: boolean;
  hasColumns: boolean;
  hasLoadedWorkspace: boolean;
  hasSelectedBoard: boolean;
  onAddBoard: () => void;
  onAddColumn: () => void;
}) {
  if (!hasLoadedWorkspace) {
    // Board-shaped placeholder: columns with card outlines, so loading reads as the board filling in.
    return (
      <Box aria-busy="true" aria-label="Loading board" className="board-loading" role="status">
        <Box className="board-loading-label">
          <Typography color="text.secondary" component="span" variant="body2">Loading board…</Typography>
        </Box>
        <Box aria-hidden="true" className="board-loading-columns">
          {[3, 2, 4, 1].map((cardCount, columnIndex) => (
            <Box className="board-loading-column" key={columnIndex}>
              <Skeleton animation="wave" className="board-loading-column-title" variant="text" width={`${45 + (columnIndex % 2) * 15}%`} />
              {Array.from({ length: cardCount }, (_, cardIndex) => (
                <Skeleton animation="wave" className="board-loading-card" height={cardIndex % 2 ? 64 : 84} key={cardIndex} variant="rounded" />
              ))}
            </Box>
          ))}
        </Box>
      </Box>
    );
  }

  if (!hasBoards) {
    return (
      <Box className="board-empty-state">
        <Typography variant="h2">Create your first board</Typography>
        <Typography color="text.secondary">Boards keep your columns and tasks organized in one workspace.</Typography>
        <Button onClick={onAddBoard} startIcon={<Plus size={16} />} variant="contained">
          Create board
        </Button>
      </Box>
    );
  }

  if (!hasSelectedBoard) {
    return (
      <Box className="board-empty-state">
        <Typography variant="h2">Pick a board</Typography>
        <Typography color="text.secondary">Choose a board from the board list.</Typography>
      </Box>
    );
  }

  if (hasColumns) {
    return (
      <Box className="board-empty-state">
        <Typography variant="h2">Preparing board</Typography>
        <Typography color="text.secondary">Sizing the board canvas for your workspace.</Typography>
      </Box>
    );
  }

  return (
    <Box className="board-empty-state">
      <Typography variant="h2">No columns yet</Typography>
      <Typography color="text.secondary">Create a column to start organizing tasks.</Typography>
      <Button onClick={onAddColumn} startIcon={<Columns3 size={16} />} variant="contained">
        Add column
      </Button>
    </Box>
  );
}

function matchesTask(task: TaskDto, searchText: string) {
  const search = searchText.trim().toLowerCase();
  if (!search) {
    return true;
  }

  return [task.title, task.description, task.tags, task.category].filter(Boolean).some((value) => value!.toLowerCase().includes(search));
}

function compareBoardTasks(left: TaskDto, right: TaskDto, sortMode: BoardSortMode) {
  switch (sortMode) {
    case 'Priority':
      return priorityRank(left.colorKey || left.priority) - priorityRank(right.colorKey || right.priority) || compareManualCards(left, right);
    case 'Due date':
      return compareDue(left, right) || compareManualCards(left, right);
    case 'Title':
      return left.title.localeCompare(right.title) || compareManualCards(left, right);
    case 'Manual':
    default:
      return compareManualCards(left, right);
  }
}

function compareManualCards(left: TaskDto, right: TaskDto) {
  return (left.positionKey ?? 0) - (right.positionKey ?? 0) || left.id - right.id;
}

function compareDue(left: TaskDto, right: TaskDto) {
  const leftTime = taskDueSortTime(left.dueAt, isDateOnlyDue(left));
  const rightTime = taskDueSortTime(right.dueAt, isDateOnlyDue(right));
  return leftTime - rightTime;
}

function dragDisabledCopy(searchText: string, sortMode: BoardSortMode, showArchived: boolean) {
  if (showArchived) {
    return 'Reordering is paused while archived cards are shown.';
  }

  if (searchText.trim()) {
    return 'Reordering is paused while search is filtering cards.';
  }

  if (sortMode !== 'Manual') {
    return 'Reordering is available in Manual sort.';
  }

  return undefined;
}
