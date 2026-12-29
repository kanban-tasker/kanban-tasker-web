import { useEffect, useRef, useState } from 'react';
import type { KanbanApi } from '../../services/kanbanApi';
import type { TaskDto } from '../../models/kanban';
import { readTaskCreationDestination } from './taskCreationDestination';
import { createBlankTask } from './taskUtils';

/** A late destination read must not open a draft for a replacement owner or date view. */
export function useTaskCreation(api: KanbanApi, workspaceId: number, onStartTask: (task: TaskDto) => void, contextKey = '') {
  const owner = useRef({ api, workspaceId, contextKey });
  owner.current = { api, workspaceId, contextKey };
  const request = useRef<AbortController | null>(null);
  const [state, setState] = useState({ api, workspaceId, contextKey, busy: false, error: '' });
  const current = state.api === api && state.workspaceId === workspaceId && state.contextKey === contextKey;
  useEffect(() => () => { request.current?.abort(); }, [api, workspaceId, contextKey]);

  const start = async (prepare: (task: TaskDto) => TaskDto = task => task, boardId?: number, category?: string) => {
    if (request.current && !request.current.signal.aborted) return;
    const captured = owner.current;
    const read = new AbortController();
    request.current = read;
    const owns = () => !read.signal.aborted && request.current === read && owner.current.api === captured.api
      && owner.current.workspaceId === captured.workspaceId && owner.current.contextKey === captured.contextKey;
    setState({ ...captured, busy: true, error: '' });
    try {
      const destination = await readTaskCreationDestination(captured.api, captured.workspaceId, read.signal, boardId, category);
      if (owns()) onStartTask(prepare(createBlankTask(destination.boardId, destination.category)));
    } catch (failure) {
      if (owns()) setState({ ...captured, busy: false, error: failure instanceof Error ? failure.message : 'Could not load the task destination.' });
    } finally {
      if (owns()) setState(previous => ({ ...previous, busy: false }));
      if (request.current === read) request.current = null;
    }
  };

  const cancel = () => {
    request.current?.abort();
    request.current = null;
    setState({ ...owner.current, busy: false, error: '' });
  };
  return { start, cancel, busy: current && state.busy, error: current ? state.error : '' };
}
