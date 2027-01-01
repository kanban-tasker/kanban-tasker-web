import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Drawer,
  FormControl,
  FormControlLabel,
  IconButton,
  InputLabel,
  LinearProgress,
  MenuItem,
  Select,
  Skeleton,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { Archive, ArchiveRestore, CalendarClock, CheckSquare, Clock, Download, FileText, ListChecks, ListPlus, MessageSquareText, NotebookText, Paperclip, RefreshCcw, Trash2, UploadCloud, X } from 'lucide-react';
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { BoardDto, ColumnDto, TaskActivityEntryDto, TaskAttachmentDto, TaskDto, TaskListDto, TaskStepDto, TaskTagDto } from '../models/kanban';
import { formatPriorityLabel, formatTimeRemaining, isDateOnlyDue, isOverdue, priorities, toApiDateOnlyValue, toApiDateValue, toDateInputDate, toInputDate } from '../features/shared/taskUtils';
import type { AttachmentUploadItem, AttachmentViewport } from '../hooks/useTaskAttachments';
import { TagEditor } from './TagEditor';
import { TaskEditorContext, TaskEditorSectionLinks } from './TaskEditorPresentation';
import { readViewportAnchor, restoreViewportAnchor, type ViewportAnchor } from '../features/shared/viewportAnchor';
import type { TaskSaveProgress } from '../services/saveTaskChecklist';
import type { KanbanApi } from '../services/kanbanApi';
import type { TagMutationAdmission } from '../models/tagPaging';
import { TaskDestinationFields } from '../features/shared/TaskDestinationFields';
import { TaskCopyDestination } from '../features/shared/TaskCopyDestination';
import { ScrollContinuation } from '../features/shared/ScrollContinuation';
import { useRetryDeadline } from '../features/shared/useRetryDeadline';
import type { ReadStepRecovery, StepVerification, StepViewport } from '../hooks/useTaskSteps';
import { restoreTaskActivityViewport } from './taskActivityViewport';
import type { ActivityViewport } from '../hooks/useTaskActivity';

const NO_REMINDER_OFFSET = -1;
const recurrenceKinds = ['None', 'Daily', 'Weekly', 'Monthly'];
const reminderOptions = [
  { label: 'None', value: NO_REMINDER_OFFSET },
  { label: 'At Time of Due Date', value: 0 },
  { label: '5 Minutes Before', value: 5 },
  { label: '10 Minutes Before', value: 10 },
  { label: '15 Minutes Before', value: 15 },
  { label: '30 Minutes Before', value: 30 },
  { label: '1 Hour Before', value: 60 },
  { label: '1 Day Before', value: 1440 },
] as const;

type StepMutation = { kind: 'completion' } | { kind: 'title'; expectedTitle: string };
type PendingVerification = StepVerification & { confirmedRemoved?: boolean };

function createStepEdits() {
  return {
    appended: new Map<number, Pick<TaskStepDto, 'isComplete' | 'completedAt'> | undefined>(),
    recoveringAppend: undefined as TaskStepDto | undefined,
    verified: new Map<number, { row: TaskStepDto; attempt: StepVerification }>(),
    unavailable: new Set<number>(),
    titles: new Map<number, string>(), pending: new Set<number>(), uncertain: new Map<number, PendingVerification>(),
    previous: new Map<number, TaskStepDto>(), failed: new Map<number, StepMutation>(), conflicts: new Map<number, string>(),
  };
}

type TaskDrawerProps = {
  api?: KanbanApi;
  workspaceId?: number;
  boardName?: string;
  boards: BoardDto[];
  columnsByBoard: Map<number, ColumnDto[]>;
  isBusy: boolean;
  attachments: TaskAttachmentDto[];
  attachmentReceipts?: TaskAttachmentDto[];
  attachmentsReady?: boolean;
  attachmentTotalCount?: number | null;
  canLoadMoreAttachments?: boolean;
  canLoadPreviousAttachments?: boolean;
  attachmentsRetryAt?: number;
  attachmentsAccessDenied?: boolean;
  onLoadPreviousAttachments?: () => void;
  onAttachmentViewportReader?: (read: ((excludedId?: number) => AttachmentViewport | null) | null) => void;
  attachmentsRefreshRequired?: boolean;
  onLoadMoreAttachments?: (anchor?: ViewportAnchor) => void;
  onRestartAttachments?: () => void;
  attachmentRestoration?: AttachmentViewport;
  attachmentsAnchored?: boolean;
  attachmentDisabledReason?: string;
  attachmentError?: string;
  attachmentBusyId?: number | null;
  attachmentUploadItems: AttachmentUploadItem[];
  isAttachmentsLoading?: boolean;
  isActivityLoading?: boolean;
  isMetadataLoading?: boolean;
  metadataError?: string;
  activityEntries: TaskActivityEntryDto[];
  activityReceipts?: TaskActivityEntryDto[];
  activityTotalCount?: number | null;
  activityReady?: boolean;
  activityAccessDenied?: boolean;
  activityRetryAt?: number;
  activityRestoration?: ActivityViewport;
  onActivityViewportReader?: (read: ((excludedId?: number) => ActivityViewport | null) | null) => void;
  canLoadPreviousActivity?: boolean;
  onLoadPreviousActivity?: () => void;
  activityError?: string;
  canLoadMoreActivity?: boolean;
  activityRefreshRequired?: boolean;
  onLoadMoreActivity?: (anchor?: ViewportAnchor) => void;
  onArchive: (task: TaskDto) => Promise<void>;
  onClose: () => void;
  onCopyToList: (task: TaskDto, listId: number) => Promise<void>;
  onDelete: (task: TaskDto) => Promise<void>;
  onCancelAttachmentUpload: (upload: AttachmentUploadItem) => void;
  onDeleteAttachment: (attachment: TaskAttachmentDto, anchor?: ViewportAnchor) => Promise<void>;
  onDeleteActivity: (entry: TaskActivityEntryDto, anchor?: ViewportAnchor) => Promise<void>;
  onDownloadAttachment: (attachment: TaskAttachmentDto) => Promise<void>;
  onDeleteStep: (step: TaskStepDto, anchor?: ViewportAnchor) => Promise<void>;
  onDeleteTag: (tag: TaskTagDto, removeFromTasks: boolean, admission?: TagMutationAdmission) => Promise<void>;
  onOpenWorkspace?: () => void;
  onRemoveAttachmentUpload: (upload: AttachmentUploadItem) => void;
  onRetryAttachmentUpload: (upload: AttachmentUploadItem) => void;
  onSave: (task: TaskDto, pendingSteps: TaskStepDto[], progress?: TaskSaveProgress) => Promise<TaskDto | void>;
  onSaveActivity: (taskId: number, body: string, activityId?: number) => Promise<TaskActivityEntryDto | void>;
  onSaveStep: (step: TaskStepDto, anchor: ViewportAnchor | undefined,
    mutation: StepMutation) => Promise<TaskStepDto | void>;
  onSaveTag: (tag: TaskTagDto, admission?: TagMutationAdmission) => Promise<TaskTagDto | void>;
  onUploadAttachments: (files: File[], anchor?: ViewportAnchor) => Promise<void>;
  open: boolean;
  tagCatalog: TaskTagDto[];
  taskLists: TaskListDto[];
  task: TaskDto | null;
  steps: TaskStepDto[];
  stepTotalCount?: number | null;
  stepCompletedCount?: number | null;
  stepsLoading?: boolean;
  stepsError?: string;
  stepsRefreshRequired?: boolean;
  stepsAnchored?: boolean;
  stepRestoration?: StepViewport;
  canLoadMoreSteps?: boolean;
  canLoadPreviousSteps?: boolean;
  stepsRetryAt?: number;
  stepsAccessDenied?: boolean;
  onStepViewportReader?: (read: ((excludedId?: number) => StepViewport | null) | null, recovery?: ReadStepRecovery) => void;
  onLoadPreviousSteps?: () => void;
  onLoadMoreSteps?: (anchor?: ViewportAnchor) => void;
  onRestartSteps?: () => void;
  workspaceName?: string;
};

type ChecklistRowActions = {
  toggle: (step: TaskStepDto, complete: boolean) => void;
  title: (step: TaskStepDto, title: string) => void;
  blur: (step: TaskStepDto) => void;
  remove: (step: TaskStepDto) => void;
};

const TaskChecklistRow = memo(function TaskChecklistRow({ step, disabled, uncertain, verifying, actions }: {
  step: TaskStepDto;
  disabled: boolean;
  uncertain: boolean;
  verifying: boolean;
  actions: ChecklistRowActions;
}) {
  return (
    <Box className="task-editor-step-row" data-step-id={step.id || undefined}>
      <Checkbox
        disabled={disabled || uncertain || verifying}
        checked={step.isComplete}
        className="task-editor-step-checkbox"
        slotProps={{ input: { 'aria-label': `Complete step: ${step.title || 'Untitled step'}` } }}
        onChange={event => actions.toggle(step, event.target.checked)}
        size="small"
      />
      <TextField
        disabled={disabled || uncertain}
        fullWidth
        slotProps={{ htmlInput: { 'aria-label': `Step ${step.position + 1} title` } }}
        onBlur={() => actions.blur(step)}
        onChange={event => actions.title(step, event.target.value)}
        size="small"
        value={step.title}
      />
      <IconButton
        disabled={disabled || verifying}
        className="task-editor-step-delete"
        aria-label={`Delete step: ${step.title || 'Untitled step'}`}
        color="error"
        onClick={() => actions.remove(step)}
        size="small"
      >
        <Trash2 size={16} />
      </IconButton>
    </Box>
  );
});

export function TaskDrawer({
  api,
  workspaceId,
  attachmentBusyId = null,
  attachmentDisabledReason = '',
  attachmentError = '',
  attachmentUploadItems,
  attachmentReceipts = [],
  attachmentsReady = true,
  attachments,
  attachmentTotalCount,
  canLoadMoreAttachments = false,
  attachmentsRefreshRequired = false,
  onLoadMoreAttachments,
  attachmentRestoration,
  canLoadPreviousAttachments = false,
  attachmentsRetryAt,
  attachmentsAccessDenied = false,
  onLoadPreviousAttachments,
  onAttachmentViewportReader,
  activityEntries,
  activityReceipts = [],
  activityTotalCount,
  activityReady = true,
  activityAccessDenied = false,
  activityRetryAt,
  activityRestoration,
  onActivityViewportReader,
  canLoadPreviousActivity = false,
  onLoadPreviousActivity,
  activityError = '',
  canLoadMoreActivity = false,
  activityRefreshRequired = false,
  onLoadMoreActivity,
  boardName: contextBoardName,
  boards,
  columnsByBoard,
  isBusy,
  isAttachmentsLoading = false,
  isActivityLoading = false,
  isMetadataLoading = false,
  metadataError = '',
  onArchive,
  onClose,
  onCopyToList,
  onDelete,
  onCancelAttachmentUpload,
  onDeleteActivity,
  onDeleteAttachment,
  onDownloadAttachment,
  onDeleteStep,
  onDeleteTag,
  onOpenWorkspace,
  onRemoveAttachmentUpload,
  onRetryAttachmentUpload,
  onSave,
  onSaveActivity,
  onSaveStep,
  onSaveTag,
  onUploadAttachments,
  open,
  steps,
  stepTotalCount,
  stepCompletedCount,
  stepsLoading = false,
  stepsError = '',
  stepsRefreshRequired = false,
  stepRestoration,
  canLoadMoreSteps = false,
  canLoadPreviousSteps = false,
  stepsRetryAt,
  stepsAccessDenied = false,
  onStepViewportReader,
  onLoadPreviousSteps,
  onLoadMoreSteps,
  tagCatalog,
  taskLists,
  task,
  workspaceName,
}: TaskDrawerProps) {
  const [draft, setDraft] = useState<TaskDto | null>(task);
  const [resolvedBoardName, setResolvedBoardName] = useState('');
  useEffect(() => setResolvedBoardName(''), [api, workspaceId, task?.id]);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  const [attachmentPendingDelete, setAttachmentPendingDelete] = useState<TaskAttachmentDto | null>(null);
  const attachmentSection = useRef<HTMLDivElement>(null);
  const attachmentInputVersion = useRef(0);
  const restoredAttachmentAnchor = useRef<AttachmentViewport | undefined>(undefined);
  const attachmentScope = useMemo(() => ({}), [api, workspaceId, task?.id, open]);
  const attachmentOwner = useRef(attachmentScope);
  attachmentOwner.current = attachmentScope;
  const pendingAttachment = useRef(attachmentPendingDelete);
  pendingAttachment.current = attachmentPendingDelete;
  const attachmentsCoolingDown = useRetryDeadline(attachmentsRetryAt);
  const attachmentWritesDisabled = isBusy || attachmentsAccessDenied || attachmentsRefreshRequired || attachmentsCoolingDown || !attachmentsReady;
  useEffect(() => {
    setAttachmentPendingDelete(null);
  }, [attachmentScope]);
  useEffect(() => {
    onAttachmentViewportReader?.(excludedId => {
      const panel = attachmentSection.current;
      const anchor = readViewportAnchor(panel, 'data-attachment-id', excludedId);
      if (!anchor) return null;
      const focused = document.activeElement?.closest('[data-attachment-id]');
      const focusId = focused && panel?.contains(focused) ? Number(focused.getAttribute('data-attachment-id')) : undefined;
      const pinnedIds = [focusId, pendingAttachment.current?.id].filter((id): id is number => Boolean(id && id !== excludedId));
      return { ...anchor, pinnedIds, inputVersion: attachmentInputVersion.current };
    });
    return () => onAttachmentViewportReader?.(null);
  }, [onAttachmentViewportReader]);
  useLayoutEffect(() => {
    if (!attachmentRestoration) {
      restoredAttachmentAnchor.current = undefined;
      return;
    }
    if (restoredAttachmentAnchor.current === attachmentRestoration) return;
    if (attachmentRestoration.inputVersion === attachmentInputVersion.current) {
      restoreViewportAnchor(attachmentSection.current, 'data-attachment-id', attachmentRestoration);
    }
    restoredAttachmentAnchor.current = attachmentRestoration;
  }, [attachmentRestoration, attachments]);
  const [stepDrafts, setStepDrafts] = useState<TaskStepDto[]>(steps);
  const stepSection = useRef<HTMLDivElement>(null);
  const editedSteps = useRef(new Map<number, TaskStepDto>());
  const [stepLocalError, setStepLocalError] = useState('');
  const [uncertainSteps, setUncertainSteps] = useState<TaskStepDto[]>([]);
  const [uncertainTask, setUncertainTask] = useState(false);
  const acceptedTask = useRef<{
    id: number; api: typeof api; workspaceId: typeof workspaceId; edits: ReturnType<typeof createStepEdits>;
  } | null>(null);
  const stepScope = useMemo(() => {
    // A create receipt can arrive before step writes settle. Keep their mutation
    // type and uncertain outcome only for that draft's transition to its saved ID.
    const saved = acceptedTask.current;
    const edits = saved && open && saved.id === task?.id && saved.api === api && saved.workspaceId === workspaceId
      ? saved.edits : createStepEdits();
    return { edits };
  }, [api, workspaceId, task?.id, open]);
  const stepEdits = stepScope.edits;
  const [retryOwner, setRetryOwner] = useState<typeof stepScope>();
  const retryingSteps = retryOwner === stepScope;
  const stepOwner = useRef(stepScope);
  stepOwner.current = stepScope;
  const acceptedStepScope = useRef(stepScope);
  const visibleStepDrafts = acceptedStepScope.current === stepScope ? stepDrafts : [];
  const stepInputVersion = useRef(0);
  const restoredStepAnchor = useRef<StepViewport | undefined>(undefined);
  const stepsCoolingDown = useRetryDeadline(stepsRetryAt);
  const stepWritesDisabled = isBusy || stepsAccessDenied || stepsRefreshRequired || stepsCoolingDown;
  const forgetRemovedStep = (id: number) => {
    editedSteps.current.delete(id);
    stepEdits.verified.delete(id);
    stepEdits.unavailable.delete(id);
    stepEdits.appended.delete(id);
    stepEdits.titles.delete(id);
    stepEdits.conflicts.delete(id);
    if (stepEdits.recoveringAppend?.id === id) stepEdits.recoveringAppend = undefined;
    stepEdits.failed.delete(id);
    stepEdits.previous.delete(id);
    stepEdits.uncertain.delete(id);
  };
  const readAppendRecovery = () => {
    const step = stepEdits.recoveringAppend;
    if (!step) return;
    // A read already underway can still confirm deletion after verification returns
    // with a retained title. A new write or a different owner ends that recovery.
    const current = () => stepOwner.current === stepScope && stepEdits.recoveringAppend === step
      && editedSteps.current.has(step.id);
    if (!current() || !stepEdits.uncertain.has(step.id)) return;
    return { step, removed: () => {
      if (!current()) return;
      if (stepEdits.titles.has(step.id)) {
        // Keep the draft retryable, but invalidate any read started before this removal.
        stepEdits.uncertain.set(step.id, { confirmedRemoved: true });
        stepEdits.conflicts.delete(step.id);
        stepEdits.unavailable.add(step.id);
        setStepLocalError('The step is no longer in the checklist. Your edited title is still here.');
        return;
      }
      forgetRemovedStep(step.id);
      setStepLocalError('The step was removed. Your remaining drafts are preserved.');
    } };
  };
  useEffect(() => {
    onStepViewportReader?.((excludedId) => {
      const panel = stepSection.current;
      const anchor = readViewportAnchor(panel, 'data-step-id', excludedId);
      if (!anchor) return null;
      const focused = document.activeElement?.closest('[data-step-id]');
      const id = Number(focused?.getAttribute('data-step-id'));
      return { ...anchor, inputVersion: stepInputVersion.current,
        pinnedIds: focused && panel?.contains(focused) && id !== excludedId ? [id] : [] };
    }, () => {
      if (!stepEdits.uncertain.size && !stepEdits.verified.size) return {};
      const verifications = new Map(stepEdits.uncertain);
      stepEdits.verified.forEach(({ attempt }, id) => {
        if (!verifications.has(id)) verifications.set(id, attempt);
      });
      return { append: readAppendRecovery(), verifications };
    });
    return () => onStepViewportReader?.(null);
  }, [onStepViewportReader, stepScope]);
  useLayoutEffect(() => {
    if (!stepRestoration) { restoredStepAnchor.current = undefined; return; }
    const renderedIds = stepDrafts.filter(item => item.id > 0).map(item => item.id);
    if (restoredStepAnchor.current === stepRestoration || renderedIds.length !== steps.length
      || renderedIds.some((id, index) => id !== steps[index].id)) return;
    if (stepRestoration.inputVersion === stepInputVersion.current)
      restoreViewportAnchor(stepSection.current, 'data-step-id', stepRestoration);
    restoredStepAnchor.current = stepRestoration;
  }, [stepRestoration, stepDrafts, steps]);
  const [newStepTitle, setNewStepTitle] = useState('');
  const newStepInput = useRef<HTMLInputElement>(null);
  const sectionId = useId();
  const [activityDraft, setActivityDraft] = useState('');
  const [editingActivityId, setEditingActivityId] = useState<number | null>(null);
  const [activityLocalError, setActivityLocalError] = useState('');
  const [isActivityBusy, setIsActivityBusy] = useState(false);
  const activityScope = useMemo(() => ({}), [api, workspaceId, task?.id, open]);
  const activityOwner = useRef(activityScope);
  activityOwner.current = activityScope;
  const activityIntent = useRef(0);
  const activityInputVersion = useRef(0);
  const activitySection = useRef<HTMLDivElement>(null);
  const restoredActivityAnchor = useRef<ActivityViewport | undefined>(undefined);
  const editingActivity = useRef(editingActivityId);
  editingActivity.current = editingActivityId;
  const activityCoolingDown = useRetryDeadline(activityRetryAt);
  const activityWritesDisabled = isBusy || !activityReady || Boolean(activityError)
    || activityAccessDenied || activityRefreshRequired || activityCoolingDown;
  useEffect(() => {
    activityIntent.current++;
    setActivityDraft('');
    setEditingActivityId(null);
    setActivityLocalError('');
    setIsActivityBusy(false);
  }, [activityScope]);
  useEffect(() => {
    onActivityViewportReader?.(excludedId => {
      const panel = activitySection.current;
      const anchor = readViewportAnchor(panel, 'data-activity-id', excludedId);
      if (!anchor) return null;
      const focused = document.activeElement?.closest('[data-activity-id]');
      const focusedId = focused && panel?.contains(focused) ? Number(focused.getAttribute('data-activity-id')) : undefined;
      return { ...anchor, inputVersion: activityInputVersion.current,
        pinnedIds: [focusedId, editingActivity.current].filter((id): id is number => Boolean(id && id !== excludedId)) };
    });
    return () => onActivityViewportReader?.(null);
  }, [onActivityViewportReader]);
  useLayoutEffect(() => {
    if (!activityRestoration) {
      restoredActivityAnchor.current = undefined;
      return;
    }
    if (restoredActivityAnchor.current === activityRestoration) return;
    restoreTaskActivityViewport(activitySection.current, activityRestoration,
      () => activityOwner.current === activityScope
        && activityRestoration.inputVersion === activityInputVersion.current);
    restoredActivityAnchor.current = activityRestoration;
  }, [activityRestoration, activityEntries, activityScope]);
  const [targetListId, setTargetListId] = useState(0);
  const [copyListCount, setCopyListCount] = useState<number | null>(null);
  const [isAttachmentDropActive, setIsAttachmentDropActive] = useState(false);
  const [isDueAllDay, setIsDueAllDay] = useState(false);
  // Mode captured when Save is pressed. The parent swaps in the saved task (now with an id) before the
  // drawer finishes closing; holding the original mode keeps a new task from flashing "Edit task" controls.
  const [savingMode, setSavingMode] = useState<'new' | 'edit' | null>(null);
  const [saveLocalError, setSaveLocalError] = useState('');
  const titleInput = useRef<HTMLInputElement>(null);
  const [titleError, setTitleError] = useState(false);
  const attachmentInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSaveLocalError('');
  }, [task?.id, open]);

  useEffect(() => {
    setDraft(task);
    setTitleError(false);
    setIsDueAllDay(task ? isDateOnlyDue(task) : false);
    setIsDeleteConfirmOpen(false);
    setAttachmentPendingDelete(null);
  }, [task]);

  useEffect(() => {
    acceptedStepScope.current = stepScope;
    const saved = acceptedTask.current;
    acceptedTask.current = null;
    if (saved?.edits === stepScope.edits) return;
    editedSteps.current.clear();
    setStepDrafts(steps);
    setNewStepTitle('');
    setStepLocalError('');
    setUncertainSteps([]);
    setUncertainTask(false);
  }, [task?.id, open, api, workspaceId, stepScope]);

  const withStepDraft = (snapshot: TaskStepDto) => {
    // Verification covers just this row. Republishing the entire cached page
    // would drop appends that were not present when that page was read.
    const verified = stepEdits.verified.get(snapshot.id);
    const step = verified && !verified.attempt.refreshed ? verified.row : snapshot;
    const draft = editedSteps.current.get(step.id);
    if (!draft) return step;
    // Only a pending or unverified completion owns the checkbox. A local
    // rename must not undo a teammate's completion when the page refreshes.
    const localCompletion = stepEdits.previous.has(step.id) || stepEdits.failed.get(step.id)?.kind === 'completion';
    if (localCompletion && !stepEdits.uncertain.get(step.id)?.hasAcceptedRow) return draft;
    return stepEdits.titles.has(step.id) ? { ...step, title: draft.title } : step;
  };

  useEffect(() => {
    for (const [id, verified] of stepEdits.verified) {
      if (verified.attempt.refreshed || stepEdits.uncertain.get(id)?.hasAcceptedRow) stepEdits.verified.delete(id);
    }
    // The first read can predate appends even for an existing task. Keep receipts
    // through that save, without pinning them across paging or access loss.
    const wholeWindow = !stepsAccessDenied && !canLoadMoreSteps && !canLoadPreviousSteps;
    const received = savingMode && wholeWindow ? new Map(stepEdits.appended) : undefined;
    const missing = new Set(received?.keys());
    // A partial page may have evicted the row while the newer title was retained.
    const pending = stepEdits.recoveringAppend;
    const titleDraft = wholeWindow && pending && stepEdits.uncertain.has(pending.id)
      && stepEdits.titles.has(pending.id) && !steps.some(step => step.id === pending.id)
      ? editedSteps.current.get(pending.id) : undefined;
    if (titleDraft) missing.delete(titleDraft.id);
    for (const step of steps) missing.delete(step.id);
    setStepDrafts(current => [
      ...steps.map(step => {
        const completion = received?.get(step.id);
        return withStepDraft(completion ? { ...step, ...completion } : step);
      }),
      ...current.filter(step => missing.has(step.id)),
      ...(titleDraft ? [titleDraft] : []),
      ...current.filter(step => !step.id),
    ]);
  }, [steps]);

  // A save that leaves the drawer open (failure, or no-op) returns to the normal mode once the parent is idle;
  // a successful save keeps its mode through the close animation and resets on the next open.
  useEffect(() => {
    if (savingMode && open && !isBusy) {
      stepEdits.appended.clear();
      setSavingMode(null);
    }
  }, [isBusy, open, savingMode]);

  const columns = useMemo(() => (draft ? columnsByBoard.get(draft.boardId) ?? [] : []), [columnsByBoard, draft]);
  const boardName = boards.find((board) => board.id === draft?.boardId)?.name ?? '';
  const displayBoardName = resolvedBoardName || contextBoardName || boardName;
  // A complete read can prove removal while the title stays visible for recovery.
  // A missing page or failed lookup alone cannot invalidate a saved append.
  const progressSteps = stepEdits.uncertain.size === 0 ? stepDrafts : stepDrafts.filter(step => {
    const verification = stepEdits.uncertain.get(step.id);
    return !verification?.confirmedRemoved || verification.hasAcceptedRow;
  });
  const completedSteps = progressSteps.filter(step => step.isComplete).length;
  const pendingSteps = stepDrafts.filter(step => !step.id);
  // A page can include an append but predate its verified completion. Count
  // the displayed rows only when they cover the whole server checklist.
  const savedRows = progressSteps.length - pendingSteps.length;
  const staleCounts = stepTotalCount != null && savedRows > stepTotalCount;
  const wholeChecklist = !canLoadPreviousSteps && !canLoadMoreSteps && stepTotalCount != null
    && savedRows >= stepTotalCount;
  const stepProgress = !wholeChecklist && stepTotalCount != null && stepCompletedCount != null
    ? `${stepCompletedCount + pendingSteps.filter(step => step.isComplete).length}/${stepTotalCount + pendingSteps.length}`
    : !wholeChecklist && onLoadMoreSteps && draft?.id ? 'Loading counts' : `${completedSteps}/${progressSteps.length}`;
  const metadataControlsDisabled = isMetadataLoading || Boolean(metadataError);
  const boardSelectValue = draft && boards.some((board) => board.id === draft.boardId) ? draft.boardId : '';
  const columnSelectValue = draft && columns.some((column) => column.columnName === draft.category) ? draft.category : '';
  const canAddAttachments = Boolean(draft?.id) && !attachmentWritesDisabled && !isAttachmentsLoading && !attachmentDisabledReason;
  const activeUploadCount = attachmentUploadItems.filter((item) => item.status === 'queued' || item.status === 'uploading' || item.status === 'verifying').length;
  const visibleAttachmentCount = (attachmentTotalCount ?? attachments.length) + attachmentUploadItems.length;
  const uploadLabel = 'Drop files here or choose files';
  const uploadSummary = activeUploadCount > 0
    ? `Uploading ${activeUploadCount} ${activeUploadCount === 1 ? 'attachment' : 'attachments'}`
    : '';
  const reminderOffset = normalizeReminderOffset(draft);
  const now = new Date();
  const overdueMessage = draft && isOverdue(draft, now, isDueAllDay)
    ? formatTimeRemaining(draft.dueAt, isDueAllDay, now)
    : '';
  const activitySubmitText = editingActivityId ? 'Save update' : 'Post update';
  const showAsNew = savingMode ? savingMode === 'new' : draft?.id === 0;
  const isSaving = savingMode !== null;

  useEffect(() => {
    setTargetListId((current) => (current && taskLists.some((list) => list.id === current) ? current : taskLists[0]?.id ?? 0));
  }, [taskLists]);

  const save = async () => {
    if (!draft || retryingSteps) return;
    if (!draft.title.trim()) {
      setTitleError(true);
      titleInput.current?.focus();
      return;
    }
    if (editedSteps.current.size > 0) {
      setStepLocalError('Finish saving your checklist edits before saving the task. Use Retry unsaved steps if needed.');
      return;
    }
    if (uncertainTask || uncertainSteps.length > 0) {
      setStepLocalError('A previous add has an unknown outcome. Review the saved task/checklist before starting any new add; it will not be submitted again automatically.');
      return;
    }

    setSavingMode(draft.id === 0 ? 'new' : 'edit');
    setSaveLocalError('');
    await onSave(
      {
        ...draft,
        colorKey: draft.colorKey || draft.priority || 'None',
        priority: draft.priority || draft.colorKey || 'None',
        recurrenceKind: draft.recurrenceKind || 'None',
        recurrenceInterval: Math.max(1, draft.recurrenceInterval || 1),
        title: draft.title.trim(),
      },
      stepDrafts.filter((step) => step.id === 0),
      {
        saveFailed: error => {
          if (stepOwner.current.edits !== stepEdits) return;
          setSaveLocalError(error instanceof Error ? error.message : 'The task was not saved. Your draft is retained.');
        },
        stepsRefreshed: rows => {
          if (stepOwner.current.edits !== stepEdits || !stepEdits.appended.size) return;
          // Unlike the initial page, this complete read began after the last write.
          // Retire receipts even if React already rendered that page during Save.
          const removed = new Set(stepEdits.appended.keys());
          for (const row of rows) removed.delete(row.id);
          for (const id of removed) forgetRemovedStep(id);
          stepEdits.appended.clear();
          // This page can also supersede a successful completion, even when no IDs changed.
          setStepDrafts(current => [
            ...rows.map(withStepDraft),
            ...current.filter(step => !step.id),
          ]);
        },
        taskSaved: saved => {
          if (stepOwner.current.edits !== stepEdits) return;
          if (draft.id === 0 && saved.id > 0)
            acceptedTask.current = { id: saved.id, api, workspaceId, edits: stepEdits };
          setDraft(saved);
        },
        stepSaved: (original, saved, needsUpdate) => {
          if (stepOwner.current.edits !== stepEdits) return;
          // A separate completion receipt supersedes the initial page's checkbox.
          const confirmed = stepEdits.appended.has(saved.id) && !needsUpdate;
          stepEdits.appended.set(saved.id, confirmed
            ? { isComplete: saved.isComplete, completedAt: saved.completedAt } : undefined);
          if (needsUpdate) {
            editedSteps.current.set(saved.id, saved);
            stepEdits.failed.set(saved.id, { kind: 'completion' });
            stepEdits.previous.set(saved.id, { ...saved, isComplete: !saved.isComplete, completedAt: undefined });
            setStepLocalError('The new step was added. Its completion change is still being saved; retry the edit if it fails.');
          } else {
            editedSteps.current.delete(saved.id);
            stepEdits.failed.delete(saved.id);
            stepEdits.previous.delete(saved.id);
            setStepLocalError('');
          }
          setStepDrafts(current => {
            // A concurrent page read may already show the append. Keep its server
            // position and remove only the draft that produced this receipt.
            const rows = current.some(item => item.id === saved.id)
              ? current.filter(item => item !== original) : current;
            return rows.map(item => item === original || item.id === saved.id ? saved : item);
          });
        },
        stepCompletionFailed: (step, error) => {
          if (stepOwner.current.edits !== stepEdits) return;
          rejectStepMutation(step, { kind: 'completion' }, error);
          if (stepEdits.uncertain.has(step.id)) stepEdits.recoveringAppend = step;
          setStepLocalError(error instanceof Error ? error.message : 'The completion change could not be confirmed.');
        },
        uncertain: step => {
          if (stepOwner.current.edits !== stepEdits) return;
          if (step) setUncertainSteps(current => [...current, step]);
          else setUncertainTask(true);
          setStepLocalError(step
            ? 'A step may already have been added. Review the saved checklist before removing this unresolved draft. Removing a draft does not delete a saved server step.'
            : 'The task may already have been created. Close this editor and check your board before creating another task.');
        },
      },
    );
  };

  const canAddStep = !isBusy && newStepTitle.trim().length > 0;
  const addStep = () => {
    if (!draft || !canAddStep) {
      return;
    }

    setStepDrafts((current) => [
      ...current,
      {
        id: 0,
        isComplete: false,
        position: current.length,
        taskId: draft.id,
        title: newStepTitle.trim(),
      },
    ]);
    setNewStepTitle('');
    newStepInput.current?.focus();
  };

  const toggleStep = async (step: TaskStepDto, isComplete: boolean) => {
    if (stepEdits.pending.has(step.id) || stepEdits.uncertain.has(step.id)) return;
    const updated = {
      ...step,
      completedAt: isComplete ? new Date().toISOString() : undefined,
      isComplete,
    };
    setStepDrafts((current) => current.map((item) => (item === step || step.id > 0 && item.id === step.id ? updated : item)));
    if (updated.id) {
      stepEdits.previous.set(updated.id, step);
      editedSteps.current.set(updated.id, updated);
      await persistStep(updated, { kind: 'completion' });
    }
  };

  const acceptStepReceipt = (step: TaskStepDto, saved: TaskStepDto, mutation: StepMutation) => {
    stepEdits.verified.delete(step.id);
    stepEdits.failed.delete(step.id);
    if (mutation.kind === 'title') stepEdits.conflicts.delete(step.id);
    const draft = editedSteps.current.get(step.id);
    const retainTitle = draft && (mutation.kind === 'completion' && stepEdits.titles.has(step.id)
      || mutation.kind === 'title' && draft.title !== step.title);
    if (retainTitle) {
      const retained = { ...saved, title: draft.title };
      // Only our own confirmed rename advances the edit baseline. A completion
      // receipt must not silently rebase a draft over somebody else's rename.
      if (mutation.kind === 'title') stepEdits.titles.set(step.id, saved.title);
      editedSteps.current.set(step.id, retained);
      setStepDrafts(current => current.map(item => item.id === saved.id ? retained : item));
      setStepLocalError('Your newer title draft has not been saved. Save it when ready.');
    } else {
      editedSteps.current.delete(step.id);
      stepEdits.titles.delete(step.id);
      setStepDrafts(current => current.map(item => item.id === saved.id ? saved : item));
    }
  };

  const rejectStepMutation = (step: TaskStepDto, mutation: StepMutation, error: unknown) => {
    stepEdits.failed.set(step.id, mutation);
    const status = (error as { status?: number } | null)?.status;
    const titleConflict = mutation.kind === 'title'
      && (error as { code?: string } | null)?.code === 'step_title_changed';
    if (titleConflict || !(status && status >= 400 && status < 500 && status !== 408)) stepEdits.uncertain.set(step.id, {});
    else if (mutation.kind === 'completion') {
      const previous = stepEdits.previous.get(step.id);
      if (previous) {
        const retained = { ...editedSteps.current.get(step.id) ?? step, isComplete: previous.isComplete, completedAt: previous.completedAt };
        if (stepEdits.titles.has(step.id)) editedSteps.current.set(step.id, retained);
        else editedSteps.current.delete(step.id);
        stepEdits.failed.delete(step.id);
        setStepDrafts(rows => rows.map(item => item.id === step.id ? retained : item));
      }
    }
  };

  const persistStep = async (step: TaskStepDto, requestedMutation?: StepMutation) => {
    const mutation: StepMutation = requestedMutation ?? {
      kind: 'title', expectedTitle: stepEdits.titles.get(step.id) ?? step.title,
    };
    const owner = stepScope;
    if (stepOwner.current !== owner || stepWritesDisabled || stepEdits.pending.has(step.id)) return;
    const prior = stepEdits.uncertain.get(step.id);
    const reconciling = Boolean(prior);
    const recovery = stepEdits.recoveringAppend?.id === step.id;
    if (recovery && !reconciling) stepEdits.recoveringAppend = undefined;
    // Each attempt has its own identity. A newer page can supersede this
    // read, while removal or discard invalidates even a late error.
    // Keep the last accepted display on failure, but never reuse an old
    // response as proof for a new retry.
    const verification: PendingVerification = {
      hasAcceptedRow: prior?.hasAcceptedRow,
      confirmedRemoved: prior?.confirmedRemoved,
    };
    const verificationSuperseded = () => stepEdits.uncertain.get(step.id) !== verification;
    stepEdits.pending.add(step.id);
    setStepLocalError('');
    try {
      // An uncertain write is reconciled by reading; this action never replays it.
      if (reconciling) {
        stepEdits.uncertain.set(step.id, verification);
        if (!api || !workspaceId) throw new Error('Reopen the task to reconcile this step.');
        const owned = await api.getOwnedStep(step.taskId, workspaceId, step.id);
        if (stepOwner.current !== owner || verificationSuperseded()) return;
        const current = verification.refreshed ?? owned;
        if (verification.refreshed) stepEdits.verified.delete(step.id);
        else stepEdits.verified.set(step.id, { row: current, attempt: verification });
        stepEdits.unavailable.delete(step.id);
        stepEdits.uncertain.delete(step.id);
        const hasDraft = stepEdits.titles.has(step.id);
        if (recovery && !hasDraft) stepEdits.recoveringAppend = undefined;
        const retained = { ...current, title: hasDraft ? editedSteps.current.get(step.id)?.title ?? current.title : current.title };
        if (hasDraft) {
          editedSteps.current.set(step.id, retained);
          if (mutation.kind === 'title' && current.title === step.title) stepEdits.titles.set(step.id, current.title);
          else if (mutation.kind === 'title') stepEdits.conflicts.set(step.id, current.title);
        } else editedSteps.current.delete(step.id);
        stepEdits.failed.delete(step.id);
        setStepDrafts(rows => rows.map(item => item.id === step.id ? retained : item));
        setStepLocalError('Current step loaded. Review your draft before saving again.');
        return;
      }
      const saved = await onSaveStep(step, readViewportAnchor(stepSection.current, 'data-step-id'), mutation);
      if (stepOwner.current !== owner || !saved) return;
      acceptStepReceipt(step, saved, mutation);
    } catch (error) {
      if (stepOwner.current !== owner) return;
      // A failed read cannot establish whether the original write was rejected.
      if (reconciling && verificationSuperseded()) return;
      if (!reconciling) rejectStepMutation(step, mutation, error);
      // A step can disappear between a successful verification and the next rename.
      // Keep the draft. Retry must read before writing, even if the row is off-page.
      if ((reconciling || mutation.kind === 'title') && (error as { status?: number } | null)?.status === 404) {
        stepEdits.unavailable.add(step.id);
        if (!reconciling) stepEdits.uncertain.set(step.id, {});
        stepEdits.conflicts.delete(step.id);
      }
      setStepLocalError(error instanceof Error ? error.message : 'The step was not saved. Your draft is retained.');
    } finally {
      stepEdits.pending.delete(step.id);
      stepEdits.previous.delete(step.id);
    }
  };

  const currentStepActions = useRef<ChecklistRowActions>(null!);
  currentStepActions.current = {
    toggle: (step, complete) => {
      if (!stepWritesDisabled) void toggleStep(step, complete);
    },
    title: (step, title) => {
      if (stepWritesDisabled) return;
      if (step.id && !stepEdits.titles.has(step.id)) stepEdits.titles.set(step.id, step.title);
      const updated = { ...step, title };
      if (step.id) editedSteps.current.set(step.id, updated);
      setStepDrafts(current => current.map(item => item === step ? updated : item));
    },
    blur: step => {
      if (step.id && stepEdits.titles.has(step.id) && !stepEdits.uncertain.has(step.id)
        && !stepEdits.conflicts.has(step.id)) void persistStep(step);
    },
    remove: async step => {
      const owner = stepScope;
      if (stepWritesDisabled || stepEdits.pending.has(step.id) || stepEdits.uncertain.has(step.id)) return;
      try {
        if (step.id) await onDeleteStep(step, readViewportAnchor(stepSection.current, 'data-step-id', step.id));
        if (stepOwner.current !== owner) return;
        editedSteps.current.delete(step.id);
        stepEdits.verified.delete(step.id);
        setUncertainSteps(current => current.filter(item => item !== step));
        setStepDrafts(current => current.filter(item => item !== step && (!step.id || item.id !== step.id)));
      } catch (error) {
        if (stepOwner.current === owner) setStepLocalError(error instanceof Error ? error.message : 'The step could not be deleted.');
      }
    },
  };
  // Stable row callbacks read current admission, but cannot cross a replaced drawer owner.
  const stepRowActions = useMemo<ChecklistRowActions>(() => ({
    toggle: (step, complete) => {
      if (stepOwner.current === stepScope) currentStepActions.current.toggle(step, complete);
    },
    title: (step, title) => {
      if (stepOwner.current === stepScope) currentStepActions.current.title(step, title);
    },
    blur: step => {
      if (stepOwner.current === stepScope) currentStepActions.current.blur(step);
    },
    remove: step => {
      if (stepOwner.current === stepScope) currentStepActions.current.remove(step);
    },
  }), [stepScope]);

  const submitActivity = async () => {
    if (isActivityBusy || activityWritesDisabled) {
      return;
    }

    if (!draft?.id) {
      setActivityLocalError('Save the task before posting activity.');
      return;
    }

    const body = activityDraft.trim();
    if (!body) {
      setActivityLocalError('Write an update before posting.');
      return;
    }

    if (body.length > 4000) {
      setActivityLocalError('Activity updates must be 4000 characters or fewer.');
      return;
    }

    const owner = activityScope;
    const intent = activityIntent.current;
    try {
      setIsActivityBusy(true);
      setActivityLocalError('');
      await onSaveActivity(draft.id, body, editingActivityId ?? undefined);
      if (activityOwner.current === owner && activityIntent.current === intent) {
        setActivityDraft('');
        setEditingActivityId(null);
      }
    } catch (error) {
      if (activityOwner.current === owner)
        setActivityLocalError(error instanceof Error ? error.message : 'Activity could not be saved.');
    } finally {
      if (activityOwner.current === owner) setIsActivityBusy(false);
    }
  };

  const deleteActivityEntry = async (entry: TaskActivityEntryDto) => {
    if (isActivityBusy || activityWritesDisabled) {
      return;
    }

    const owner = activityScope;
    const intent = activityIntent.current;
    try {
      setIsActivityBusy(true);
      setActivityLocalError('');
      await onDeleteActivity(entry, readViewportAnchor(activitySection.current, 'data-activity-id', entry.id));
      if (activityOwner.current === owner && activityIntent.current === intent && editingActivityId === entry.id) {
        setActivityDraft('');
        setEditingActivityId(null);
      }
    } catch (error) {
      if (activityOwner.current === owner)
        setActivityLocalError(error instanceof Error ? error.message : 'Activity could not be deleted.');
    } finally {
      if (activityOwner.current === owner) setIsActivityBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!draft || !draft.id) {
      setIsDeleteConfirmOpen(false);
      return;
    }

    await onDelete(draft);
    setIsDeleteConfirmOpen(false);
  };

  const uploadFiles = async (files: FileList | File[]) => {
    const selectedFiles = Array.from(files).filter((file) => file.size > 0);
    if (!selectedFiles.length || !canAddAttachments) {
      return;
    }

    const owner = attachmentOwner.current;
    await onUploadAttachments(selectedFiles, readViewportAnchor(attachmentSection.current, 'data-attachment-id'));
    if (attachmentOwner.current === owner && attachmentInputRef.current) {
      attachmentInputRef.current.value = '';
    }
  };

  const activityRow = (entry: TaskActivityEntryDto, receipt = false) => (
    <Box
      className="task-activity-entry"
      key={entry.id}
      data-activity-id={receipt ? undefined : entry.id}
    >
      <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <Box>
          <Typography className="task-activity-author">{entry.authorDisplayName || 'You'}</Typography>
          <Typography color="text.secondary" variant="caption">
            {formatActivityDate(entry.createdAt)}{entry.updatedAt ? ' (edited)' : ''}
          </Typography>
        </Box>
        <Stack direction="row" spacing={0.5}>
          <Button
            disabled={activityWritesDisabled || isActivityBusy || isActivityLoading}
            onClick={() => {
              activityIntent.current++;
              setEditingActivityId(entry.id);
              setActivityDraft(entry.body);
              setActivityLocalError('');
            }}
            size="small"
          >
            Edit
          </Button>
          <Button
            color="error"
            disabled={activityWritesDisabled || isActivityBusy || isActivityLoading}
            onClick={() => void deleteActivityEntry(entry)}
            size="small"
          >
            Delete
          </Button>
        </Stack>
      </Stack>
      <Typography className="task-activity-body">{entry.body}</Typography>
    </Box>
  );

  const attachmentRow = (attachment: TaskAttachmentDto, receipt = false) => {
    const displayName = attachment.originalFileName || attachment.fileName || `Attachment ${attachment.id}`;
    const disabled = attachmentWritesDisabled || attachmentBusyId === attachment.id || isAttachmentsLoading;
    return (
      <Box
        className={`task-attachment-row${receipt ? ' task-attachment-receipt' : ''}`}
        data-attachment-id={receipt ? undefined : attachment.id}
        key={attachment.id}
      >
        <FileText size={18} />
        <Box className="task-attachment-main">
          <Typography title={displayName}>{displayName}</Typography>
          <span title={attachment.contentType || undefined}>
            {formatFileSize(attachment.sizeBytes)} &middot; {formatAttachmentType(attachment.contentType, displayName)}
          </span>
        </Box>
        <IconButton
          aria-label={`Download ${displayName}`}
          disabled={disabled}
          onClick={() => void onDownloadAttachment(attachment)}
          size="small"
          title="Download attachment"
        >
          <Download size={16} />
        </IconButton>
        <IconButton
          aria-label={`Delete ${displayName}`}
          color="error"
          disabled={disabled}
          onClick={() => setAttachmentPendingDelete(attachment)}
          size="small"
          title="Delete attachment"
        >
          <Trash2 size={16} />
        </IconButton>
      </Box>
    );
  };

  return (
    <>
      <Drawer
        anchor="right"
        open={open}
        onClose={onClose}
        slotProps={{
          paper: {
            className: 'task-drawer-paper',
            'aria-label': showAsNew ? 'New task' : 'Edit task',
          },
        }}
      >
        {draft ? (
          <Box className="task-editor"
            onWheelCapture={() => { activityInputVersion.current++; }}
            onKeyDownCapture={() => { activityInputVersion.current++; }}
            onPointerDownCapture={() => { activityInputVersion.current++; }}
            onTouchMoveCapture={() => { activityInputVersion.current++; }}>
            <Stack className="task-editor-header" direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography variant="h2">{showAsNew ? 'New task' : 'Edit task'}</Typography>
                <TaskEditorContext boardName={displayBoardName} workspaceName={workspaceName} onOpenWorkspace={onOpenWorkspace} />
              </Box>
              <IconButton aria-label="Close task editor" onClick={onClose} title="Close">
                <X size={18} />
              </IconButton>
            </Stack>

            <TaskEditorSectionLinks sectionId={sectionId} showCopyToList={!showAsNew && (api ? (copyListCount ?? 0) > 0 : taskLists.length > 0)} />
            <Stack spacing={2.25} className="task-editor-scroll">
              <Stack component="section" className="task-editor-section task-editor-details" spacing={1.5} id={`${sectionId}-details`} tabIndex={-1} aria-labelledby={`${sectionId}-details-heading`}>
                <Typography component="h3" variant="h2" id={`${sectionId}-details-heading`}><NotebookText aria-hidden="true" size={17} />Task details</Typography>
                {isMetadataLoading ? (
                  <Alert severity="info">Loading workspace details...</Alert>
                ) : metadataError ? (
                  <Alert severity="warning">Task opened, but workspace details could not load. {metadataError}</Alert>
                ) : null}

                {saveLocalError && <Alert severity="error">{saveLocalError}</Alert>}
                <TextField
                  label="Title"
                  inputRef={titleInput}
                  value={draft.title}
                  error={titleError}
                  helperText={titleError ? 'Enter a task title.' : undefined}
                  onChange={(event) => {
                    if (event.target.value.trim()) setTitleError(false);
                    setDraft({ ...draft, title: event.target.value });
                  }}
                />
                {api && workspaceId ? <TaskDestinationFields key={`${workspaceId}:${draft.id}`} api={api} workspaceId={workspaceId}
                  boardId={draft.boardId} category={draft.category} disabled={metadataControlsDisabled || isBusy}
                  onBoardName={setResolvedBoardName} onChange={(boardId, category) => setDraft(current => current ? { ...current, boardId, category } : current)} /> :
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                  <FormControl fullWidth>
                    <InputLabel>Board</InputLabel>
                    <Select
                      disabled={metadataControlsDisabled}
                      label="Board"
                      inputProps={{ 'aria-label': 'Board' }}
                      value={boardSelectValue}
                      onChange={(event) => {
                        const boardId = Number(event.target.value);
                        const nextColumns = columnsByBoard.get(boardId) ?? [];
                        setDraft({
                          ...draft,
                          boardId,
                          category: nextColumns[0]?.columnName ?? draft.category,
                        });
                      }}
                    >
                      {boards.map((board) => (
                        <MenuItem key={board.id} value={board.id}>
                          {board.name}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                  <FormControl fullWidth>
                    <InputLabel>Column</InputLabel>
                    <Select inputProps={{ 'aria-label': 'Column' }} disabled={metadataControlsDisabled} label="Column" value={columnSelectValue} onChange={(event) => setDraft({ ...draft, category: event.target.value })}>
                      {columns.map((column) => (
                        <MenuItem key={column.id} value={column.columnName}>
                          {column.columnName}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                </Stack>}
                <FormControl>
                  <InputLabel>Priority</InputLabel>
                  <Select
                    label="Priority"
                    inputProps={{ 'aria-label': 'Priority' }}
                    value={draft.priority ?? draft.colorKey ?? 'None'}
                    onChange={(event) => setDraft({ ...draft, colorKey: event.target.value, priority: event.target.value })}
                  >
                    {priorities.map((priority) => (
                      <MenuItem key={priority} value={priority}>
                        {formatPriorityLabel(priority)}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Stack>

              <Stack component="section" className="task-editor-section" spacing={1.5} id={`${sectionId}-schedule`} tabIndex={-1} aria-labelledby={`${sectionId}-schedule-heading`}>
                <Typography component="h3" variant="h2" id={`${sectionId}-schedule-heading`}><CalendarClock aria-hidden="true" size={17} />Schedule</Typography>
                <Box className="task-editor-due-grid">
                  <TextField
                    className="task-editor-due-field"
                    helperText={overdueMessage ? (
                      <span className="task-editor-overdue" role="status">
                        <Clock aria-hidden="true" size={14} />
                        <span>{overdueMessage}</span>
                      </span>
                    ) : undefined}
                    fullWidth
                    label="Due"
                    onChange={(event) => {
                      const dueAt = isDueAllDay ? toApiDateOnlyValue(event.target.value) : toApiDateValue(event.target.value);
                      setDraft({
                        ...draft,
                        dueAt,
                        ...(dueAt
                          ? {}
                          : {
                            reminderOffsetMinutes: NO_REMINDER_OFFSET,
                            reminderTime: reminderLabelForOffset(NO_REMINDER_OFFSET),
                          }),
                      });
                    }}
                    slotProps={{ inputLabel: { shrink: true } }}
                    type={isDueAllDay ? 'date' : 'datetime-local'}
                    value={isDueAllDay ? toDateInputDate(draft.dueAt) : toInputDate(draft.dueAt)}
                  />
                  <FormControlLabel
                    className="task-editor-all-day-toggle"
                    control={(
                      <Checkbox
                        checked={isDueAllDay}
                        onChange={(event) => {
                          const nextIsAllDay = event.target.checked;
                          const localToday = toInputDate(new Date().toISOString()).slice(0, 10);
                          const dateValue = toDateInputDate(draft.dueAt) || localToday;
                          setIsDueAllDay(nextIsAllDay);
                          setDraft({
                            ...draft,
                            dueAt: nextIsAllDay
                              ? toApiDateOnlyValue(dateValue)
                              : toApiDateValue(`${dateValue}T17:00`),
                          });
                        }}
                      />
                    )}
                    label="All day"
                  />
                  <FormControl className="task-editor-reminder-field" fullWidth disabled={!draft.dueAt}>
                    <InputLabel>Reminder</InputLabel>
                    <Select
                      label="Reminder"
                      inputProps={{ 'aria-label': 'Reminder' }}
                      value={String(reminderOffset)}
                      onChange={(event) => {
                        const offset = Number(event.target.value);
                        setDraft({
                          ...draft,
                          reminderOffsetMinutes: offset,
                          reminderTime: reminderLabelForOffset(offset),
                        });
                      }}
                    >
                      {reminderOptions.map((option) => (
                        <MenuItem key={option.value} value={String(option.value)}>
                          {option.label}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                </Box>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                  <TextField
                    fullWidth
                    label="Start"
                    onChange={(event) => setDraft({ ...draft, startAt: toApiDateValue(event.target.value) })}
                    slotProps={{ inputLabel: { shrink: true } }}
                    type="datetime-local"
                    value={toInputDate(draft.startAt)}
                  />
                  <TextField
                    fullWidth
                    label="End"
                    onChange={(event) => setDraft({ ...draft, endAt: toApiDateValue(event.target.value) })}
                    slotProps={{ inputLabel: { shrink: true } }}
                    type="datetime-local"
                    value={toInputDate(draft.endAt)}
                  />
                </Stack>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                  <FormControl fullWidth>
                    <InputLabel>Repeats</InputLabel>
                    <Select
                      label="Repeats"
                      inputProps={{ 'aria-label': 'Repeats' }}
                      value={draft.recurrenceKind || 'None'}
                      onChange={(event) => setDraft({
                        ...draft,
                        recurrenceKind: event.target.value,
                        recurrenceInterval: draft.recurrenceInterval || 1,
                      })}
                    >
                      {recurrenceKinds.map((kind) => (
                        <MenuItem key={kind} value={kind}>{kind}</MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                  <TextField
                    disabled={(draft.recurrenceKind || 'None') === 'None'}
                    fullWidth
                    label="Every"
                    onChange={(event) => setDraft({ ...draft, recurrenceInterval: Math.max(1, Number(event.target.value || 1)) })}
                    slotProps={{ htmlInput: { min: 1 } }}
                    type="number"
                    value={draft.recurrenceInterval || 1}
                  />
                </Stack>
              </Stack>

              <Stack component="section" className="task-editor-section" spacing={1.5} id={`${sectionId}-description`} tabIndex={-1} aria-labelledby={`${sectionId}-description-heading`}>
                <Typography component="h3" variant="h2" id={`${sectionId}-description-heading`}><FileText aria-hidden="true" size={17} />Description & tags</Typography>
                <TextField
                  label="Description"
                  minRows={4}
                  multiline
                  value={draft.description ?? ''}
                  onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                />
                <TagEditor
                  api={api}
                  workspaceId={workspaceId}
                  catalog={tagCatalog}
                  onChange={(tags) => setDraft({ ...draft, tags })}
                  onDeleteTag={onDeleteTag}
                  onSaveTag={onSaveTag}
                  value={draft.tags ?? ''}
                />
              </Stack>

              <Stack component="section" id={`${sectionId}-steps`} tabIndex={-1} aria-labelledby={`${sectionId}-steps-heading`} className="task-editor-steps task-editor-section" spacing={1}>
                <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', position: 'relative' }}>
                  <Typography component="h3" variant="h2" id={`${sectionId}-steps-heading`}><ListChecks aria-hidden="true" size={17} />Steps</Typography>
                  <Chip icon={<CheckSquare size={14} />} label={stepProgress} size="small" />
                  {stepsLoading && <LinearProgress aria-label="Loading steps" sx={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 2 }} />}
                </Stack>
                {(stepsError || stepLocalError) && <Alert severity="error">{stepLocalError || stepsError}</Alert>}
                {!stepsAccessDenied && [...stepEdits.unavailable].map(id => {
                  const entry = editedSteps.current.get(id);
                  if (!entry) return null;
                  return <Alert severity="warning" key={id}>
                    Could not verify “{entry.title}”. Discarding this local edit will not delete a saved step.
                    <Button disabled={stepWritesDisabled || retryingSteps || stepEdits.pending.has(id)} onClick={() => {
                      if (stepOwner.current !== stepScope || stepEdits.pending.has(id) || !stepEdits.unavailable.has(id)) return;
                      forgetRemovedStep(id);
                      const saved = steps.find(step => step.id === id);
                      setStepDrafts(rows => rows.flatMap(row => row.id !== id ? [row] : saved ? [saved] : []));
                      setStepLocalError(editedSteps.current.size ? 'Review your other unsaved steps.' : '');
                    }}>Discard local edit</Button>
                  </Alert>;
                })}
                {[...stepEdits.conflicts].map(([id, currentTitle]) => <Alert severity="warning" key={id}>
                  Current saved title: “{currentTitle}”. Your title draft is retained.
                  <Button disabled={stepWritesDisabled} onClick={async () => {
                    const entry = editedSteps.current.get(id);
                    if (entry) await persistStep(entry, { kind: 'title', expectedTitle: currentTitle });
                  }}>Save my title instead</Button>
                  <Button disabled={stepWritesDisabled} onClick={() => {
                    if (stepEdits.pending.has(id)) return;
                    stepEdits.conflicts.delete(id);
                    stepEdits.titles.delete(id);
                    stepEdits.failed.delete(id);
                    editedSteps.current.delete(id);
                    setStepDrafts(rows => rows.map(item => item.id === id ? { ...item, title: currentTitle } : item));
                    setStepLocalError('');
                  }}>Use current title</Button>
                </Alert>)}
                {(retryingSteps || (stepLocalError && editedSteps.current.size > 0)) && <Button
                  disabled={stepWritesDisabled || retryingSteps} aria-busy={retryingSteps} onClick={async () => {
                  setRetryOwner(stepScope);
                  try {
                    for (const [id, entry] of [...editedSteps.current]) {
                      // Retry only the exact edits the user chose, never a newer draft.
                      if (entry === editedSteps.current.get(id) && !stepEdits.conflicts.has(id))
                        await persistStep(entry, stepEdits.failed.get(id));
                    }
                    if (stepOwner.current === stepScope && editedSteps.current.size)
                      setStepLocalError(message => message || 'Review your remaining unsaved steps.');
                  } finally {
                    setRetryOwner(owner => owner === stepScope ? undefined : owner);
                  }
                }}>Retry unsaved steps</Button>}
                <Stack className="task-editor-step-list" spacing={0.75}
                  role="group" aria-label="Checklist steps" aria-busy={stepsLoading} tabIndex={onLoadMoreSteps ? 0 : undefined}
                  sx={onLoadMoreSteps ? { maxHeight: 320, overflowY: 'auto', overflowAnchor: 'none', overscrollBehaviorY: 'contain' } : undefined}
                  onWheel={() => { stepInputVersion.current++; }} onKeyDown={() => { stepInputVersion.current++; }}
                  onPointerDown={() => { stepInputVersion.current++; }} onTouchMove={() => { stepInputVersion.current++; }}>
                  {canLoadPreviousSteps && onLoadPreviousSteps && <ScrollContinuation state={{ hasMore: canLoadPreviousSteps, loading: stepsLoading }}
                    label="earlier steps" reverse silentLoading disabled={Boolean(stepsError) || stepsRefreshRequired || stepsCoolingDown}
                    more={onLoadPreviousSteps} />}
                  <Stack ref={stepSection} spacing={0.75}>
                  {visibleStepDrafts.map((step) => (
                    <TaskChecklistRow key={`${step.id}-${step.position}`} step={step} disabled={stepWritesDisabled}
                      uncertain={uncertainSteps.includes(step)} verifying={stepEdits.uncertain.has(step.id)} actions={stepRowActions} />
                  ))}
                  </Stack>
                  {onLoadMoreSteps && <ScrollContinuation state={{ hasMore: canLoadMoreSteps, loading: stepsLoading,
                    error: stepsError, refreshRequired: stepsRefreshRequired, retryAt: stepsRetryAt }} label="steps" silentLoading
                    more={() => onLoadMoreSteps(readViewportAnchor(stepSection.current, 'data-step-id'))} />}
                </Stack>
                {!staleCounts && stepTotalCount != null && <Typography variant="caption">{steps.length} of {stepTotalCount} saved steps loaded</Typography>}
                {(canLoadPreviousSteps || canLoadMoreSteps) && <Stack direction="row" spacing={1}>
                  {canLoadPreviousSteps && onLoadPreviousSteps && <Button disabled={stepsLoading || stepsCoolingDown || Boolean(stepsError) || stepsRefreshRequired}
                    onClick={onLoadPreviousSteps}>Earlier steps</Button>}
                  {canLoadMoreSteps && onLoadMoreSteps && <Button disabled={stepsLoading || stepsCoolingDown || Boolean(stepsError) || stepsRefreshRequired}
                    onClick={() => onLoadMoreSteps(readViewportAnchor(stepSection.current, 'data-step-id'))}>More steps</Button>}
                </Stack>}
                <Box className="task-editor-step-add">
                  <TextField
                    disabled={isBusy}
                    fullWidth
                    inputRef={newStepInput}
                    onChange={(event) => setNewStepTitle(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' || event.defaultPrevented || event.repeat
                        || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
                        || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;

                      event.preventDefault();
                      addStep();
                    }}
                    placeholder="New step"
                    size="small"
                    slotProps={{ htmlInput: { 'aria-label': 'New step', 'aria-describedby': `${sectionId}-step-hint` } }}
                    value={newStepTitle}
                  />
                  <Button disabled={!canAddStep} onClick={addStep} variant="outlined">
                    Add
                  </Button>
                </Box>
                <Typography id={`${sectionId}-step-hint`} variant="caption" color="text.secondary">
                  Press Enter or choose Add. New steps are saved with the task.
                </Typography>
              </Stack>

              <Stack component="section" id={`${sectionId}-attachments`} tabIndex={-1} aria-labelledby={`${sectionId}-attachments-heading`} className="task-editor-attachments task-editor-section" spacing={1}>
                <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', position: 'relative' }}>
                  <Typography component="h3" variant="h2" id={`${sectionId}-attachments-heading`}><Paperclip aria-hidden="true" size={17} />Attachments</Typography>
                  <Chip label={visibleAttachmentCount} size="small" />
                  {isAttachmentsLoading && <LinearProgress aria-label="Loading attachments" sx={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 2 }} />}
                </Stack>
                <input
                  multiple
                  onChange={(event) => void uploadFiles(event.target.files ?? [])}
                  ref={attachmentInputRef}
                  style={{ display: 'none' }}
                  type="file"
                />
                {showAsNew ? (
                  <Alert severity="info">Save the task before adding attachments.</Alert>
                ) : attachmentDisabledReason ? (
                  <Alert severity="info">{attachmentDisabledReason}</Alert>
                ) : attachmentError ? (
                  <Alert severity="warning">{attachmentError}</Alert>
                ) : null}
                <Box
                  className={`task-attachment-dropzone${isAttachmentDropActive ? ' active' : ''}${!canAddAttachments ? ' disabled' : ''}`}
                  aria-disabled={!canAddAttachments}
                  onClick={() => canAddAttachments && attachmentInputRef.current?.click()}
                  onDragEnter={(event) => {
                    event.preventDefault();
                    if (canAddAttachments) {
                      setIsAttachmentDropActive(true);
                    }
                  }}
                  onDragLeave={(event) => {
                    event.preventDefault();
                    setIsAttachmentDropActive(false);
                  }}
                  onDragOver={(event) => {
                    if (canAddAttachments) {
                      event.preventDefault();
                    }
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    setIsAttachmentDropActive(false);
                    void uploadFiles(event.dataTransfer.files);
                  }}
                  onKeyDown={(event) => {
                    if (!canAddAttachments || (event.key !== 'Enter' && event.key !== ' ')) {
                      return;
                    }

                    event.preventDefault();
                    attachmentInputRef.current?.click();
                  }}
                  role="button"
                  tabIndex={canAddAttachments ? 0 : -1}
                >
                  <UploadCloud size={18} />
                  <span>{uploadLabel}</span>
                </Box>
                {uploadSummary ? (
                  <Typography color="text.secondary" variant="body2">{uploadSummary}</Typography>
                ) : null}
                {isAttachmentsLoading && attachments.length === 0 && attachmentUploadItems.length === 0 && attachmentReceipts.length === 0 ? (
                  <Box role="status" aria-label="Loading attachments"><Skeleton animation={false} height={48} /><Typography color="text.secondary" variant="body2">Loading attachments...</Typography></Box>
                ) : attachments.length === 0 && attachmentUploadItems.length === 0 && attachmentReceipts.length === 0 && !attachmentError ? (
                  <Typography color="text.secondary" variant="body2">No attachments yet.</Typography>
                ) : (
                  <Stack spacing={0.75}>
                    {attachmentUploadItems.map((upload) => {
                      const canCancel = upload.status === 'queued' || upload.status === 'uploading' || upload.status === 'verifying';
                      const canRetry = upload.status === 'failed' || upload.status === 'canceled';
                      return (
                        <Box className={`task-attachment-row task-attachment-upload-row ${upload.status}`} key={upload.id}>
                          <UploadCloud size={18} />
                          <Box className="task-attachment-main">
                            <Typography title={upload.fileName}>{upload.fileName}</Typography>
                            <span title={upload.errorMessage || undefined}>
                              {formatFileSize(upload.sizeBytes)} &middot; {formatUploadStatus(upload)}
                            </span>
                            <LinearProgress
                              className="task-attachment-progress"
                              color={upload.status === 'failed' || upload.status === 'canceled' ? 'inherit' : 'primary'}
                              value={upload.status === 'queued' ? 0 : upload.progressPercent}
                              variant="determinate"
                            />
                          </Box>
                          {canCancel ? (
                            <IconButton disabled={isBusy || isAttachmentsLoading} onClick={() => onCancelAttachmentUpload(upload)} size="small" title="Cancel upload">
                              <X size={16} />
                            </IconButton>
                          ) : canRetry ? (
                            <IconButton disabled={isBusy || isAttachmentsLoading} onClick={() => onRetryAttachmentUpload(upload)} size="small" title="Retry upload">
                              <RefreshCcw size={16} />
                            </IconButton>
                          ) : (
                            <span />
                          )}
                          <IconButton
                            color={upload.status === 'failed' || upload.status === 'canceled' ? 'error' : 'default'}
                            disabled={isAttachmentsLoading || (isBusy && canCancel)}
                            onClick={() => onRemoveAttachmentUpload(upload)}
                            size="small"
                            title="Remove upload row"
                          >
                            <Trash2 size={16} />
                          </IconButton>
                        </Box>
                      );
                    })}
                    {attachmentReceipts.length > 0 && <Stack spacing={0.75} role="group" aria-label="Recently uploaded attachments">
                      {attachmentReceipts.map(attachment => attachmentRow(attachment, true))}
                    </Stack>}
                    <Stack className="task-attachment-list" spacing={0.75} role="group" aria-label="Saved attachments"
                      aria-busy={isAttachmentsLoading} tabIndex={onLoadMoreAttachments ? 0 : undefined}
                      sx={onLoadMoreAttachments ? { maxHeight: 320, overflowY: 'auto', overflowAnchor: 'none', overscrollBehaviorY: 'contain' } : undefined}
                      onWheel={() => { attachmentInputVersion.current++; }} onKeyDown={() => { attachmentInputVersion.current++; }}
                      onPointerDown={() => { attachmentInputVersion.current++; }} onTouchMove={() => { attachmentInputVersion.current++; }}>
                      {canLoadPreviousAttachments && onLoadPreviousAttachments && <ScrollContinuation reverse silentLoading label="earlier attachments"
                        state={{ hasMore: true, loading: isAttachmentsLoading }} more={onLoadPreviousAttachments}
                        disabled={Boolean(attachmentError) || attachmentsRefreshRequired || attachmentsCoolingDown} />}
                      <Stack ref={attachmentSection} spacing={0.75}>{attachments.map(attachment => attachmentRow(attachment))}</Stack>
                      {onLoadMoreAttachments && <ScrollContinuation silentLoading label="attachments"
                        state={{ hasMore: canLoadMoreAttachments, loading: isAttachmentsLoading, error: attachmentError,
                          refreshRequired: attachmentsRefreshRequired, retryAt: attachmentsRetryAt }}
                        more={() => onLoadMoreAttachments(readViewportAnchor(attachmentSection.current, 'data-attachment-id'))} />}
                    </Stack>
                  </Stack>
                )}
              </Stack>

              {attachmentTotalCount !== undefined && attachmentTotalCount !== null && <Typography role="status" variant="body2">
                {attachments.length} of {attachmentTotalCount} attachments loaded
              </Typography>}
              {(canLoadPreviousAttachments || canLoadMoreAttachments) && <Stack direction="row" spacing={1}>
                {canLoadPreviousAttachments && onLoadPreviousAttachments && <Button disabled={isAttachmentsLoading || isBusy || attachmentsCoolingDown || Boolean(attachmentError) || attachmentsRefreshRequired}
                  onClick={onLoadPreviousAttachments}>Earlier attachments</Button>}
                {canLoadMoreAttachments && onLoadMoreAttachments && <Button disabled={isAttachmentsLoading || isBusy || attachmentsCoolingDown || Boolean(attachmentError) || attachmentsRefreshRequired}
                  onClick={() => onLoadMoreAttachments(readViewportAnchor(attachmentSection.current, 'data-attachment-id'))}>More attachments</Button>}
              </Stack>}

              {!showAsNew && (api || taskLists.length > 0) ? (
                <Stack component="section" className="task-editor-section" spacing={1} id={`${sectionId}-copy`} tabIndex={-1}
                  aria-labelledby={!api || copyListCount !== 0 ? `${sectionId}-copy-heading` : undefined}>
                  {(!api || copyListCount !== 0) && <Typography component="h3" variant="h2" id={`${sectionId}-copy-heading`}><ListPlus aria-hidden="true" size={17} />Copy to list</Typography>}
                  {api && workspaceId ? <TaskCopyDestination key={`${workspaceId}:${draft.id}`} api={api} workspaceId={workspaceId}
                    disabled={isBusy || metadataControlsDisabled} onCopy={listId => void onCopyToList(draft, listId)} onCount={setCopyListCount} /> :
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                    <FormControl fullWidth size="small">
                      <InputLabel>List</InputLabel>
                      <Select inputProps={{ 'aria-label': 'List' }} disabled={metadataControlsDisabled} label="List" value={targetListId || ''} onChange={(event) => setTargetListId(Number(event.target.value))}>
                        {taskLists.map((list) => (
                          <MenuItem key={list.id} value={list.id}>
                            {list.name}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                    <Button
                      disabled={isBusy || metadataControlsDisabled || !targetListId}
                      onClick={() => targetListId && onCopyToList(draft, targetListId)}
                      startIcon={<ListPlus size={16} />}
                      variant="outlined"
                    >
                      Copy
                    </Button>
                  </Stack>}
                </Stack>
              ) : null}

              <Stack
                component="section"
                id={`${sectionId}-activity`}
                tabIndex={-1}
                aria-labelledby={`${sectionId}-activity-heading`}
                className="task-editor-activity task-editor-section"
                spacing={1.1}
              >
                <Typography component="h3" variant="h2" id={`${sectionId}-activity-heading`}><MessageSquareText aria-hidden="true" size={17} />Activity</Typography>
                {showAsNew ? (
                  <Alert severity="info">Save the task before posting activity.</Alert>
                ) : activityError ? (
                  <Alert severity="warning">{activityError}</Alert>
                ) : activityLocalError ? (
                  <Alert severity="warning">{activityLocalError}</Alert>
                ) : null}
                <TextField
                  disabled={!draft.id || activityWritesDisabled || isActivityLoading}
                  minRows={3}
                  multiline
                  onChange={(event) => {
                    activityIntent.current++;
                    setActivityDraft(event.target.value);
                  }}
                  slotProps={{ htmlInput: { 'aria-label': 'Activity update' } }}
                  placeholder="Post a status update or comment"
                  value={activityDraft}
                />
                <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end' }}>
                  {editingActivityId ? (
                    <Button
                      disabled={isBusy || isActivityBusy}
                      onClick={() => {
                        activityIntent.current++;
                        setEditingActivityId(null);
                        setActivityDraft('');
                        setActivityLocalError('');
                      }}
                      variant="outlined"
                    >
                      Cancel edit
                    </Button>
                  ) : null}
                  <Button
                    disabled={!draft.id || activityWritesDisabled || isActivityLoading || isActivityBusy}
                    onClick={() => void submitActivity()}
                    variant="outlined"
                  >
                    {activitySubmitText}
                  </Button>
                </Stack>
                {isActivityLoading && activityEntries.length > 0 &&
                  <Typography role="status" color="text.secondary" variant="body2">
                    Refreshing activity...
                  </Typography>}
                {isActivityLoading && activityEntries.length === 0 && activityReceipts.length === 0 ? (
                  <Box role="status" aria-label="Loading activity">
                    <Skeleton animation={false} height={48} />
                    <Typography color="text.secondary" variant="body2">Loading activity...</Typography>
                  </Box>
                ) : activityEntries.length === 0 && activityReceipts.length === 0 ? (
                  activityReady && !activityError && !activityAccessDenied
                    ? <Typography color="text.secondary" variant="body2">No activity yet.</Typography> : null
                ) : (
                  <Stack spacing={0.9}>
                    {activityReceipts.length > 0 &&
                      <Stack role="group" aria-label="Recently saved activity" spacing={0.9}>
                        {activityReceipts.map(entry => activityRow(entry, true))}
                      </Stack>}
                    <Stack
                      className="task-activity-scroll"
                      role="group"
                      aria-label="Saved activity"
                      aria-busy={isActivityLoading}
                      tabIndex={onLoadMoreActivity ? 0 : undefined}
                      spacing={0.9}
                      sx={onLoadMoreActivity ? {
                        maxHeight: 320,
                        overflowY: 'auto',
                        overflowAnchor: 'none',
                        overscrollBehaviorY: 'contain'
                      } : undefined}
                    >
                      {canLoadPreviousActivity && onLoadPreviousActivity &&
                        <ScrollContinuation
                          reverse
                          silentLoading
                          label="newer activity"
                          state={{ hasMore: true, loading: isActivityLoading }}
                          more={onLoadPreviousActivity}
                          disabled={Boolean(activityError) || activityRefreshRequired || activityCoolingDown}
                        />}
                      <Stack ref={activitySection} className="task-activity-feed" spacing={0.9}>
                        {activityEntries.map(entry => activityRow(entry))}
                      </Stack>
                      {onLoadMoreActivity &&
                        <ScrollContinuation
                          silentLoading
                          label="activity"
                          state={{
                            hasMore: canLoadMoreActivity,
                            loading: isActivityLoading,
                            error: activityError,
                            refreshRequired: activityRefreshRequired,
                            retryAt: activityRetryAt
                          }}
                          more={() => onLoadMoreActivity(readViewportAnchor(activitySection.current, 'data-activity-id'))}
                        />}
                    </Stack>
                  </Stack>
                )}
                {activityTotalCount != null &&
                  <Typography role="status" variant="caption">
                    {activityEntries.length} of {activityTotalCount} activity updates loaded
                  </Typography>}
                {canLoadPreviousActivity && onLoadPreviousActivity &&
                  <Button
                    disabled={isActivityLoading || isActivityBusy || activityCoolingDown || Boolean(activityError) || activityRefreshRequired}
                    onClick={onLoadPreviousActivity}
                  >
                    Load newer activity
                  </Button>}
                {((canLoadMoreActivity && !activityError && !activityRefreshRequired)
                  || (!activityEntries.length && !activityReceipts.length && (activityError || activityRefreshRequired)))
                  && onLoadMoreActivity &&
                  <Button
                    disabled={isActivityLoading || isActivityBusy || activityCoolingDown}
                    onClick={() => onLoadMoreActivity(readViewportAnchor(activitySection.current, 'data-activity-id'))}
                  >
                    {activityRefreshRequired ? 'Refresh activity' : activityError ? 'Retry activity' : 'Load older activity'}
                  </Button>}
              </Stack>
            </Stack>

            <Box className={showAsNew ? 'task-editor-footer new-task' : 'task-editor-footer'}>
              <Button className="task-editor-save-action" disabled={isBusy || retryingSteps} onClick={save} variant="contained">
                {isSaving ? 'Saving…' : 'Save'}
              </Button>
              <Box className="task-editor-secondary-actions">
                <Button disabled={isBusy} onClick={onClose} variant="outlined">
                  Cancel
                </Button>
                {!showAsNew ? (
                  <>
                    <Button
                      disabled={isBusy}
                      onClick={() => onArchive(draft)}
                      startIcon={draft.isArchived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
                      variant="outlined"
                    >
                      {draft.isArchived ? 'Unarchive' : 'Archive'}
                    </Button>
                    <IconButton
                      className="task-editor-delete-action"
                      color="error"
                      disabled={isBusy}
                      onClick={() => setIsDeleteConfirmOpen(true)}
                      aria-label="Delete task"
                      title="Delete task"
                    >
                      <Trash2 size={18} />
                    </IconButton>
                  </>
                ) : null}
              </Box>
            </Box>
          </Box>
        ) : null}
      </Drawer>
      <Dialog
        fullWidth
        maxWidth="xs"
        onClose={() => {
          if (!attachmentPendingDelete || attachmentBusyId !== attachmentPendingDelete.id) {
            setAttachmentPendingDelete(null);
          }
        }}
        open={Boolean(attachmentPendingDelete)}
      >
        <DialogTitle>Delete attachment?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            This removes "{attachmentPendingDelete?.originalFileName || attachmentPendingDelete?.fileName || 'this attachment'}" from this task.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button
            disabled={isBusy || Boolean(attachmentPendingDelete && attachmentBusyId === attachmentPendingDelete.id)}
            onClick={() => setAttachmentPendingDelete(null)}
          >
            Cancel
          </Button>
          <Button
            color="error"
            disabled={attachmentWritesDisabled || isAttachmentsLoading || Boolean(attachmentPendingDelete && attachmentBusyId === attachmentPendingDelete.id)}
            onClick={async () => {
              if (!attachmentPendingDelete) {
                return;
              }

              const attachment = attachmentPendingDelete;
              const owner = attachmentScope;
              if (attachmentOwner.current !== owner || attachmentWritesDisabled) return;
              await onDeleteAttachment(attachment, readViewportAnchor(attachmentSection.current, 'data-attachment-id', attachment.id));
              if (attachmentOwner.current === owner) setAttachmentPendingDelete(null);
            }}
            variant="contained"
          >
            Delete
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog
        fullWidth
        maxWidth="xs"
        onClose={() => setIsDeleteConfirmOpen(false)}
        open={isDeleteConfirmOpen}
        slotProps={{ paper: { className: 'task-delete-dialog' } }}
      >
        <DialogTitle>Delete task?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Delete "{draft?.title || 'Untitled task'}"? This cannot be undone.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button disabled={isBusy} onClick={() => setIsDeleteConfirmOpen(false)}>
            Cancel
          </Button>
          <Button color="error" disabled={isBusy} onClick={() => void confirmDelete()} variant="contained">
            Delete task
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

function formatAttachmentType(contentType: string | undefined, fileName: string) {
  const extension = fileName.includes('.') ? fileName.split('.').pop()?.toLowerCase() ?? '' : '';
  const extensionLabels: Record<string, string> = {
    csv: 'CSV',
    doc: 'DOC',
    docx: 'DOCX',
    gif: 'GIF image',
    jpeg: 'JPEG image',
    jpg: 'JPEG image',
    pdf: 'PDF',
    png: 'PNG image',
    ppt: 'PPT',
    pptx: 'PPTX',
    txt: 'Text',
    webp: 'WEBP image',
    xls: 'XLS',
    xlsx: 'XLSX',
    zip: 'ZIP'
  };

  if (extensionLabels[extension]) {
    return extensionLabels[extension];
  }

  const normalized = (contentType ?? '').toLowerCase();
  const contentTypeLabels: Record<string, string> = {
    'application/pdf': 'PDF',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PPTX',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'XLSX',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'DOCX',
    'image/gif': 'GIF image',
    'image/jpeg': 'JPEG image',
    'image/png': 'PNG image',
    'image/webp': 'WEBP image',
    'text/csv': 'CSV',
    'text/plain': 'Text'
  };

  if (contentTypeLabels[normalized]) {
    return contentTypeLabels[normalized];
  }

  if (!normalized) {
    return 'File';
  }

  const slashIndex = normalized.indexOf('/');
  return slashIndex >= 0 ? normalized.slice(slashIndex + 1).toUpperCase() : normalized.toUpperCase();
}

function normalizeReminderOffset(task: TaskDto | null) {
  if (!task?.dueAt) {
    return NO_REMINDER_OFFSET;
  }

  if (typeof task.reminderOffsetMinutes === 'number') {
    return task.reminderOffsetMinutes;
  }

  const matchedOption = reminderOptions.find((option) => option.label === task.reminderTime);
  return matchedOption?.value ?? NO_REMINDER_OFFSET;
}

function reminderLabelForOffset(offset: number) {
  return reminderOptions.find((option) => option.value === offset)?.label ?? 'None';
}

function formatActivityDate(value: string) {
  if (!value) {
    return '';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function formatUploadStatus(upload: AttachmentUploadItem) {
  if (upload.errorMessage && (upload.status === 'failed' || upload.status === 'canceled')) {
    return upload.errorMessage;
  }

  switch (upload.status) {
    case 'queued':
      return 'Queued';
    case 'uploading':
      return `Uploading ${upload.progressPercent}%`;
    case 'verifying':
      return 'Verifying';
    case 'complete':
      return 'Complete';
    case 'canceled':
      return 'Canceled';
    case 'failed':
      return 'Failed';
    default:
      return upload.status;
  }
}

function formatFileSize(sizeBytes: number) {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return '0 B';
  }

  const units = ['B', 'KB', 'MB', 'GB'];
  let value = sizeBytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex++;
  }

  return `${value >= 10 || unitIndex === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`;
}
