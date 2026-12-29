import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { CollectionPage } from '../../models/paging';
import type { TaskStepDto } from '../../models/kanban';
import { BoundedBoardWindow, type BoardWindowRead, type BoardWindowState } from '../shared/BoundedBoardWindow';

export type CardStepReader = (taskId: number, seek: BoardWindowRead, signal: AbortSignal) => Promise<CollectionPage<TaskStepDto>>;
export const CardStepReaderContext = createContext<CardStepReader | null>(null);

export function useCardChecklist(taskId: number, enabled: boolean) {
  const read = useContext(CardStepReaderContext);
  const key = useMemo(() => ({}), [read, taskId, enabled]);
  const currentKey = useRef(key);
  currentKey.current = key;
  const controller = useRef<{ key: object; window: BoundedBoardWindow<TaskStepDto> } | null>(null);
  const bookmark = useRef<number | undefined>(undefined);
  const mutation = useRef<object | null>(null);
  const [pending, setPending] = useState<object | null>(null);
  const [optimistic, setOptimistic] = useState<{
    key: object;
    step: TaskStepDto;
    completedCount: number;
  } | null>(null);
  const [writeError, setWriteError] = useState<{ key: object; message: string } | null>(null);
  const [result, setResult] = useState<{ key: object; page: BoardWindowState<TaskStepDto> } | null>(null);

  useEffect(() => {
    setResult(null);
    bookmark.current = undefined;
    mutation.current = null;
    setPending(null);
    setOptimistic(null);
    setWriteError(null);
    if (!enabled || !read) {
      return;
    }

    const current = new BoundedBoardWindow<TaskStepDto>(
      (seek, signal) => read(taskId, seek, signal),
      () => bookmark.current ? { id: bookmark.current, offset: 0 } : null,
      page => {
        if (currentKey.current === key) {
          setResult({ key, page });
        }
      },
      300,
      50,
    );
    controller.current = { key, window: current };
    void current.refresh();

    return () => {
      current.dispose();
      if (controller.current?.window === current) {
        controller.current = null;
      }
    };
  }, [read, taskId, enabled, key]);

  const owned = () => controller.current?.key === currentKey.current ? controller.current.window : null;
  const page = result?.key === key ? result.page : null;

  const more = async () => {
    const current = owned();
    if (!current || mutation.current || current.snapshot().loading) {
      return;
    }
    if (current.snapshot().error || current.snapshot().refreshRequired) {
      return current.refresh();
    }

    bookmark.current = current.snapshot().items.at(-1)?.id;
    await current.loadMore();
  };

  const previous = async () => {
    const current = owned();
    if (!current || mutation.current || current.snapshot().loading) {
      return;
    }

    bookmark.current = current.snapshot().items[0]?.id;
    await current.loadPrevious();
  };

  const start = async () => {
    const current = owned();
    if (!current || mutation.current || current.snapshot().loading) {
      return;
    }

    bookmark.current = undefined;
    await current.beginning();
  };

  const mutate = async (step: TaskStepDto, completedCount: number, write: () => Promise<TaskStepDto | void>) => {
    if (mutation.current || owned()?.snapshot().loading) {
      return;
    }

    const capturedKey = currentKey.current;
    const current = owned();
    const token = {};
    mutation.current = token;
    setPending(capturedKey);
    setOptimistic({ key: capturedKey, step, completedCount });
    setWriteError(null);

    try {
      const saved = await write();
      if (currentKey.current === capturedKey && current === owned()) {
        if (saved && current) {
          const snapshot = current.snapshot();
          current.updateRetainedItems(
            snapshot.items.map(item => item.id === saved.id ? saved : item),
            snapshot.totalCount,
            { completedCount: Math.max(0, Math.min(snapshot.totalCount ?? completedCount,
              completedCount + Number(saved.isComplete) - Number(step.isComplete))) },
          );
        }
        await current?.refresh();
      }
    } catch (error) {
      if (currentKey.current === capturedKey && current === owned()) {
        setOptimistic(null);
        if (current) {
          await current.recordReadFailure(error);
        } else {
          setWriteError({
            key: capturedKey,
            message: error instanceof Error ? error.message : 'Step update failed.',
          });
        }
      }
    } finally {
      if (mutation.current === token) {
        mutation.current = null;
        setPending(null);
        setOptimistic(null);
      }
    }
  };

  return {
    page, more, previous, start, mutate,
    pending: pending === key,
    optimistic: optimistic?.key === key ? optimistic : null,
    writeError: writeError?.key === key ? writeError.message : null,
  };
}
