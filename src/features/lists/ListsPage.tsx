import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Drawer,
  FormControl,
  IconButton,
  InputAdornment,
  InputLabel,
  List,
  ListItemButton,
  MenuItem,
  Select,
  Skeleton,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Toolbar,
  Tooltip,
  Typography,
} from '@mui/material';
import { Archive, ArrowDown, ArrowUp, CalendarClock, CheckSquare2, CopyPlus, ListChecks, PanelRightOpen, Pencil, Plus, RefreshCcw, Search, X } from 'lucide-react';
import './ListsPage.css';
import { useDialogInputFocus } from '../shared/useDialogInputFocus';
import type { BoardDto, ColumnDto, TaskListDto, TaskListItemDto } from '../../models/kanban';
import { KanbanApi } from '../../services/kanbanApi';
import { toApiDateValue, toInputDate } from '../shared/taskUtils';
import { BoundedBoardWindow, type BoardWindowBookmark, type BoardWindowState } from '../shared/BoundedBoardWindow';
import type { CollectionPageState } from '../shared/pagedCollection';
import { ScrollContinuation } from '../shared/ScrollContinuation';
import type { ListCardRead } from '../../models/collectionSummaries';
import { readTaskCreationDestination } from '../shared/taskCreationDestination';

type ListsPageProps = {
  api: KanbanApi;
  boards: BoardDto[];
  columnsByBoard: Map<number, ColumnDto[]>;
  onListsChanged?: (lists: TaskListDto[]) => void;
  onTaskCopied: () => Promise<void>;
  onOpenTargetHandled?: () => void;
  openTarget?: { itemId: number; listId: number; requestId: number } | null;
  workspaceId: number;
};

const blankList: TaskListDto = {
  colorHex: '#0C66E4',
  iconKey: 'List',
  id: 0,
  name: '',
  notes: '',
  sortOrder: 0,
};

const recurrenceKinds = ['None', 'Daily', 'Weekly', 'Monthly'];

export function ListsPage({ api, onListsChanged, onTaskCopied, onOpenTargetHandled, openTarget, workspaceId }: ListsPageProps) {
  const [lists, setLists] = useState<ListCardRead[]>([]);
  const [listQuery, setListQuery] = useState('');
  const listSearch = useRef<HTMLInputElement>(null);
  const itemSearch = useRef<HTMLInputElement>(null);
  const listFormId = useId();
  const listNameInput = useDialogInputFocus();
  const itemHeadingId = useId();
  const recurrenceLabelId = useId();
  const [listPage, setListPage] = useState<BoardWindowState<ListCardRead> | null>(null);
  const listController = useRef<BoundedBoardWindow<ListCardRead> | null>(null);
  const listViewport = useRef<HTMLUListElement | null>(null);
  const itemViewport = useRef<HTMLDivElement | null>(null);
  const listRestore = useRef<BoardWindowBookmark | null>(null);
  const itemRestore = useRef<BoardWindowBookmark | null>(null);
  const editListRequest = useRef<AbortController | null>(null);
  const selectedListRef = useRef(0);
  const [selectedMetadata, setSelectedMetadata] = useState<{ api: KanbanApi; workspaceId: number; list: TaskListDto } | null>(null);
  const [metadataRevision, setMetadataRevision] = useState(0);
  const [selectedListId, setSelectedListId] = useState(0);
  const [items, setItems] = useState<TaskListItemDto[]>([]);
  const [query, setQuery] = useState('');
  const [showCompleted, setShowCompleted] = useState(false);
  const [groupMode, setGroupMode] = useState<'due' | 'manual'>('due');
  const [newItemTitle, setNewItemTitle] = useState('');
  const [listDraft, setListDraft] = useState<TaskListDto>(blankList);
  const [itemDraft, setItemDraft] = useState<TaskListItemDto | null>(null);
  const [isListDialogOpen, setIsListDialogOpen] = useState(false);
  const [error, setError] = useState('');
  const [listDialogError, setListDialogError] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [copyNotice, setCopyNotice] = useState<{ text: string; warning: boolean } | null>(null);
  const mutationInFlight = useRef(false);
  const scope = useRef(0);
  const conversionRead = useRef<AbortController | null>(null);
  const conversionOwner = useRef({ api, workspaceId });
  conversionOwner.current = { api, workspaceId };
  const itemController = useRef<BoundedBoardWindow<TaskListItemDto> | null>(null);
  const itemControllerList = useRef(0);
  const [itemPage, setItemPage] = useState<BoardWindowState<TaskListItemDto> | null>(null);
  selectedListRef.current = selectedListId;
  const selectedList = selectedMetadata?.api === api && selectedMetadata.workspaceId === workspaceId && selectedMetadata.list.id === selectedListId
    ? selectedMetadata.list : null;

  useLayoutEffect(() => {
    restoreListBookmark(listViewport.current, listRestore.current);
    listRestore.current = null;
  }, [listPage]);

  useLayoutEffect(() => {
    restoreListBookmark(itemViewport.current, itemRestore.current);
    itemRestore.current = null;
  }, [itemPage]);

  useEffect(() => {
    scope.current++;
    selectedListRef.current = 0;
    setSelectedListId(0);
    setSelectedMetadata(null);
    setLists([]);
    setError('');
    setIsBusy(false);
    setIsListDialogOpen(false);
    setItemDraft(null);
    setCopyNotice(null);
    return () => { scope.current++; editListRequest.current?.abort(); conversionRead.current?.abort(); };
  }, [api, workspaceId]);

  const loadLists = async (preferredListId = selectedListId) => {
    const requestScope = scope.current;
    setIsBusy(true);
    setError('');
    try {
      const controller = listController.current;
      if (!controller) return;
      await controller.refresh();
      if (requestScope !== scope.current) return;
      const loaded = controller.snapshot();
      if (loaded.error) throw new Error(loaded.error);
      const nextId = preferredListId || loaded.items[0]?.id || 0;
      setSelectedListId(nextId);
      setMetadataRevision(value => value + 1);
      if (nextId && nextId === itemControllerList.current) {
        await loadItems(nextId);
      } else if (!nextId) {
        setItems([]);
      }
    } catch (exception) {
      if (requestScope === scope.current) setError(exception instanceof Error ? exception.message : 'Unable to load lists.');
    } finally {
      if (requestScope === scope.current && !mutationInFlight.current) setIsBusy(false);
    }
  };

  const loadItems = async (listId = selectedListId) => {
    if (listId === itemControllerList.current) await itemController.current?.refresh();
  };

  useEffect(() => {
    if (!workspaceId) {
      return;
    }

    setLists([]);
    setListPage(null);
    const controller = new BoundedBoardWindow<ListCardRead>(
      (request, signal) => api.getListsPage(workspaceId, { query: listQuery, archive: 'active' }, request.cursor, signal,
        { anchorListId: request.anchorId, beforeListId: request.beforeId }),
      () => readListBookmark(listViewport.current),
      (state, bookmark) => {
        listRestore.current = bookmark;
        setLists(state.items);
        setListPage(state);
        if (state.loaded && !selectedListRef.current && state.items.length) {
          selectedListRef.current = state.items[0].id;
          setSelectedListId(state.items[0].id);
          setMetadataRevision(value => value + 1);
        }
        if (state.loaded && state.collectionVersion === 'legacy' && !listQuery) onListsChanged?.(state.items as TaskListDto[]);
      }, 300, 50,
    );
    listController.current = controller;
    const timer = window.setTimeout(() => void controller.refresh(), listQuery ? 250 : 0);
    return () => { window.clearTimeout(timer); controller.dispose(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, workspaceId, listQuery]);

  useEffect(() => {
    if (!selectedListId || !workspaceId || selectedListRef.current !== selectedListId) return;
    const cancellation = new AbortController();
    api.getListMetadata(selectedListId, workspaceId, cancellation.signal).then(list => {
      if (list.id !== selectedListId || (list.workspaceId !== undefined && list.workspaceId !== workspaceId)) throw new Error('List details do not match the selected workspace.');
      if (!cancellation.signal.aborted) setSelectedMetadata({ api, workspaceId, list });
    }).catch(exception => {
      if (cancellation.signal.aborted) return;
      setSelectedMetadata(null);
      setError(exception instanceof Error ? exception.message : 'Unable to load list details.');
    });
    return () => cancellation.abort();
  }, [api, workspaceId, selectedListId, metadataRevision]);

  useEffect(() => {
    setItems([]);
    setItemPage(null);
    itemControllerList.current = selectedListId;
    if (!selectedListId || !workspaceId) return;
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    let itemCounts: CollectionPageState<TaskListItemDto>['itemCounts'];
    const controller = new BoundedBoardWindow<TaskListItemDto>(
      async (request, signal) => {
        const page = await api.getListItemsPage(selectedListId, workspaceId,
          { includeCompleted: showCompleted, query }, request.cursor, start.toISOString(), end.toISOString(), signal,
          { anchorItemId: request.anchorId, beforeItemId: request.beforeId });
        signal.throwIfAborted();
        if (page.items.some(item => item.listId !== selectedListId)) throw new Error('Items did not match the selected list.');
        if (page.itemCounts) itemCounts = page.itemCounts;
        return page;
      },
      () => readListBookmark(itemViewport.current),
      (state, bookmark) => {
        itemRestore.current = bookmark;
        setItemPage({ ...state, itemCounts: state.accessDenied ? undefined : itemCounts });
        setItems(state.items);
      }, 300, 50,
    );
    itemController.current = controller;
    const timer = window.setTimeout(() => void controller.refresh(), query ? 250 : 0);
    return () => { window.clearTimeout(timer); controller.dispose(); };
  }, [api, workspaceId, query, showCompleted, selectedListId]);

  useEffect(() => {
    if (!openTarget) {
      return;
    }

    let isActive = true;
    const cancellation = new AbortController();
    const openRequestedItem = async () => {
      setIsBusy(true);
      setError('');
      try {
        const [list, target] = await Promise.all([
          api.getListMetadata(openTarget.listId, workspaceId, cancellation.signal),
          api.getListItem(openTarget.listId, openTarget.itemId, workspaceId),
        ]);
        if (!isActive) {
          return;
        }

        setSelectedMetadata({ api, workspaceId, list });
        setSelectedListId(openTarget.listId);
        if (target.id === openTarget.itemId && target.listId === openTarget.listId) {
          if (target.isCompleted && !showCompleted) {
            setShowCompleted(true);
          }

          setItemDraft({ ...target });
        } else {
          setError('That list item could not be found.');
        }

        onOpenTargetHandled?.();
      } catch (exception) {
        if (isActive) {
          setError(exception instanceof Error ? exception.message : 'Unable to open list item.');
        }
      } finally {
        if (isActive) {
          setIsBusy(false);
        }
      }
    };

    void openRequestedItem();
    return () => {
      isActive = false;
      cancellation.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, workspaceId, openTarget?.requestId]);

  const run = async (action: () => Promise<void>) => {
    if (mutationInFlight.current || isBusy) return;
    mutationInFlight.current = true;
    const requestScope = scope.current;
    setIsBusy(true);
    setError('');
    setCopyNotice(null);
    try {
      await action();
      if (requestScope !== scope.current) return;
      // Refresh bounded aggregate cards, never replace them with filtered item counts.
      await listController.current?.refresh();
    } catch (exception) {
      if (requestScope === scope.current) setError(exception instanceof Error ? exception.message : 'Something went wrong.');
    } finally {
      mutationInFlight.current = false;
      if (requestScope === scope.current) setIsBusy(false);
    }
  };

  const groupedItems = useMemo(() => {
    if (groupMode === 'manual') {
      return [{ items: [...items].sort(bySortOrder), title: 'Manual order' }];
    }

    const groups = new Map<string, TaskListItemDto[]>();
    for (const item of items) {
      const key = getDueGroup(item);
      groups.set(key, [...(groups.get(key) ?? []), item]);
    }

    const order = ['Past due', 'Today', 'Tomorrow', 'Upcoming', 'No due date', 'Completed'];
    return [...groups.entries()]
      .sort(([left], [right]) => order.indexOf(left) - order.indexOf(right))
      .map(([title, groupItems]) => ({ items: groupItems.sort(bySortOrder), title }));
  }, [groupMode, items]);

  const selectedStats = useMemo(() => {
    const counts = itemPage?.itemCounts;
    return { completed: counts?.completedCount ?? '—', dueToday: counts?.dueTodayCount ?? '—',
      open: counts?.openCount ?? '—' };
  }, [itemPage?.itemCounts]);

  const selectedCard = lists.find(list => list.id === selectedListId);
  const completedInCollection = selectedCard && 'readKind' in selectedCard ? selectedCard.completedItemCount
    : selectedList?.items?.filter(item => item.isCompleted && !item.archivedAt).length;
  // A filtered item page cannot prove there are no hidden completed neighbors.
  const hasHiddenCompletedItems = !showCompleted && (completedInCollection === undefined || completedInCollection > 0);
  const isFilteredEmpty = Boolean(query.trim()) || hasHiddenCompletedItems;

  const editList = async (list: ListCardRead) => {
    editListRequest.current?.abort();
    const cancellation = new AbortController();
    editListRequest.current = cancellation;
    const requestScope = scope.current;
    setIsBusy(true);
    setError('');
    try {
      const complete = 'readKind' in list ? await api.getListMetadata(list.id, workspaceId, cancellation.signal) : list;
      if (cancellation.signal.aborted || requestScope !== scope.current) return;
      setListDraft({ ...complete });
      setListDialogError('');
      setIsListDialogOpen(true);
    } catch (exception) {
      if (!cancellation.signal.aborted && requestScope === scope.current) setError(exception instanceof Error ? exception.message : 'Unable to open list details.');
    } finally {
      if (!cancellation.signal.aborted && requestScope === scope.current) setIsBusy(false);
    }
  };

  const saveList = async () => {
    if (!listDraft.name.trim()) {
      setListDialogError('List name is required.');
      return;
    }

    setIsBusy(true);
    setListDialogError('');
    const requestScope = scope.current;
    try {
      const saved = await api.saveList({
        ...listDraft,
        colorHex: normalizeListColor(listDraft.colorHex),
        name: listDraft.name.trim(),
        notes: listDraft.notes?.trim() ?? '',
      }, workspaceId);
      if (requestScope !== scope.current) return;
      setIsListDialogOpen(false);
      setError('');
      await loadLists(saved.id);
    } catch (exception) {
      if (requestScope === scope.current) setListDialogError(exception instanceof Error ? exception.message : 'Unable to save list.');
    } finally {
      if (requestScope === scope.current) setIsBusy(false);
    }
  };

  const archiveList = async (list: TaskListDto) => {
    const requestScope = scope.current;
    await run(async () => {
      await api.deleteList(list.id, workspaceId);
      if (requestScope !== scope.current) return;
      setIsListDialogOpen(false);
      await loadLists(0);
    });
  };

  const addItem = async () => {
    if (!selectedListId || !newItemTitle.trim()) {
      return;
    }

    const requestScope = scope.current;
    await run(async () => {
      await api.saveListItem(selectedListId, {
        id: 0,
        isCompleted: false,
        listId: selectedListId,
        notes: '',
        recurrenceInterval: 1,
        recurrenceKind: 'None',
        sortOrder: items.length,
        title: newItemTitle.trim(),
      });
      if (requestScope !== scope.current) return;
      setNewItemTitle(current => current === newItemTitle ? '' : current);
      await loadItems(selectedListId);
    });
  };

  const saveItem = async () => {
    if (!itemDraft || !itemDraft.title.trim()) {
      return;
    }

    const requestScope = scope.current;
    await run(async () => {
      await api.saveListItem(itemDraft.listId, { ...itemDraft, title: itemDraft.title.trim(), notes: itemDraft.notes?.trim() ?? '' });
      if (requestScope !== scope.current) return;
      // Further edits and reopened drawers each create a new draft.
      setItemDraft(current => current === itemDraft ? null : current);
      await loadItems(itemDraft.listId);
    });
  };

  const moveItem = async (item: TaskListItemDto, direction: -1 | 1) => {
    if (query.trim() || hasHiddenCompletedItems || !itemPage?.loaded || itemPage.loading) return;
    const ordered = [...items].sort(bySortOrder);
    const index = ordered.findIndex((candidate) => candidate.id === item.id);
    const target = index + direction;
    if (target < 0 || target >= ordered.length) {
      if (target >= ordered.length && itemPage.hasMore) setError('Load more items before moving to this boundary.');
      if (target < 0 && itemPage.hasPrevious) setError('Load earlier items before moving to this boundary.');
      return;
    }

    [ordered[index], ordered[target]] = [ordered[target], ordered[index]];
    await run(async () => {
      if (itemPage.collectionVersion === 'legacy') {
        await api.reorderListItems(item.listId, ordered.map((candidate) => candidate.id));
      } else {
        if (target === 0 && itemPage.hasPrevious) {
          setError('Load earlier items before moving to this boundary.');
          return;
        }
        if (target === ordered.length - 1 && itemPage.hasMore) {
          setError('Load more items before moving to this boundary.');
          return;
        }
        try {
          await api.positionListItem(item.listId, item.id, workspaceId, {
            afterItemId: ordered[target - 1]?.id ?? null,
            beforeItemId: ordered[target + 1]?.id ?? null,
            collectionVersion: itemPage.collectionVersion!,
          });
        } catch (exception) {
          if ((exception as { status?: number; code?: string })?.status === 409
            && (exception as { code?: string }).code === 'paging_collection_changed') {
            await loadItems(item.listId);
            throw new Error('The list changed. Its items have been refreshed; review the position before trying again.');
          }
          throw exception;
        }
      }
      await loadItems(item.listId);
    });
  };

  const convertToTask = async (item: TaskListItemDto) => {
    if (mutationInFlight.current || isBusy) return;
    mutationInFlight.current = true;
    const requestScope = scope.current;
    const read = new AbortController();
    conversionRead.current = read;
    const owns = () => requestScope === scope.current && conversionOwner.current.api === api
      && conversionOwner.current.workspaceId === workspaceId && !read.signal.aborted;
    setIsBusy(true);
    setError('');
    setCopyNotice(null);
    try {
      const destination = await readTaskCreationDestination(api, workspaceId, read.signal);
      if (!owns()) return;
      await api.convertListItemToTask(item.listId, item.id, destination.boardId, destination.category, workspaceId);
      const text = `Copied to ${destination.boardName}${destination.category ? ` / ${destination.category}` : ''}. The original list item is unchanged.`;
      if (requestScope === scope.current) setCopyNotice({ text, warning: false });
      try {
        // The parent owns workspace validation: refresh even if the user already
        // navigated to Boards while the copy was in flight.
        await onTaskCopied();
      } catch {
        if (requestScope === scope.current) {
          setCopyNotice({ text: `${text} The board could not refresh. Use board Refresh to see the saved task; do not copy again.`, warning: true });
        }
      }
    } catch (exception) {
      if (requestScope === scope.current) setError(exception instanceof Error ? exception.message : 'Unable to copy item to a board task.');
    } finally {
      mutationInFlight.current = false;
      if (conversionRead.current === read) conversionRead.current = null;
      if (requestScope === scope.current) setIsBusy(false);
    }
  };

  const copyFeedback = copyNotice && (
    <Alert role="status" severity={copyNotice.warning ? 'warning' : 'success'}>{copyNotice.text}</Alert>
  );

  const noLists = !selectedListId && !listQuery && !lists.length && listPage?.loaded && !listPage.loading
    && !listPage.hasPrevious && !listPage.hasMore && !listPage.refreshRequired && !error && !listPage.error && (!isBusy || isListDialogOpen);
  const startList = () => {
    setListDraft({ ...blankList, sortOrder: lists.length });
    setListDialogError('');
    setIsListDialogOpen(true);
  };
  const clearItemSearch = () => {
    setQuery('');
    itemSearch.current?.focus();
  };

  return (
    <Box className="lists-page">
      <Toolbar className="web-topbar lists-topbar" disableGutters>
        <Box className="lists-heading" sx={{ minWidth: 190 }}>
          <Typography variant="h1">Lists</Typography>
          <Typography color="text.secondary">
            Keep track of quick tasks and checklists.
          </Typography>
        </Box>
      </Toolbar>

      <Box className="lists-layout">
        {noLists ? (
          <Box className="lists-rail-panel lists-empty-state lists-first-run">
            <ListChecks aria-hidden="true" size={28} />
            <Typography variant="h2">Create your first list</Typography>
            <Typography color="text.secondary">Start with a packing list, a weekly routine, or a few errands.</Typography>
            <Button onClick={startList} startIcon={<Plus size={16} />} variant="contained">New list</Button>
          </Box>
        ) : <Box className="lists-rail-panel">
          <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, mb: 1.5 }}>
            <Box>
              <Typography variant="h2">Collections</Typography>
              <Typography color="text.secondary" variant="body2">
                {listPage?.totalCount ?? '—'} {listQuery ? 'matching' : 'active'} {listPage?.totalCount === 1 ? 'list' : 'lists'}
              </Typography>
            </Box>
            <Button
              onClick={startList}
              size="small"
              startIcon={<Plus size={16} />}
              variant="outlined"
            >
              New list
            </Button>
          </Stack>
          <TextField
            fullWidth
            inputRef={listSearch}
            onChange={event => setListQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Escape' && !event.nativeEvent.isComposing) setListQuery('');
            }}
            placeholder="Search lists"
            size="small"
            slotProps={{
              htmlInput: { 'aria-label': 'Search lists' },
              input: {
                startAdornment: <InputAdornment position="start"><Search aria-hidden="true" size={16} /></InputAdornment>,
                endAdornment: listQuery && (
                  <InputAdornment position="end">
                    <IconButton aria-label="Clear collection search" edge="end" onClick={() => { setListQuery(''); listSearch.current?.focus(); }} size="small">
                      <X size={16} />
                    </IconButton>
                  </InputAdornment>
                ),
              },
            }}
            sx={{ mb: 1 }}
            value={listQuery}
          />
          {listPage?.error && <Alert severity="warning">{listPage.error}</Alert>}
          {!listPage?.loaded && <Typography role="status">Loading lists...</Typography>}
          {listQuery && listPage?.loaded && !listPage.loading && !listPage.error && !lists.length && (
            <Typography color="text.secondary" role="status" variant="body2">No matching lists</Typography>
          )}
          <List className="lists-selector" disablePadding ref={listViewport} aria-busy={listPage?.loading ?? true}>
            {listPage?.hasPrevious && <Button disabled={listPage.loading} onClick={() => void listController.current?.loadPrevious()}>Earlier lists</Button>}
            {lists.map((list) => {
              const activeCount = 'readKind' in list ? Math.max(0, list.itemCount - list.completedItemCount)
                : (list.items ?? []).filter((item) => !item.isCompleted && !item.archivedAt).length;
              return (
                <ListItemButton aria-current={list.id === selectedListId ? 'true' : undefined} key={list.id} data-list-window-id={list.id} onClick={() => setSelectedListId(list.id)} selected={list.id === selectedListId}>
                  <span className="list-color-dot" style={{ background: list.colorHex || '#0C66E4' }} />
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography noWrap sx={{ fontWeight: 750 }}>
                      {list.name}
                    </Typography>
                    <Typography color="text.secondary" noWrap variant="body2">
                      {('readKind' in list ? list.notesPreview : list.notes) || `${activeCount} open ${activeCount === 1 ? 'item' : 'items'}`}
                    </Typography>
                  </Box>
                  <Chip label={activeCount} size="small" />
                  <IconButton
                    aria-label={`Edit list ${list.name}`}
                    edge="end"
                    onClick={(event) => {
                      event.stopPropagation();
                      void editList(list);
                    }}
                    title="Edit list"
                  >
                    <Pencil size={16} />
                  </IconButton>
                </ListItemButton>
              );
            })}
            <ScrollContinuation state={listPage} label="lists" silentLoading={Boolean(listPage?.loaded)} more={() =>
              listPage?.refreshRequired ? listController.current?.refresh() : listController.current?.loadMore()} />
          </List>
        </Box>}

        {!noLists && <Box className="lists-main-panel">
          {error && !itemDraft && <Alert severity="error">{error}</Alert>}
          {itemPage?.error && <Alert severity="warning">{itemPage.error}</Alert>}
          {!itemDraft && copyFeedback}

          {selectedList ? (
            <Box className="selected-list-summary">
              <span className="list-color-dot large" style={{ background: selectedList.colorHex || '#0C66E4' }} />
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography variant="h2">{selectedList.name}</Typography>
                {selectedList.notes && <Typography color="text.secondary" variant="body2">{selectedList.notes}</Typography>}
              </Box>
              <Stack className="list-stats" direction="row" sx={{ flexWrap: 'wrap', gap: 0.75 }}>
                <Chip className={selectedStats.open === 0 ? 'is-zero' : undefined} label={`${selectedStats.open} open`} />
                <Chip className={selectedStats.dueToday === 0 ? 'is-zero' : undefined} label={`${selectedStats.dueToday} due today`} />
                <Chip className={selectedStats.completed === 0 ? 'is-zero' : undefined} label={`${selectedStats.completed} done`} />
              </Stack>
            </Box>
          ) : null}

          {selectedList ? (
            <>
              <Box className="list-item-toolbar">
                <TextField
                  className="list-item-search"
                  inputRef={itemSearch}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Escape' && !event.nativeEvent.isComposing) clearItemSearch();
                  }}
                  placeholder="Search list items"
                  size="small"
                  slotProps={{
                    htmlInput: { 'aria-label': 'Search list items' },
                    input: {
                      startAdornment: <InputAdornment position="start"><Search aria-hidden="true" size={16} /></InputAdornment>,
                      endAdornment: query && (
                        <InputAdornment position="end">
                          <IconButton aria-label="Clear list search" edge="end" onClick={clearItemSearch} size="small">
                            <X size={16} />
                          </IconButton>
                        </InputAdornment>
                      ),
                    },
                  }}
                  value={query}
                />
                <Box className="list-item-toolbar-actions">
                  <span aria-hidden="true" className="list-group-by-label">Group by</span>
                  <ToggleButtonGroup aria-label="Group list items" exclusive onChange={(_, value) => value && setGroupMode(value)} size="small" value={groupMode}>
                    <ToggleButton value="due">Due</ToggleButton>
                    <ToggleButton value="manual">Manual</ToggleButton>
                  </ToggleButtonGroup>
                  <Button
                    aria-pressed={showCompleted}
                    onClick={() => setShowCompleted((value) => !value)}
                    startIcon={<CheckSquare2 size={16} />}
                    variant={showCompleted ? 'contained' : 'outlined'}
                  >
                    {showCompleted ? 'Hide completed' : 'Show completed'}
                  </Button>
                  <Tooltip title="Refresh list">
                    <span>
                      <IconButton aria-label="Refresh list" disabled={isBusy} onClick={() => void loadLists()}>
                        <RefreshCcw size={18} />
                      </IconButton>
                    </span>
                  </Tooltip>
                </Box>
              </Box>

              {hasHiddenCompletedItems && items.length > 0 && <Typography variant="body2" color="text.secondary">
                Show completed items before reordering so every neighbor is included.
              </Typography>}
              {(query.trim() || showCompleted || groupMode === 'manual') && (
                <Box className="view-summary" aria-label="List view">
                  {query.trim() && <Chip size="small" label={`Search: ${query}`} onDelete={() => setQuery('')} />}
                  <Chip size="small" label={groupMode === 'manual' ? 'Manual order' : 'Grouped by due date'} />
                  {showCompleted && <Chip size="small" label="Including completed" />}
                </Box>
              )}
              <Box className="list-group-stack" ref={itemViewport}>
                {itemPage?.hasPrevious && <Button disabled={isBusy || itemPage.loading} onClick={() => void itemController.current?.loadPrevious()}>Earlier items</Button>}
                <Box className="list-quick-add">
                  <TextField
                    fullWidth
                    helperText="Press Enter to add"
                    label="New item"
                    size="small"
                    slotProps={{ inputLabel: { shrink: true } }}
                    onChange={(event) => setNewItemTitle(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
                        event.preventDefault();
                        if (!isBusy && !event.repeat) void addItem();
                      }
                    }}
                    placeholder="What needs to be done?"
                    value={newItemTitle}
                  />
                  <Button disabled={!newItemTitle.trim() || isBusy} onClick={addItem} startIcon={<Plus size={16} />} variant="contained">
                    Add item
                  </Button>
                </Box>
                {!itemPage?.loaded && !itemPage?.error ? <Typography role="status">Loading items…</Typography> : items.length === 0 && itemPage?.loaded ? (
                  <Box className="lists-empty-state compact list-items-empty">
                    <ListChecks aria-hidden="true" size={24} />
                    <Typography variant="h2">{isFilteredEmpty ? 'Nothing matches this view' : 'No items yet'}</Typography>
                    <Typography color="text.secondary">
                      {query.trim() ? 'Try a different search.' : hasHiddenCompletedItems ? 'Use Show completed to see finished items.' : 'Add your first item above.'}
                    </Typography>
                    {query.trim() && <Button onClick={clearItemSearch} variant="outlined">Clear search</Button>}
                  </Box>
                ) : (
                  groupedItems.map((group) => (
                    <section className="list-group" key={group.title}>
                      <Stack className="list-group-heading" direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
                        <Typography variant="h2">{group.title}</Typography>
                        <Chip label={`${group.items.length}`} size="small" />
                      </Stack>
                      <Stack spacing={1}>
                        {group.items.map((item) => (
                          <Box className={`list-item-row${item.isCompleted ? ' completed' : ''}`} key={item.id} data-list-window-id={item.id}>
                          <Checkbox disabled={isBusy} slotProps={{ input: { 'aria-label': `Complete ${item.title}` } }} checked={item.isCompleted} onChange={(event) => void run(async () => { await api.toggleListItem(item.listId, item.id, event.target.checked); await loadItems(item.listId); })} />
                          <Box
                            className="list-item-main"
                            onClick={() => setItemDraft({ ...item })}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                setItemDraft({ ...item });
                              }
                            }}
                            role="button"
                            tabIndex={0}
                          >
                            <Typography sx={{ fontWeight: 750 }}>{item.title}</Typography>
                            {item.notes && <Typography color="text.secondary" variant="body2">{item.notes}</Typography>}
                            {(item.dueAt || item.recurrenceKind !== 'None' || splitTags(item.tags).length > 0) && (
                              <Stack direction="row" spacing={0.8} sx={{ mt: 0.8, flexWrap: 'wrap' }}>
                                {item.dueAt && <Chip className={getDueTone(item)} icon={<CalendarClock size={13} />} label={formatDate(item.dueAt)} size="small" />}
                                {item.recurrenceKind !== 'None' && <Chip label={`${item.recurrenceKind} x${item.recurrenceInterval}`} size="small" />}
                                {splitTags(item.tags).map((tag) => <Chip key={tag} label={tag} size="small" />)}
                              </Stack>
                            )}
                          </Box>
                          <Stack className="list-item-actions" direction="row" spacing={0.3}>
                            <IconButton onClick={() => setItemDraft({ ...item })} title="Details"><PanelRightOpen size={16} /></IconButton>
                            <IconButton disabled={isBusy || Boolean(query.trim()) || hasHiddenCompletedItems || itemPage?.loading} onClick={() => void moveItem(item, -1)} title="Move up"><ArrowUp size={16} /></IconButton>
                            <IconButton disabled={isBusy || Boolean(query.trim()) || hasHiddenCompletedItems || itemPage?.loading} onClick={() => void moveItem(item, 1)} title="Move down"><ArrowDown size={16} /></IconButton>
                            <IconButton disabled={isBusy} onClick={() => void convertToTask(item)} title="Copy to board task"><CopyPlus size={16} /></IconButton>
                            <IconButton onClick={() => void run(async () => { await api.deleteListItem(item.listId, item.id); await loadItems(item.listId); })} title="Archive item">
                              <Archive size={16} />
                            </IconButton>
                          </Stack>
                          </Box>
                        ))}
                      </Stack>
                    </section>
                  ))
                )}
                <ScrollContinuation state={itemPage} label="items" disabled={isBusy} more={() =>
                  itemPage?.refreshRequired ? itemController.current?.refresh() : itemController.current?.loadMore()} />
              </Box>
            </>
          ) : isBusy || !listPage || listPage.loading || (selectedListId > 0 && !error) ? (
            <Box className="lists-empty-state" role="status">
              <Typography variant="h2">Loading lists</Typography>
              <Skeleton animation={false} variant="rounded" width="100%" height={72} />
            </Box>
          ) : error || listPage.error ? (
            <Box className="lists-empty-state">
              <Typography variant="h2">Lists could not load</Typography>
              <Typography color="text.secondary">Try refreshing to load your lists.</Typography>
              <Button onClick={() => void loadLists()} variant="outlined">Refresh lists</Button>
            </Box>
          ) : (
            <Box className="lists-empty-state">
              <ListChecks aria-hidden="true" size={28} />
              <Typography variant="h2">Select a list</Typography>
              <Typography color="text.secondary">Choose a collection to see its items.</Typography>
            </Box>
          )}
        </Box>}
      </Box>

      <Dialog
        className="management-dialog"
        fullWidth
        maxWidth="sm"
        onClose={() => setIsListDialogOpen(false)}
        open={isListDialogOpen}
        slotProps={{ transition: { onEntered: listNameInput.onEntered } }}
      >
        <DialogTitle>{listDraft.id ? 'Edit list' : 'New list'}</DialogTitle>
        <DialogContent>
          <Stack component="form" id={listFormId} spacing={2} sx={{ pt: 1 }} onSubmit={(event) => {
            event.preventDefault();
            if (!isBusy && listDraft.name.trim()) void saveList();
          }}>
            {listDialogError && <Alert severity="error">{listDialogError}</Alert>}
            <TextField
              inputRef={listNameInput.inputRef}
              error={Boolean(listDialogError)}
              helperText={listDialogError ? 'Choose a unique active list name.' : undefined}
              label="Name"
              placeholder="e.g. Weekly errands"
              slotProps={{ htmlInput: { 'aria-required': true } }}
              onChange={(event) => {
                setListDialogError('');
                setListDraft({ ...listDraft, name: event.target.value });
              }}
              value={listDraft.name}
            />
            <TextField label="Description" minRows={3} multiline onChange={(event) => setListDraft({ ...listDraft, notes: event.target.value })} placeholder="What belongs on this list? (optional)" value={listDraft.notes ?? ''} />
            <Box className="list-color-picker-field">
              <Typography component="label" htmlFor="list-color-picker" sx={{ fontWeight: 650 }} variant="body2">
                Color
              </Typography>
              <Box className="list-color-picker-control">
                <input
                  aria-label="Choose list color"
                  className="list-native-color-input"
                  id="list-color-picker"
                  onChange={(event) => setListDraft({ ...listDraft, colorHex: event.target.value.toUpperCase() })}
                  type="color"
                  value={normalizeListColor(listDraft.colorHex)}
                />
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 700 }}>List accent</Typography>
                  <Typography color="text.secondary" variant="caption">
                    {normalizeListColor(listDraft.colorHex).toUpperCase()}
                  </Typography>
                </Box>
              </Box>
            </Box>
          </Stack>
        </DialogContent>
        <DialogActions>
          {listDraft.id !== 0 && <Button color="error" disabled={isBusy} onClick={() => void archiveList(listDraft)} startIcon={<Archive size={16} />} sx={{ mr: 'auto' }}>Archive</Button>}
          <Button disabled={isBusy} onClick={() => setIsListDialogOpen(false)}>Cancel</Button>
          <Button disabled={!listDraft.name.trim() || isBusy} form={listFormId} type="submit" variant="contained">Save</Button>
        </DialogActions>
      </Dialog>

      <Drawer anchor="right" classes={{ paper: 'list-item-drawer-paper' }} onClose={() => setItemDraft(null)} open={Boolean(itemDraft)} slotProps={{ paper: { 'aria-labelledby': itemHeadingId } }}>
        <Box className="list-item-drawer">
          <Stack className="list-item-editor-header" direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
            <Box>
              <Typography id={itemHeadingId} variant="h2">List item</Typography>
              {selectedList && <Typography color="text.secondary" noWrap variant="body2">{selectedList.name}</Typography>}
            </Box>
            <IconButton aria-label="Close list item" onClick={() => setItemDraft(null)}><X size={18} /></IconButton>
          </Stack>
          <Stack className="list-item-editor-scroll" spacing={2}>
            {copyFeedback}
            {error && <Alert severity="error">{error}</Alert>}
            {itemDraft && (
              <Stack spacing={2}>
                <TextField autoFocus label="Title" onChange={(event) => setItemDraft({ ...itemDraft, title: event.target.value })} value={itemDraft.title} />
                <TextField label="Notes" minRows={4} multiline onChange={(event) => setItemDraft({ ...itemDraft, notes: event.target.value })} value={itemDraft.notes ?? ''} />
                <TextField
                  label="Due"
                  onChange={(event) => setItemDraft({ ...itemDraft, dueAt: toApiDateValue(event.target.value) })}
                  slotProps={{ inputLabel: { shrink: true } }}
                  type="datetime-local"
                  value={toInputDate(itemDraft.dueAt)}
                />
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                  <FormControl fullWidth>
                    <InputLabel id={recurrenceLabelId}>Repeats</InputLabel>
                    <Select label="Repeats" labelId={recurrenceLabelId} onChange={(event) => setItemDraft({ ...itemDraft, recurrenceKind: event.target.value })} value={itemDraft.recurrenceKind || 'None'}>
                      {recurrenceKinds.map((kind) => <MenuItem key={kind} value={kind}>{kind}</MenuItem>)}
                    </Select>
                  </FormControl>
                  <TextField
                    fullWidth
                    label="Interval"
                    onChange={(event) => setItemDraft({ ...itemDraft, recurrenceInterval: Math.max(1, Number(event.target.value || 1)) })}
                    type="number"
                    value={itemDraft.recurrenceInterval || 1}
                  />
                </Stack>
              </Stack>
            )}
          </Stack>
          {itemDraft && (
            <Box className="list-item-editor-footer">
              <Button disabled={isBusy} onClick={() => void convertToTask(itemDraft)} startIcon={<CopyPlus size={16} />} variant="outlined">
                Copy to board
              </Button>
              <Box className="list-item-editor-actions">
                <Button onClick={() => setItemDraft(null)}>Cancel</Button>
                <Button disabled={isBusy || !itemDraft.title.trim()} onClick={saveItem} variant="contained">Save</Button>
              </Box>
            </Box>
          )}
        </Box>
      </Drawer>
    </Box>
  );
}

function readListBookmark(viewport: HTMLElement | null): BoardWindowBookmark | null {
  if (!viewport) return null;
  const bounds = viewport.getBoundingClientRect();
  const rows = [...viewport.querySelectorAll<HTMLElement>('[data-list-window-id]')];
  const visible = rows.find(row => row.getBoundingClientRect().bottom > bounds.top && row.getBoundingClientRect().top < bounds.bottom);
  if (!visible) return null;
  const focused = rows.find(row => row.contains(document.activeElement));
  return {
    id: Number(visible.dataset.listWindowId),
    offset: visible.getBoundingClientRect().top - bounds.top,
    pinnedIds: focused ? [Number(focused.dataset.listWindowId)] : [],
  };
}

function restoreListBookmark(viewport: HTMLElement | null, bookmark: BoardWindowBookmark | null) {
  if (!viewport || !bookmark) return;
  const row = viewport.querySelector<HTMLElement>(`[data-list-window-id="${bookmark.id}"]`);
  if (row) viewport.scrollTop += row.getBoundingClientRect().top - viewport.getBoundingClientRect().top - bookmark.offset;
}

function getDueGroup(item: TaskListItemDto) {
  if (item.isCompleted) {
    return 'Completed';
  }

  if (!item.dueAt) {
    return 'No due date';
  }

  const due = new Date(item.dueAt);
  const today = new Date();
  const todayDate = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const dueDate = new Date(due.getFullYear(), due.getMonth(), due.getDate());
  const diffDays = Math.round((dueDate.getTime() - todayDate.getTime()) / 86_400_000);
  if (diffDays < 0) return 'Past due';
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Tomorrow';
  return 'Upcoming';
}

function getDueTone(item: TaskListItemDto) {
  const group = getDueGroup(item);
  return group === 'Past due' ? 'due-past' : group === 'Today' ? 'due-today' : '';
}

function bySortOrder(left: TaskListItemDto, right: TaskListItemDto) {
  return left.sortOrder - right.sortOrder || left.id - right.id;
}

function splitTags(tags?: string) {
  return (tags ?? '').split(',').map((tag) => tag.trim()).filter(Boolean);
}

function normalizeListColor(value?: string) {
  return /^#[0-9a-f]{6}$/i.test(value ?? '') ? value! : '#0C66E4';
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}
