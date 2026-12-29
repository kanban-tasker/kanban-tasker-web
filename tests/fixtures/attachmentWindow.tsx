import { CssBaseline, ThemeProvider } from '@mui/material';
import React, { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { TaskDrawer } from '../../src/components/TaskDrawer';
import { useTaskAttachments } from '../../src/hooks/useTaskAttachments';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../src/services/kanbanApi';
import '../../src/styles.css';
import { task as taskFixture } from '../support/models';
import { taskDrawerCallbacks } from '../support/taskDrawer';

const noop = async () => {};
const callbacks = taskDrawerCallbacks();

function Harness() {
  const [workspace, setWorkspace] = useState(6);
  const [epoch, setEpoch] = useState(0);
  const [open, setOpen] = useState(true);

  const api = useMemo(() => {
    const local = new LocalDevKanbanApiAuthProvider();

    return new KanbanApi(
      {
        getHeaders: async (method) => {
          if (window.holdAttachmentHeaders && method !== 'GET') {
            window.attachmentHeadersHeld = true;
            await new Promise<void>((resolve) => {
              window.releaseAttachmentHeaders = resolve;
            });
          }

          return local.getHeaders();
        },
      },
      `attachment-fixture-${epoch}`,
    );
  }, [epoch]);

  const task = useMemo(
    () =>
      taskFixture({ id: 61, boardId: 22, title: 'Bounded attachments', tags: '', description: '' }),
    [],
  );

  const attachments = useTaskAttachments({
    api,
    selectedTask: task,
    selectedTaskWorkspaceId: workspace,
    enabled: open,
    onBillingDenied: noop,
    onAttachmentsChanged: noop,
  });

  window.attachmentWindow = {
    ...attachments,
    setWorkspace,
    setOpen,
    replaceOwner: () => setEpoch((value) => value + 1),
  };

  return (
    <ThemeProvider theme={createAppTheme('light')}>
      <CssBaseline />
      <TaskDrawer
        {...callbacks}
        open={open}
        api={api}
        workspaceId={workspace}
        task={task}
        steps={[]}
        boards={[{ id: 22, name: 'Board' }]}
        columnsByBoard={new Map()}
        isBusy={false}
        attachments={attachments.attachments}
        attachmentReceipts={attachments.receipts}
        attachmentsReady={attachments.ready}
        attachmentTotalCount={attachments.totalCount}
        attachmentUploadItems={attachments.uploadItems}
        attachmentError={attachments.error}
        attachmentBusyId={attachments.busyAttachmentId}
        attachmentsRefreshRequired={attachments.refreshRequired}
        attachmentsAccessDenied={attachments.accessDenied}
        attachmentsRetryAt={attachments.retryAt}
        canLoadMoreAttachments={attachments.canLoadMore}
        canLoadPreviousAttachments={attachments.canLoadPrevious}
        isAttachmentsLoading={attachments.isLoading}
        attachmentRestoration={attachments.restoration}
        onAttachmentViewportReader={attachments.bindViewport}
        onLoadMoreAttachments={attachments.loadMoreAttachments}
        onLoadPreviousAttachments={attachments.loadPreviousAttachments}
        onUploadAttachments={attachments.uploadAttachments}
        onDeleteAttachment={attachments.deleteAttachment}
        onDownloadAttachment={attachments.downloadAttachment}
        onCancelAttachmentUpload={attachments.cancelUpload}
        onRetryAttachmentUpload={attachments.retryUpload}
        onRemoveAttachmentUpload={attachments.removeUpload}
        onClose={() => setOpen(false)}
        activityEntries={[]}
        tagCatalog={[]}
        taskLists={[]}
      />
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);

declare global {
  interface Window {
    attachmentHeadersHeld: boolean;
    attachmentWindow: {
      setWorkspace: React.Dispatch<React.SetStateAction<number>>;
      setOpen: React.Dispatch<React.SetStateAction<boolean>>;
      replaceOwner: () => void;
      attachments: import('../../src/models/kanban').TaskAttachmentDto[];
      receipts: import('../../src/models/kanban').TaskAttachmentDto[];
      totalCount: number | null;
      canLoadMore: boolean;
      canLoadPrevious: boolean;
      retryAt: number | undefined;
      accessDenied: boolean;
      ready: boolean;
      refreshRequired: boolean;
      isAnchoredWindow: boolean;
      restoration: import('../../src/hooks/useTaskAttachments').AttachmentViewport | undefined;
      uploadItems: import('../../src/hooks/useTaskAttachments').AttachmentUploadItem[];
      isLoading: boolean;
      isUploading: boolean;
      busyAttachmentId: number | null;
      error: string;
      clearAttachments: () => void;
      loadAttachments: (taskId: number, requestedWorkspaceId: number) => Promise<void>;
      loadMoreAttachments: (
        anchor?: import('../../src/features/shared/viewportAnchor').ViewportAnchor,
      ) => Promise<void>;
      loadPreviousAttachments: () => Promise<void>;
      bindViewport: (
        read:
          | ((
              excludedId?: number,
            ) => import('../../src/hooks/useTaskAttachments').AttachmentViewport | null)
          | null,
      ) => void;
      restartAttachments: () => Promise<void>;
      uploadAttachments: (
        files: File[],
        anchor?: import('../../src/features/shared/viewportAnchor').ViewportAnchor,
      ) => Promise<void>;
      cancelUpload: (
        item: import('../../src/hooks/useTaskAttachments').AttachmentUploadItem,
      ) => void;
      retryUpload: (
        item: import('../../src/hooks/useTaskAttachments').AttachmentUploadItem,
      ) => Promise<void>;
      removeUpload: (
        item: import('../../src/hooks/useTaskAttachments').AttachmentUploadItem,
      ) => void;
      downloadAttachment: (
        attachment: import('../../src/models/kanban').TaskAttachmentDto,
      ) => Promise<void>;
      deleteAttachment: (
        attachment: import('../../src/models/kanban').TaskAttachmentDto,
        anchor?: import('../../src/features/shared/viewportAnchor').ViewportAnchor,
      ) => Promise<void>;
    };
  }
}
