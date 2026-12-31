import type React from 'react';
import type { ComponentProps } from 'react';
import type { TaskDrawer } from '../../src/components/TaskDrawer';
import type { formatPersistedAssistantContent } from '../../src/features/assistant/AiPage';
import type { ColumnDto, TaskDto, TaskStepDto } from '../../src/models/kanban';
import type { KanbanApi } from '../../src/services/kanbanApi';

type Setter<T> = React.Dispatch<React.SetStateAction<T>>;

type DrawerOverrides = Partial<ComponentProps<typeof TaskDrawer>> & { columns?: ColumnDto[] };

declare global {
  interface Window {
    cardWrites: number;
    cardWriteCompletions: number;
    releaseCardWrite: (() => void) | undefined;
    listMutationsFixture: {
      copies: number;
      failCopy: boolean;
      failRefresh: boolean;
      holdCopy: boolean;
      holdSave: boolean;
      parentOpen: number;
      holdListLoads: boolean;
      listLoads: { resolve: () => void; reject: (reason: Error) => void }[];
      copyWorkspace?: number;
      releaseCopy: () => void;
      releaseSave: () => void;
      replaceApi: () => void;
      leave: () => void;
      returnToLists: () => void;
      switchWorkspace: () => void;
    };
    taskCreationFixture: {
      reads: (string | number)[][];
      drafts: TaskDto[];
      pending: (() => void)[];
      hold: boolean;
      empty: boolean;
      fail: boolean;
    };
    todoReconnectFixture: {
      failure: string | null;
      refreshes: number;
      connects: number;
      statuses: number;
      disconnects: number;
    };
    accountFixture: { reads: number; changes: boolean[]; mutations: string[] };
    workflowFixture: {
      calls: { name: string; args: unknown[] }[];
      reads: Parameters<KanbanApi['getSchedulePage']>[0][];
      task: TaskDto;
      set: Setter<DrawerOverrides>;
    };
    schedulerFixture: {
      refreshAgenda: () => void;
      opened: TaskDto[];
      drafts: TaskDto[];
      immediateSnapshots: {
        account?: number;
        workspace?: number;
        text: string | null;
        actions: (string | null)[];
      }[];
      replaceOwner: () => void;
      setWorkspace: Setter<number>;
      replaceColumn: () => void;
      tags: (query: string) => ReturnType<KanbanApi['getTagsPage']>;
      schedule: () => ReturnType<KanbanApi['getSchedulePage']>;
    };
    actionFixture: {
      applied: number[];
      formatPersistedContent: typeof formatPersistedAssistantContent;
      changeConversation: () => void;
      changeApi: () => void;
    };
    openedTaskCount: number;
    acceptedMoveCount: number;
    cardFocusCommits: number;
    cardFocusDragStarts: number;
    cardFocusOpens: number;
    cardFocusStepToggles: number;
    holdExplicitRefresh: boolean;
    failExplicitRefresh: boolean;
    releaseExplicitRefresh: () => void;
    releaseActivityHeaders: () => void;
    releaseAttachmentHeaders: () => void;
    changes: number;
    scheduleOpened: TaskDto[];
    scheduleDrafts: TaskDto[];
    checklistSave: {
      completionReads: number[][];
      retryMutations: string[];
      failSecond: boolean;
      unknown: boolean;
      tasks: number[];
      appends: string[];
      updates: TaskStepDto[];
      saved: TaskStepDto[];
      failures: number;
    };
    taskDestinations: {
      changes: { boardId: number; category: string }[];
      copies: number[];
      changeOwner?: () => void;
    };
  }
}

export type { DrawerOverrides };
