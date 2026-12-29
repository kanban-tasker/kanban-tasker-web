import type { TaskDto } from '../../src/models/kanban';
import { task as taskFixture } from '../support/models';
import { Button, CssBaseline, ThemeProvider } from '@mui/material';
import { StrictMode, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '/src/appTheme';
import { TagEditor } from '/src/components/TagEditor';
import { TaskCardContent } from '/src/components/TaskCardContent';
import { TaskList } from '/src/components/TaskList';
import { BoardPage } from '/src/features/boards/BoardPage';
import { TagColorsProvider } from '/src/features/tags/TagColors';
import { TagFilterPicker } from '/src/features/tags/TagFilterPicker';
import { KanbanApi } from '/src/services/kanbanApi';
import { saveTaskChecklist } from '/src/services/saveTaskChecklist';
import '/src/styles.css';

function Fixture() {
  const [workspace, setWorkspace] = useState(1);
  const [account, setAccount] = useState('first');
  const [tags, setTags] = useState('Tag0999, unknown');
  const [revision, setRevision] = useState(0);
  const [filter, setFilter] = useState('');
  const [cardMove, setCardMove] = useState(0);
  const [savedTask, setSavedTask] = useState<TaskDto | null>(null);
  const [savedMove, setSavedMove] = useState(0);
  const owner = useRef(account);

  owner.current = account;

  const api = useMemo(
    () =>
      new KanbanApi(
        {
          getHeaders: async (method) => {
            if (window.tagFixture.holdMethod === method) {
              window.tagFixture.holdMethod = null;
              await new Promise<void>((resolve) => {
                window.tagFixture.releaseHeaders = () => {
                  window.tagFixture.releaseHeaders = null;
                  resolve();
                };
              });
            }

            return {};
          },
        },
        `tag-fixture-${account}`,
        () => owner.current === account,
      ),
    [account],
  );

  window.tagFixture = {
    ...(window.tagFixture ?? {}),
    workspace: () => setWorkspace((value) => (value === 1 ? 2 : 1)),
    account: () => setAccount((value) => `${value}-new`),
    tags: () => tags,
  };

  const tasks = [1, 2].map((workspaceId) => ({
    id: workspaceId,
    positionKey: workspaceId,
    workspaceId,
    boardId: 22,
    title: `Agenda${workspaceId}`,
    category: 'Open',
    tags: 'Tag0999, Tag0998',
    priority: 'None',
    colorKey: 'None',
    isArchived: false,
  }));

  return (
    <ThemeProvider theme={createAppTheme('light')}>
      <CssBaseline />
      <TagColorsProvider api={api} workspaceId={workspace} revision={revision}>
        <Button onClick={() => window.tagFixture.workspace()}>Change workspace</Button>
        <TagEditor
          api={api}
          workspaceId={workspace}
          catalog={[]}
          value={tags}
          onChange={setTags}
          onSaveTag={async (tag, admission) => {
            const saved = await api.saveTag(tag, workspace, admission);

            setRevision((value) => value + 1);

            return saved;
          }}
          onDeleteTag={async (tag, remove, admission) => {
            await api.deleteTag(tag.id, remove, workspace, admission);
            setRevision((value) => value + 1);
          }}
        />
        <Button
          onClick={() =>
            void saveTaskChecklist(
              api,
              taskFixture({
                id: 0,
                boardId: 22,
                title: 'New tagged task',
                tags,
                priority: 'None',
                colorKey: 'None',
                isArchived: false,
              }),
              workspace,
              [],
              {
                taskSaved: (task) => {
                  if (task.tags?.trim()) setRevision((value) => value + 1);

                  setSavedTask(task);
                },
                stepSaved: () => {},
                uncertain: () => {},
              },
              () => {
                if (owner.current !== account)
                  throw new DOMException('Owner changed.', 'AbortError');
              },
            )
          }
        >
          Save tagged task
        </Button>
        {savedTask && (
          <>
            <Button onClick={() => setSavedMove((value) => value + 1)}>
              Move newly saved card
            </Button>
            <div className="created-color-fixture">
              <TaskCardContent key={savedMove} task={savedTask} tagCatalog={[]} />
            </div>
          </>
        )}
        <div className="board-color-fixture">
          <TaskCardContent task={tasks[0]} tagCatalog={[]} />
        </div>
        <Button onClick={() => setCardMove((value) => value + 1)}>Move colored card</Button>
        <div className="moving-color-fixture">
          <TaskCardContent
            key={cardMove}
            task={{
              ...tasks[0],
              id: 70000,
              tags: `Tag0800, Tag${String(700 + cardMove).padStart(4, '0')}`,
            }}
            tagCatalog={[]}
          />
        </div>
        <div className="actual-board-colors" style={{ height: 420 }}>
          <BoardPage
            api={api}
            workspaceId={workspace}
            dataRevision={revision}
            boards={[{ id: 22, workspaceId: workspace, name: 'Tag fixture board' }]}
            columns={[]}
            selectedBoardId={22}
            tasks={[]}
            tagCatalog={[]}
            hasLoadedWorkspace
            isBusy={false}
            error=""
            onBoardDelete={() => {}}
            onBoardSave={async () => true}
            onMoveTask={async () => {}}
            onOpenTask={() => {}}
            onRefresh={async () => true}
            onSelectBoard={() => {}}
            onStartTask={() => {}}
          />
        </div>
        <TaskList
          boards={[]}
          columnsByBoard={new Map()}
          emptyText="None"
          tasks={tasks}
          tagCatalog={[]}
          onOpenTask={() => {}}
        />
        <TagFilterPicker api={api} workspaceId={workspace} selected={filter} onChange={setFilter} />
        <div className="offscreen-color-fixture">
          <TaskList
            boards={[]}
            columnsByBoard={new Map()}
            emptyText="None"
            tasks={Array.from({ length: 1000 }, (_, index) => ({
              ...tasks[0],
              id: index + 1000,
              tags: `Tag${String(index + 1).padStart(4, '0')}`,
            }))}
            tagCatalog={[]}
            onOpenTask={() => {}}
          />
        </div>
      </TagColorsProvider>
    </ThemeProvider>
  );
}

window.tagFixture = {
  holdMethod: null,
  releaseHeaders: null,
  workspace: () => {},
  account: () => {},
  tags: () => '',
};
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Fixture />
  </StrictMode>,
);

declare global {
  interface Window {
    tagFixture: {
      holdMethod: string | null;
      releaseHeaders: (() => void) | null;
      workspace: () => void;
      account: () => void;
      tags: () => string;
    };
  }
}
