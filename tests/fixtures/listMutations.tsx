import type { TaskDto, TaskListItemDto } from '../../src/models/kanban';
import type { KanbanApi } from '../../src/services/kanbanApi';
import { apiDouble } from '../support/transport';
import { column as columnFixture, task as taskFixture } from '../support/models';
// Synthetic list mutation state shared by browser suites; no customer data.
import { CssBaseline, ThemeProvider } from '@mui/material';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { ListsPage } from '../../src/features/lists/ListsPage';
import '../../src/styles.css';

const h = React.createElement;

let items: TaskListItemDto[] = [
  {
    id: 1,
    listId: 1,
    title: 'Original',
    notes: '',
    isCompleted: false,
    sortOrder: 0,
    recurrenceKind: 'None',
    recurrenceInterval: 1,
  },
];

const tasks: TaskDto[] = [];
let nextId = 2;
let listArchived = false;

window.listMutationsFixture = {
  copies: 0,
  failCopy: false,
  failRefresh: false,
  holdCopy: false,
  holdSave: false,
  parentOpen: 1,
  holdListLoads: false,
  listLoads: [],
} as unknown as Window['listMutationsFixture'];

async function readLists() {
  if (window.listMutationsFixture.holdListLoads)
    await new Promise<void>((resolve, reject) => {
      window.listMutationsFixture.listLoads.push({ resolve, reject });
    });

  return listArchived
    ? [{ id: 2, name: 'Remaining list', items: [], sortOrder: 1 }]
    : [{ id: 1, name: 'Fixture list', items: structuredClone(items), sortOrder: 0 }];
}

function readItems(
  listId: number,
  { includeCompleted = false, query = '' }: { includeCompleted?: boolean; query?: string } = {},
) {
  return listId === 2
    ? []
    : structuredClone(
        items.filter(
          (item) =>
            (includeCompleted || !item.isCompleted) && (!query || item.title.includes(query)),
        ),
      );
}

const api: KanbanApi = apiDouble({
  getBoardsPage: async (workspaceId) => ({
    items: [{ id: 7, workspaceId, name: 'Fixture board' }],
    nextCursor: null,
    collectionVersion: 'fixture',
  }),
  getBoardMetadata: async (id, workspaceId) => ({ id, workspaceId, name: 'Fixture board' }),
  getConfiguredColumnSelection: async (_, boardId) => ({
    selected: { id: 3, boardId, name: 'Open', position: 0 },
  }),

  getListsPage: async () => {
    const rows = await readLists();

    return { items: rows, nextCursor: null, collectionVersion: 'legacy', totalCount: rows.length };
  },
  getListMetadata: async (id: number) =>
    id === 2
      ? { id: 2, name: 'Remaining list', items: [], sortOrder: 1 }
      : { id: 1, name: 'Fixture list', items: structuredClone(items), sortOrder: 0 },
  deleteList: async () => {
    listArchived = true;
  },

  getListItemsPage: async (listId, _, options: {} | undefined) => {
    const rows = await readItems(listId, options);

    return {
      items: rows,
      nextCursor: null,
      collectionVersion: 'legacy',
      totalCount: rows.length,
      itemCounts: {
        openCount: rows.filter((item) => !item.isCompleted).length,
        completedCount: rows.filter((item) => item.isCompleted).length,
        dueTodayCount: 0,
      },
    };
  },
  saveListItem: async (_, item) => {
    if (window.listMutationsFixture.holdSave)
      await new Promise<void>((resolve) => {
        window.listMutationsFixture.releaseSave = resolve;
      });

    const saved = { ...item, id: item.id || nextId++ };

    items = [...items.filter((current) => current.id !== saved.id), saved];

    return structuredClone(saved);
  },
  toggleListItem: async (_, id: number, isCompleted) => {
    items = items.map((item) => (item.id === id ? { ...item, isCompleted } : item));

    return items.find((item) => item.id === id)!;
  },
  deleteListItem: async (_, id: number) => {
    items = items.filter((item) => item.id !== id);
  },
  convertListItemToTask: async (_, id: number, boardId, category, workspaceId) => {
    window.listMutationsFixture.copies++;
    window.listMutationsFixture.copyWorkspace = workspaceId;

    if (window.listMutationsFixture.holdCopy)
      await new Promise<void>((resolve) => {
        window.listMutationsFixture.releaseCopy = resolve;
      });

    if (window.listMutationsFixture.failCopy) throw new Error('Copy denied.');

    const task = taskFixture({
      id: tasks.length + 10,
      title: items.find((item) => item.id === id)!.title,
      boardId,
      category,
    });

    tasks.push(task);

    return structuredClone(task);
  },
});

function Harness() {
  const [visibleTasks, setVisibleTasks] = React.useState<TaskDto[]>([]);
  const [workspace, setWorkspace] = React.useState(1);
  const [showLists, setShowLists] = React.useState(true);
  const [currentApi, setCurrentApi] = React.useState(api);

  window.listMutationsFixture.replaceApi = () => setCurrentApi(apiDouble({ ...api }));

  const currentWorkspace = React.useRef(workspace);

  currentWorkspace.current = workspace;
  window.listMutationsFixture.leave = () => setShowLists(false);
  window.listMutationsFixture.returnToLists = () => setShowLists(true);
  window.listMutationsFixture.switchWorkspace = () => setWorkspace((value) => value + 1);

  return h(
    'main',
    null,
    h(
      'section',
      { 'aria-label': 'Board snapshot' },
      visibleTasks.map((task) => h('div', { key: task.id }, task.title)),
    ),
    showLists &&
      h(ListsPage, {
        key: workspace,
        api: currentApi,
        workspaceId: workspace,
        boards: [{ id: 7, name: 'Fixture board' }],
        columnsByBoard: new Map([[7, [columnFixture({ id: 3, boardId: 7 })]]]),
        onListsChanged: (lists) => {
          if (lists)
            window.listMutationsFixture.parentOpen = lists[0].items!.filter(
              (item) => !item.isCompleted,
            ).length;
        },
        onTaskCopied: async () => {
          if (currentWorkspace.current !== workspace) return;

          if (window.listMutationsFixture.failRefresh) throw new Error('Refresh unavailable.');

          setVisibleTasks(structuredClone(tasks));
        },
      }),
  );
}

const themeMode =
  new URLSearchParams(window.location.search).get('theme') === 'dark' ? 'dark' : 'light';

document.documentElement.dataset.theme = themeMode;
createRoot(document.getElementById('root')!).render(
  h(ThemeProvider, { theme: createAppTheme(themeMode) }, h(CssBaseline), h(Harness)),
);
