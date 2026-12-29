import type { CardStepReader } from '../../src/features/boards/useCardChecklist';
import { taskSummary } from '../support/models';
import { taskSummaryCard } from '../../src/models/collectionSummaries';
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { TaskCardContent } from '../../src/components/TaskCardContent';
import { CardStepReaderContext } from '../../src/features/boards/useCardChecklist';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../src/services/kanbanApi';
import '../../src/styles.css';

function Harness() {
  const [expanded, setExpanded] = useState(true);
  const [epoch, setEpoch] = useState(0);

  const reader = useMemo<CardStepReader>(() => {
    const api = new KanbanApi(new LocalDevKanbanApiAuthProvider(), `card-checklist-${epoch}`);

    return (taskId, seek, signal) =>
      api.getStepPage(taskId, 6, seek.cursor, signal, seek.anchorId, true, seek.beforeId, true);
  }, [epoch]);

  window.replaceCardOwner = () => setEpoch((value) => value + 1);

  const task = taskSummaryCard(
    taskSummary({
      id: 61,
      boardId: 22,
      title: 'Bounded card checklist',
      category: 'Open',
      tags: '',
      readKind: 'summary',
      descriptionPreview: '',
      stepCount: 1000,
      completedStepCount: 500,
      stepPreview: [{ id: 1, taskId: 61, title: 'Step 1', position: 0, isComplete: false }],
    }),
  );

  return (
    <CardStepReaderContext.Provider value={reader}>
      <TaskCardContent
        task={task}
        areStepsExpanded={expanded}
        onStepExpansionToggle={() => setExpanded((value) => !value)}
        onStepToggle={async () => {
          const failure = window.cardWriteFailure;

          window.cardWrites = (window.cardWrites ?? 0) + 1;

          try {
            if (window.holdCardWrite) {
              await new Promise<void>((resolve) => {
                window.releaseCardWrite = resolve;
              });
            }

            if (failure) throw failure;
          } finally {
            window.cardWriteCompletions = (window.cardWriteCompletions ?? 0) + 1;
          }
        }}
      />
    </CardStepReaderContext.Provider>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);

declare global {
  interface Window {
    replaceCardOwner: () => void;
  }
}
