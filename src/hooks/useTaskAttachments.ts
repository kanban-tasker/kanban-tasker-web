import { independent } from '../config/env';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TaskAttachmentDto, TaskDto } from '../models/kanban';
import { KanbanApi, KanbanApiAuthError, KanbanApiError } from '../services/kanbanApi';
import { createClientUploadId, managedFileLimitBytes } from '../utils/attachments';
import { AzureBlobUploadCanceledError } from '../utils/azureBlobUpload';
import { saveBlob } from '../utils/blobDownload';
import { BoundedBoardWindow, type BoardWindowBookmark, type BoardWindowState } from '../features/shared/BoundedBoardWindow';
import type { ViewportAnchor } from '../features/shared/viewportAnchor';

export type AttachmentUploadStatus = 'queued' | 'uploading' | 'verifying' | 'complete' | 'failed' | 'canceled';
export type AttachmentViewport = BoardWindowBookmark & { inputVersion: number };

export type AttachmentUploadItem = {
  id: string;
  clientUploadId: string;
  file: File;
  fileName: string;
  sizeBytes: number;
  status: AttachmentUploadStatus;
  progressPercent: number;
  errorMessage?: string;
  attachmentId?: number;
};

type UseTaskAttachmentsOptions = {
  api: KanbanApi | null;
  selectedTask: TaskDto | null;
  selectedTaskWorkspaceId?: number;
  selectedWorkspaceId?: number;
  enabled?: boolean;
  fileLimitBytes?: number | null;
  ownerSignal?: AbortSignal;
  onBillingDenied: (error: KanbanApiError) => void;
  onAttachmentsChanged?: () => void | Promise<void>;
};

export function useTaskAttachments({
  api,
  selectedTask,
  selectedTaskWorkspaceId,
  selectedWorkspaceId,
  enabled = true,
  fileLimitBytes = managedFileLimitBytes,
  ownerSignal,
  onBillingDenied,
  onAttachmentsChanged,
}: UseTaskAttachmentsOptions) {
  const workspaceId = selectedTaskWorkspaceId || selectedWorkspaceId;
  const key = useMemo(() => ({}), [api, selectedTask?.id, workspaceId, enabled, ownerSignal]);
  const currentKey = useRef(key); currentKey.current = key;
  const pageOwner = useRef(key);
  const [receipts, setReceipts] = useState<TaskAttachmentDto[]>([]);
  const receiptIds = useRef(new Set<number>());
  const [uploadItems, setUploadItems] = useState<AttachmentUploadItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [busyAttachmentId, setBusyAttachmentId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [fileLimitWarning, setFileLimitWarning] = useState('');
  const [page, setPage] = useState<BoardWindowState<TaskAttachmentDto> | null>(null);
  const pageController = useRef<BoundedBoardWindow<TaskAttachmentDto> | null>(null);
  const recoveryAnchor = useRef<ViewportAnchor | undefined>(undefined);
  const deletedId = useRef<number | undefined>(undefined);
  const readPublicationVersion = useRef<string | undefined>(undefined);
  const viewport = useRef<((excludedId?: number) => AttachmentViewport | null) | null>(null);
  const [restoration, setRestoration] = useState<AttachmentViewport>();
  const canceledUploadIds = useRef(new Set<string>());
  const uploadControllers = useRef(new Map<string, AbortController>());
  const uploadGeneration = useRef(0);
  const owns = () => currentKey.current === key && pageOwner.current === key && enabled && !ownerSignal?.aborted;
  const admission = () => owns() && Boolean(pageController.current?.snapshot().loaded) && !pageController.current?.snapshot().accessDenied
    && !pageController.current?.snapshot().refreshRequired
    && !(pageController.current?.snapshot().retryAt! > Date.now());
  const admissionRef = useRef(admission); admissionRef.current = admission;
  const bookmark = () => {
    const live = viewport.current?.(deletedId.current), anchor = live ?? recoveryAnchor.current;
    return anchor ? { ...anchor, inputVersion: live?.inputVersion ?? 0,
      pinnedIds: live?.pinnedIds?.filter(id => id !== deletedId.current) } : null;
  };
  const bookmarkRef = useRef(bookmark); bookmarkRef.current = bookmark;

  const getTaskWorkspaceId = useCallback(
    () => selectedTaskWorkspaceId || selectedWorkspaceId,
    [selectedTaskWorkspaceId, selectedWorkspaceId],
  );

  const updateUploadItem = useCallback((id: string, patch: Partial<AttachmentUploadItem>) => {
    setUploadItems((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  const clearAttachments = useCallback(() => {
    uploadGeneration.current++;
    pageController.current?.dispose();
    pageController.current = null;
    setPage(null);
    recoveryAnchor.current = undefined;
    deletedId.current = undefined;
    readPublicationVersion.current = undefined;
    setRestoration(undefined);
    uploadControllers.current.forEach((controller) => controller.abort());
    uploadControllers.current.clear();
    canceledUploadIds.current.clear();
    receiptIds.current.clear(); setReceipts([]);
    setUploadItems([]);
    setError('');
    setFileLimitWarning('');
    setIsLoading(false);
    setBusyAttachmentId(null);
  }, []);

  useEffect(() => {
    clearAttachments(); pageOwner.current = key;
    if (!api || !selectedTask?.id || !workspaceId || !enabled || ownerSignal?.aborted) return;
    const taskId = selectedTask.id;
    let refreshIds: Set<number> | null = null, refreshTarget = 0;
    const controller = new BoundedBoardWindow<TaskAttachmentDto>(async (seek, signal) => {
      const previous = controller.snapshot();
      if (seek.cursor === null) {
        readPublicationVersion.current = undefined;
        const refreshing = seek.beforeId === undefined && (!previous.loaded || seek.anchorId !== previous.items.at(-1)?.id);
        refreshIds = refreshing ? new Set<number>() : null;
        refreshTarget = Math.min(300, previous.items.length);
      }
      try {
        const page = await api.getAttachmentPage(taskId, workspaceId, seek.cursor, signal, seek.anchorId, seek.beforeId, true);
        signal.throwIfAborted();
        if (currentKey.current !== key || ownerSignal?.aborted) throw new DOMException('Attachment editor changed.', 'AbortError');
        if (refreshIds) {
          page.items.forEach(item => refreshIds!.add(item.id));
          if (!page.nextCursor || refreshIds.size >= refreshTarget) {
            const latest = bookmarkRef.current();
            const pins = latest ? [latest.id, ...(latest.pinnedIds ?? [])] : [];
            if (pins.some(id => previous.items.some(item => item.id === id) && !refreshIds!.has(id)))
              throw new Error('The visible attachments changed. Your upload intents are preserved. Retry attachments.');
          }
        }
        readPublicationVersion.current = page.collectionVersion;
        return page;
      }
      catch (exception) {
        signal.throwIfAborted();
        if (currentKey.current !== key || ownerSignal?.aborted) throw new DOMException('Attachment editor changed.', 'AbortError');
        const failure = exception as { status?: number; code?: string };
        if (failure.status === 404 && failure.code === 'paging_resource_not_found' && (seek.anchorId || seek.beforeId)) {
          try { await api.getAttachmentPage(taskId, workspaceId, null, signal, undefined, undefined, true); }
          catch (proofError) {
            signal.throwIfAborted();
            if (currentKey.current !== key || ownerSignal?.aborted) throw new DOMException('Attachment editor changed.', 'AbortError');
            throw { status: 403, message: 'Attachment access could not be confirmed. Retry attachments.', cause: proofError };
          }
        }
        if (exception instanceof KanbanApiError && exception.status === 402) onBillingDenied(exception);
        throw exception;
      }
    }, () => bookmarkRef.current(), (state, anchor) => {
      if (pageController.current !== controller || currentKey.current !== key || ownerSignal?.aborted) return;
      setPage(state);
      setIsLoading(state.loading);
      setError(state.error ?? '');
      if (state.accessDenied) {
        receiptIds.current.clear();
        setReceipts([]);
        setRestoration(undefined);
        setFileLimitWarning('');
      } else {
        const preserveReceiptAnchor = deletedId.current !== undefined;
        setRestoration(current => anchor as AttachmentViewport ?? (preserveReceiptAnchor ? current : undefined));
        if (!state.loading && !state.error && readPublicationVersion.current === state.collectionVersion) {
          const incorporated = new Set(state.items.map(item => item.id));
          incorporated.forEach(id => receiptIds.current.delete(id));
          setReceipts(current => current.filter(item => !incorporated.has(item.id)));
          deletedId.current = undefined;
          readPublicationVersion.current = undefined;
        }
      }
    }, 300, 50);
    pageController.current = controller;
    void controller.refresh();
    return clearAttachments;
  }, [api, selectedTask?.id, workspaceId, enabled, ownerSignal, key, onBillingDenied, clearAttachments]);

  const loadAttachments = useCallback(async (taskId: number, requestedWorkspaceId: number) => {
    if (owns() && taskId === selectedTask?.id && requestedWorkspaceId === workspaceId) await pageController.current?.refresh();
  }, [key, selectedTask?.id, workspaceId]);

  const loadMoreAttachments = useCallback(async (anchor?: ViewportAnchor) => {
    if (!owns()) return;
    recoveryAnchor.current = anchor;
    const controller = pageController.current;
    if (controller?.snapshot().refreshRequired || controller?.snapshot().error) await controller.refresh();
    else await controller?.loadMore();
  }, [key]);

  const loadPreviousAttachments = useCallback(async () => { if (owns()) await pageController.current?.loadPrevious(); }, [key]);
  const bindViewport = useCallback((read: ((excludedId?: number) => AttachmentViewport | null) | null) => { viewport.current = read; }, []);

  const retireDeniedAuthority = (exception: unknown) => {
    const failure = exception as { status?: number };
    if (exception instanceof KanbanApiAuthError || [401, 402, 403, 404].includes(failure.status ?? 0))
      void pageController.current?.recordReadFailure(exception instanceof KanbanApiAuthError ? { status: 401, message: exception.message } : exception);
  };

  const restartAttachments = useCallback(async () => {
    recoveryAnchor.current = undefined;
    setRestoration(undefined);
    if (owns()) await pageController.current?.beginning();
  }, [key]);

  const uploadOne = useCallback(async (item: AttachmentUploadItem, taskId: number, workspaceId: number, expectedGeneration = uploadGeneration.current) => {
    const current = () => owns() && expectedGeneration === uploadGeneration.current;
    if (!api || canceledUploadIds.current.has(item.id) || !current() || !admissionRef.current()) return;

    const controller = new AbortController();
    uploadControllers.current.set(item.id, controller);
    updateUploadItem(item.id, { status: 'uploading', progressPercent: 0, errorMessage: undefined });

    try {
      const attachment = await api.uploadAttachment(
        taskId,
        item.file,
        item.clientUploadId,
        workspaceId,
        (percent) => current() && updateUploadItem(item.id, {
          progressPercent: percent,
          status: percent >= 100 ? 'verifying' : 'uploading',
        }),
        controller.signal,
        () => current() && admissionRef.current(),
      );

      if (!current()) return;
      if (attachment.taskId !== taskId || attachment.workspaceId !== workspaceId || !Number.isSafeInteger(attachment.id) || attachment.id <= 0
        || attachment.uploadStatus !== 'active' || attachment.deletedAt != null)
        throw new Error('The accepted upload did not match this task. Review it before retrying.');

      updateUploadItem(item.id, {
        attachmentId: attachment.id,
        progressPercent: 100,
        status: 'complete',
      });
      const catalog = pageController.current;
      readPublicationVersion.current = undefined;
      if (!receiptIds.current.has(attachment.id) && !catalog?.snapshot().items.some(row => row.id === attachment.id)) {
        receiptIds.current.add(attachment.id);
        setReceipts(rows => [attachment, ...rows]);
        if (catalog) catalog.updateRetainedItems(catalog.snapshot().items,
          catalog.snapshot().totalCount === null ? null : catalog.snapshot().totalCount! + 1);
      }
      setUploadItems((current) => current.filter((upload) => upload.id !== item.id));
      await catalog?.refresh();
      if (current()) await Promise.resolve(onAttachmentsChanged?.()).catch(() => undefined);
    } catch (exception) {
      if (!current()) return;
      retireDeniedAuthority(exception);

      if (exception instanceof AzureBlobUploadCanceledError || controller.signal.aborted || canceledUploadIds.current.has(item.id)) {
        updateUploadItem(item.id, { status: 'canceled', errorMessage: undefined });
      } else if (exception instanceof KanbanApiError && exception.status === 402) {
        onBillingDenied(exception);
        updateUploadItem(item.id, { status: 'failed', errorMessage: independent ? 'The server does not allow this attachment action.' : 'Subscribe to upload attachments.' });
      } else if (exception instanceof KanbanApiAuthError) {
        updateUploadItem(item.id, { status: 'failed', errorMessage: exception.message });
      } else {
        updateUploadItem(item.id, {
          status: 'failed',
          errorMessage: exception instanceof Error ? exception.message : 'Attachment upload failed.',
        });
      }
    } finally {
      if (uploadControllers.current.get(item.id) === controller) uploadControllers.current.delete(item.id);
      if (current()) canceledUploadIds.current.delete(item.id);
    }
  }, [api, key, onAttachmentsChanged, onBillingDenied, updateUploadItem]);

  const uploadAttachments = useCallback(async (files: File[], anchor?: ViewportAnchor) => {
    if (!api || !selectedTask?.id || !owns() || !admissionRef.current()) {
      return;
    }

    const workspaceId = getTaskWorkspaceId();
    if (!workspaceId) {
      setError('Select a workspace before adding attachments.');
      return;
    }

    const validFiles = files.filter((file) => file.size > 0 && (fileLimitBytes === null || file.size <= fileLimitBytes));
    const oversizedFile = fileLimitBytes === null ? undefined : files.find((file) => file.size > fileLimitBytes);
    const label = fileLimitBytes === managedFileLimitBytes ? '150 MB' : fileLimitBytes?.toLocaleString() + ' bytes';
    // A successful upload refreshes the list. Preserve the warning for files skipped in the same selection.
    setError('');
    setFileLimitWarning(oversizedFile ? `${oversizedFile.name} is larger than the ${label} attachment limit.` : '');

    if (!validFiles.length) {
      return;
    }

    const newItems = validFiles.map((file): AttachmentUploadItem => ({
      id: createClientUploadId(),
      clientUploadId: createClientUploadId(),
      file,
      fileName: file.name,
      sizeBytes: file.size,
      status: 'queued',
      progressPercent: 0,
    }));
    recoveryAnchor.current = anchor;
    setUploadItems((current) => [...current, ...newItems]);
    const generation = uploadGeneration.current;

    for (const item of newItems) {
      if (generation !== uploadGeneration.current) {
        break;
      }

      await uploadOne(item, selectedTask.id, workspaceId, generation);
    }
  }, [api, key, fileLimitBytes, getTaskWorkspaceId, selectedTask?.id, uploadOne]);

  const cancelUpload = useCallback((item: AttachmentUploadItem) => {
    canceledUploadIds.current.add(item.id);
    const controller = uploadControllers.current.get(item.id);
    if (controller) {
      controller.abort();
      return;
    }

    updateUploadItem(item.id, { status: 'canceled', errorMessage: undefined });
  }, [updateUploadItem]);

  const retryUpload = useCallback(async (item: AttachmentUploadItem) => {
    if (!selectedTask?.id || !owns() || !admissionRef.current()
      || !uploadItems.some(row => row.id === item.id && (row.status === 'failed' || row.status === 'canceled'))) {
      return;
    }

    const workspaceId = getTaskWorkspaceId();
    if (!workspaceId) {
      updateUploadItem(item.id, { status: 'failed', errorMessage: 'Select a workspace before retrying.' });
      return;
    }

    const next = {
      ...item,
      // Recover a possibly accepted upload using its original request identity.
      status: 'queued' as AttachmentUploadStatus,
      progressPercent: 0,
      errorMessage: undefined,
      attachmentId: undefined,
    };
    setUploadItems((current) => current.map((upload) => (upload.id === item.id ? next : upload)));
    await uploadOne(next, selectedTask.id, workspaceId);
  }, [key, uploadItems, getTaskWorkspaceId, selectedTask?.id, updateUploadItem, uploadOne]);

  const removeUpload = useCallback((item: AttachmentUploadItem) => {
    canceledUploadIds.current.add(item.id);
    uploadControllers.current.get(item.id)?.abort();
    uploadControllers.current.delete(item.id);
    setUploadItems((current) => current.filter((upload) => upload.id !== item.id));
  }, []);

  const downloadAttachment = useCallback(async (attachment: TaskAttachmentDto) => {
    if (!api || !selectedTask?.id || !owns() || !admissionRef.current()) {
      return;
    }

    const workspaceId = getTaskWorkspaceId();
    if (!workspaceId) {
      setError('Select a workspace before downloading attachments.');
      return;
    }
    const generation = uploadGeneration.current;
    const current = () => owns() && generation === uploadGeneration.current;
    setBusyAttachmentId(attachment.id);
    setError('');
    try {
      const download = await api.downloadAttachment(selectedTask.id, attachment.id, workspaceId, () => current() && admissionRef.current());
      if (!current()) return;
      saveBlob(download.blob, download.fileName || attachment.originalFileName || attachment.fileName || `attachment-${attachment.id}`);
    } catch (exception) {
      if (!current()) return;
      retireDeniedAuthority(exception);
      if (exception instanceof KanbanApiError && exception.status === 402) {
        onBillingDenied(exception);
        setError(independent ? 'The server does not allow this attachment action.' : 'Subscribe to download attachments.');
      } else if (exception instanceof KanbanApiAuthError) {
        setError(exception.message);
      } else {
        setError(exception instanceof Error ? exception.message : 'Attachment download failed.');
      }
    } finally {
      if (current()) setBusyAttachmentId(null);
    }
  }, [api, key, getTaskWorkspaceId, onBillingDenied, selectedTask?.id]);

  const deleteAttachment = useCallback(async (attachment: TaskAttachmentDto, anchor?: ViewportAnchor) => {
    if (!api || !selectedTask?.id || !owns() || !admissionRef.current()) {
      return;
    }

    const workspaceId = getTaskWorkspaceId();
    if (!workspaceId) {
      setError('Select a workspace before deleting attachments.');
      return;
    }

    const expectedGeneration = uploadGeneration.current;
    const current = () => owns() && expectedGeneration === uploadGeneration.current;
    recoveryAnchor.current = anchor;
    setBusyAttachmentId(attachment.id);
    setError('');
    try {
      await api.deleteAttachment(selectedTask.id, attachment.id, workspaceId, () => current() && admissionRef.current());
      if (!current()) return;
      const catalog = pageController.current, snapshot = catalog?.snapshot();
      const known = receiptIds.current.delete(attachment.id) || Boolean(snapshot?.items.some(row => row.id === attachment.id));
      setReceipts(rows => rows.filter(row => row.id !== attachment.id));
      deletedId.current = attachment.id;
      readPublicationVersion.current = undefined;
      if (catalog && snapshot) catalog.updateRetainedItems(snapshot.items.filter(row => row.id !== attachment.id),
        snapshot.totalCount === null ? null : Math.max(0, snapshot.totalCount - Number(known)));
      await catalog?.refresh();
      if (current()) await Promise.resolve(onAttachmentsChanged?.()).catch(() => undefined);
    } catch (exception) {
      if (!current()) return;
      retireDeniedAuthority(exception);
      if (exception instanceof KanbanApiError && exception.status === 402) {
        onBillingDenied(exception);
        setError(independent ? 'The server does not allow this attachment action.' : 'Subscribe to delete cloud attachments.');
      } else if (exception instanceof KanbanApiAuthError) {
        setError(exception.message);
      } else {
        setError(exception instanceof Error ? exception.message : 'Attachment delete failed.');
      }
    } finally {
      if (current()) setBusyAttachmentId(null);
    }
  }, [api, key, getTaskWorkspaceId, onAttachmentsChanged, onBillingDenied, selectedTask?.id]);

  return {
    attachments: owns() ? page?.items ?? [] : [],
    receipts: owns() ? receipts : [],
    totalCount: owns() ? page?.totalCount ?? null : null,
    canLoadMore: owns() && Boolean(page?.hasMore || page?.error || page?.refreshRequired),
    canLoadPrevious: owns() && Boolean(page?.hasPrevious),
    retryAt: owns() ? page?.retryAt : undefined,
    accessDenied: owns() && Boolean(page?.accessDenied),
    ready: owns() && Boolean(page?.loaded && !page.accessDenied && !page.refreshRequired),
    refreshRequired: owns() && Boolean(page?.refreshRequired),
    isAnchoredWindow: owns() && Boolean(page?.isAnchoredWindow),
    restoration: owns() ? restoration : undefined,
    uploadItems: owns() ? uploadItems : [],
    isLoading: owns() && isLoading,
    isUploading: owns() && uploadItems.some((item) => item.status === 'queued' || item.status === 'uploading' || item.status === 'verifying'),
    busyAttachmentId: owns() ? busyAttachmentId : null,
    error: owns() ? error || fileLimitWarning : '',
    clearAttachments,
    loadAttachments,
    loadMoreAttachments,
    loadPreviousAttachments,
    bindViewport,
    restartAttachments,
    uploadAttachments,
    cancelUpload,
    retryUpload,
    removeUpload,
    downloadAttachment,
    deleteAttachment,
  };
}
