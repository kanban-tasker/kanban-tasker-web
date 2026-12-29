import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Alert,
  Drawer,
  IconButton,
  InputAdornment,
  List,
  ListItemButton,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { Check, FolderKanban, MoreHorizontal, Plus, Search, X } from 'lucide-react';
import type { BoardDto } from '../../../models/kanban';
import type { KanbanApi } from '../../../services/kanbanApi';
import { useCatalogWindow, type CatalogRead } from '../../shared/useCatalogWindow';
import { CatalogWindowActions } from '../../shared/CatalogWindowActions';
import { ScrollContinuation } from '../../shared/ScrollContinuation';

type BoardNavigationProps = {
  api?: KanbanApi;
  workspaceId?: number;
  boards: BoardDto[];
  drawerOpen: boolean;
  hasLoadedWorkspace: boolean;
  isBusy: boolean;
  onClose: () => void;
  onCreate: () => void;
  onEdit: (board: BoardDto) => void;
  onSelect: (boardId: number) => void;
  selectedBoardId: number;
};

export function BoardNavigation({
  api,
  workspaceId,
  boards,
  drawerOpen,
  hasLoadedWorkspace,
  isBusy,
  onClose,
  onCreate,
  onEdit,
  onSelect,
  selectedBoardId,
}: BoardNavigationProps) {
  const [search, setSearch] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const loader = useMemo(() => api && workspaceId && drawerOpen
    ? (seek: CatalogRead, signal: AbortSignal) => api.getBoardsPage(workspaceId, { query: search, archive: 'active' }, seek.cursor, signal,
      { anchorBoardId: seek.anchorId, beforeBoardId: seek.beforeId })
    : null, [api, workspaceId, drawerOpen, search]);
  const paging = useCatalogWindow(loader, search ? 250 : 0);
  const pagedMode = Boolean(api && workspaceId);
  const showSearch = pagedMode || boards.length > 5;
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const legacyFilteredBoards = useMemo(
    () => boards.filter((board) => {
      if (!normalizedSearch) {
        return true;
      }

      return boardDisplayName(board).toLocaleLowerCase().includes(normalizedSearch)
        || boardDescription(board).toLocaleLowerCase().includes(normalizedSearch);
    }),
    [boards, normalizedSearch],
  );

  const filteredBoards = pagedMode ? paging.state?.items ?? [] : legacyFilteredBoards;
  const loading = pagedMode ? !paging.state?.loaded && !paging.state?.error : !hasLoadedWorkspace;
  const totalCount = pagedMode ? paging.state?.totalCount : boards.length;

  useEffect(() => {
    if (!showSearch) {
      setSearch('');
    }
  }, [showSearch]);

  const closeDrawer = () => {
    setSearch('');
    onClose();
  };

  const selectBoard = (boardId: number) => {
    onSelect(boardId);
    closeDrawer();
  };

  const startCreate = () => {
    closeDrawer();
    onCreate();
  };

  const startEdit = (board: BoardDto) => {
    closeDrawer();
    onEdit(board);
  };

  return (
    <Drawer
      anchor="left"
      open={drawerOpen}
      onClose={closeDrawer}
      slotProps={{ paper: { className: 'board-navigation-drawer-paper', id: 'board-navigation' } }}
    >
      <Box aria-label="Boards" className="board-navigation-panel" component="nav" data-testid="board-navigation-panel">
        <Box className="board-navigation-header">
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="h2">Boards</Typography>
            <Typography color="text.secondary" variant="body2">
              {totalCount ?? '…'} {totalCount === 1 ? 'board' : 'boards'} {pagedMode && normalizedSearch ? 'matching your search' : 'in this workspace'}
            </Typography>
          </Box>
          <Box className="board-navigation-header-actions">
            <Tooltip title="New board">
              <span>
                <IconButton aria-label="New board" disabled={isBusy} onClick={startCreate} size="small">
                  <Plus size={18} />
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title="Close boards">
              <IconButton aria-label="Close boards" onClick={closeDrawer} size="small">
                <X size={18} />
              </IconButton>
            </Tooltip>
          </Box>
        </Box>

        {showSearch && (
          <TextField
            autoFocus={drawerOpen}
            className="board-navigation-search"
            inputRef={searchInput}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search boards"
            size="small"
            slotProps={{
              htmlInput: { 'aria-label': 'Search boards' },
              input: {
                startAdornment: <InputAdornment position="start"><Search aria-hidden="true" size={16} /></InputAdornment>,
                endAdornment: search && (
                  <InputAdornment position="end">
                    <IconButton aria-label="Clear board search" size="small" onClick={() => {
                      setSearch('');
                      searchInput.current?.focus();
                    }}><X aria-hidden="true" size={16} /></IconButton>
                  </InputAdornment>
                ),
              },
            }}
            value={search}
          />
        )}

        <CatalogWindowActions {...paging} label="boards" />
        <List aria-label="Workspace boards" className="board-navigation-list" disablePadding ref={paging.setViewport} sx={{ maxHeight: '60vh', overflowY: 'auto', overflowAnchor: 'none', flexShrink: 0 }}>
          {loading ? (
            <Box component="li" role="status" className="board-navigation-empty">Loading boards...</Box>
          ) : filteredBoards.length === 0 ? (
            !paging.state?.error && <Box component="li" role="status" className="board-navigation-empty">
              {normalizedSearch ? 'No matching boards' : 'No boards yet'}
            </Box>
          ) : filteredBoards.map((board, index) => {
            const isSelected = board.id === selectedBoardId;
            const description = boardDescription(board);
            const displayName = boardDisplayName(board);
            return (
              <Box
                className={`board-navigation-row${isSelected ? ' is-selected' : ''}`}
                component="li"
                key={board.id}
              >
                <ListItemButton
                  data-catalog-id={board.id}
                  aria-current={isSelected ? 'page' : undefined}
                  autoFocus={!showSearch && drawerOpen && (isSelected || (selectedBoardId === 0 && index === 0))}
                  className="board-navigation-row-main"
                  data-board-id={board.id}
                  onClick={() => selectBoard(board.id)}
                  selected={isSelected}
                >
                  <span className="board-navigation-current-rail" aria-hidden="true" />
                  <Box className="board-navigation-row-icon" aria-hidden="true">
                    <FolderKanban size={17} />
                  </Box>
                  <Box className="board-navigation-row-copy">
                    <Typography noWrap sx={{ fontWeight: 700 }}>
                      {displayName}
                    </Typography>
                    {description && (
                      <Typography color="text.secondary" noWrap variant="body2">
                        {description}
                      </Typography>
                    )}
                  </Box>
                  {isSelected && <Check aria-hidden="true" className="board-navigation-check" size={16} />}
                </ListItemButton>
                <Tooltip title={`Edit ${displayName}`}>
                  <IconButton
                    aria-label={`Edit ${displayName}`}
                    edge="end"
                    onClick={(event) => {
                      event.stopPropagation();
                      startEdit(board);
                    }}
                    size="small"
                  >
                    <MoreHorizontal size={17} />
                  </IconButton>
                </Tooltip>
              </Box>
            );
          })}
          {pagedMode && <ScrollContinuation state={paging.state} label="boards" more={paging.more} />}
        </List>
        {paging.state?.error && <Alert severity="warning">{paging.state.error}</Alert>}

      </Box>
    </Drawer>
  );
}

export function boardDescription(board: BoardDto) {
  if ('notesPreview' in board && typeof board.notesPreview === 'string') return board.notesPreview.trim();
  return (board.notes || board.description || '').trim();
}

export function boardDisplayName(board: BoardDto) {
  return board.name.trim() || 'Untitled board';
}
