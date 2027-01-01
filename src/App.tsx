import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { useMsal } from '@azure/msal-react';
import { useLocation, useNavigate } from 'react-router';
import { Bot, CalendarDays, CalendarClock, ChevronDown, ChevronsLeft, ChevronsRight, Columns3, CreditCard, Folder, Home, Layers3, ListChecks, ListFilter, LogOut, Moon, Sun, UserRound } from 'lucide-react';
import { jumpToSection } from './features/shared/sectionNavigation';
import { Alert, Box, Button, Chip, CssBaseline, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Drawer, Snackbar, ThemeProvider, Tooltip, Typography, useMediaQuery } from '@mui/material';
import { createAppTheme } from './appTheme';
import type { ThemeMode } from './app/themeTypes';
import { apiScope, msalPopupRedirectUri } from './security/msalConfig';
import { BrowserSessionAuthProvider, KanbanApi, KanbanApiAuthError, KanbanApiError, LocalDevKanbanApiAuthProvider, apiBaseUrl, isLocalDevAuthMode, localDevUserName } from './services/kanbanApi';
import type { BrowserAuthSession, KanbanAuthUser } from './services/kanbanApi';
import { browserSessionController } from './features/auth/browserSessionController';
import { useDeletionRecovery } from './features/account/useDeletionRecovery';
import { DeletionRecoveryNotice } from './features/account/DeletionRecoveryNotice';
import type { AppAnnouncementDto, BillingPlan, BoardDto, ColumnDto, MoveTaskRequestDto, MoveTaskResultDto, TaskActivityEntryDto, TaskDto, TaskListDto, TaskStepDto, TaskTagDto, WorkspaceDto } from './models/kanban';
import { TaskDrawer } from './components/TaskDrawer';
import { BillingLimitDialog } from './components/BillingLimitDialog';
import { AppAnnouncementBanner } from './components/AppAnnouncementBanner';
import { AccountPage } from './features/account/AccountPage';
import { taskActivityChangedEventName, type TaskActivityChangedEventDetail } from './features/assistant/aiActivityEvents';
import {
  buildCheckoutReturnUrls,
  billingCatalogIncompleteMessage,
  hasWorkspaceAccess,
  isUnmeteredServer,
  isSubscriptionPlan,
  sortedCreditTopUpPlans,
} from './features/billing/billingUi';
import { isServerCreditPack, serverWorkspaceOffer } from './features/billing/independentCatalog';
import { accountCheckoutPending, capturePendingStripeCheckout, clearPendingStripeCheckout, readPendingStripeCheckout } from './features/billing/billingCheckoutReturn';
import type { BillingSnapshot } from './features/billing/billingUi';
import { AiPage } from './features/assistant/AiPage';
import { formatSessionSignInLabel } from './security/sessionPresentation';
import { SignInPage } from './features/auth/SignInPage';
import { McpConnectPage } from './features/auth/McpConnectPage';
import { hasActiveMcpContinuation } from './features/auth/mcpContinuation';
import { useMcpContinuation } from './features/auth/useMcpContinuation';
import { googleIdentityErrorMessage } from './features/auth/googleIdentityErrors';
import { BoardPage } from './features/boards/BoardPage';
import { useBoardSelection } from './features/boards/useBoardSelection';
import { TaskLinkNotice } from './features/boards/TaskLinkNotice';
import { describeTaskLinkFailure, unavailableTaskWorkspace } from './features/boards/taskLinkFailure';
import type { TaskLinkFailure } from './features/boards/taskLinkFailure';
import { HomePage } from './features/home/HomePage';
import { ListsPage } from './features/lists/ListsPage';
import { MicrosoftTodoPage } from './features/microsoftTodo/MicrosoftTodoPage';
import { OverviewPage } from './features/overview/OverviewPage';
import { SchedulerPage } from './features/scheduler/SchedulerPage';
import { TaskCalendarPage } from './features/calendar/TaskCalendarPage';
import { attachmentFileLimit } from './utils/attachments';
import { useTaskAttachments } from './hooks/useTaskAttachments';
import { useTaskSteps } from './hooks/useTaskSteps';
import { useTaskActivity } from './hooks/useTaskActivity';
import { saveTaskChecklist, type TaskSaveProgress } from './services/saveTaskChecklist';
import type { ViewportAnchor } from './features/shared/viewportAnchor';
import { WorkspaceEditorDialog } from './features/workspaces/WorkspaceEditorDialog';
import { WorkspaceSwitcherPopover } from './features/workspaces/WorkspaceSwitcherPopover';
import { WorkspacesPage } from './features/workspaces/WorkspacesPage';
import { loadWorkspaceWindow } from './features/workspaces/workspaceBootstrap';
import { loadWorkspaceDataSeed } from './features/workspaces/workspaceDataBootstrap';
import type { TagMutationAdmission } from './models/tagPaging';
import { TagColorsProvider } from './features/tags/TagColors';
import { saveWorkspaceEdit, WorkspaceCreateUncertainError } from './features/workspaces/saveWorkspaceEdit';
import { browserIdentityKey, canUseProvider, env, independent } from './config/env';
import { parseTaskDeepLink } from './utils/navigationTargets';

type Page = 'home' | 'workspaces' | 'boards' | 'lists' | 'overview' | 'calendar' | 'scheduler' | 'microsoft-todo' | 'ai' | 'account';
type BillingUiState = 'loading' | 'auth_required' | 'disabled' | 'required' | 'active' | 'past_due' | 'unavailable';
type BillingDeniedState = { billingState?: string; feature?: string; managementMode?: string; message: string; provider?: string } | null;
type ListItemOpenTarget = { itemId: number; listId: number; requestId: number };
type WorkspaceDialogMode = 'create' | 'edit';
type TaskArchiveNotice = { kind: 'archived' | 'restored'; task: TaskDto; workspaceId: number };
type DrawerWorkspaceData = {
  boards: BoardDto[];
  columnsByBoard: Map<number, ColumnDto[]>;
  error: string;
  isLoading: boolean;
  tagCatalog: TaskTagDto[];
  taskLists: TaskListDto[];
  workspaceId: number;
  workspaceName: string;
};

const appleAuthCodeExchanges = new Map<string, Promise<BrowserAuthSession>>();
const pendingAppleIdentityUnlinkKey = browserIdentityKey('kanban-tasker:apple-identity-unlink:v1');
const navItems: Array<{ icon: ReactNode; key: Page; label: string }> = [
  { icon: <Home size={20} />, key: 'home', label: 'Home' },
  { icon: <Folder size={20} />, key: 'workspaces', label: 'Workspaces' },
  { icon: <Columns3 size={20} />, key: 'boards', label: 'Boards' },
  { icon: <ListChecks size={20} />, key: 'lists', label: 'Lists' },
  { icon: <ListFilter size={20} />, key: 'overview', label: 'Overview' },
  { icon: <CalendarDays size={20} />, key: 'calendar', label: 'Calendar' },
  { icon: <CalendarClock size={20} />, key: 'scheduler', label: 'Scheduler' },
  { icon: <Bot size={20} />, key: 'ai', label: 'AI Assistant' },
  { icon: <UserRound size={20} />, key: 'account', label: 'Account' },
];

export default function App() {
  const { instance, accounts } = useMsal();
  const location = useLocation();
  const navigate = useNavigate();
  const mcpContinuation = useMcpContinuation();
  const page = useMemo(() => pageFromPath(location.pathname), [location.pathname]);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [signInError, setSignInError] = useState('');
  const browserSessionSnapshot = useSyncExternalStore(
    browserSessionController.subscribe,
    browserSessionController.getSnapshot,
    browserSessionController.getSnapshot,
  );
  const kanbanSession = isLocalDevAuthMode ? null : browserSessionSnapshot.session;
  const [isRailExpanded, setIsRailExpanded] = useState(readRailPreference);
  const [isMobileNavigationOpen, setIsMobileNavigationOpen] = useState(false);
  const isCompactNavigation = useMediaQuery('(max-width:900px)');
  const [agendaAllWorkspaces, setAgendaAllWorkspaces] = useState(readAgendaScopePreference);
  const [requestedThemeMode, setRequestedThemeMode] = useState<ThemeMode>(readThemePreference);
  const [appliedThemeMode, setAppliedThemeMode] = useState<ThemeMode>(requestedThemeMode);
  const [isThemeTooltipOpen, setIsThemeTooltipOpen] = useState(false);
  const account = canUseProvider('microsoft') ? instance.getActiveAccount() ?? accounts[0] : null;
  // The cookie check can finish before a returning Microsoft sign-in has
  // exchanged its provider token for a Kanban session.
  const isCompletingMicrosoftSignIn = !kanbanSession && Boolean(account)
    && browserSessionController.hasPendingInteractiveSignIn('microsoft');
  const clearCachedMicrosoftAccounts = useCallback(async () => {
    if (!canUseProvider('microsoft')) return;
    const cachedAccounts = instance.getAllAccounts();
    await Promise.allSettled(cachedAccounts.map((cachedAccount) => instance.clearCache({ account: cachedAccount })));
    instance.setActiveAccount(null);
  }, [instance]);
  const displayAccountName = isLocalDevAuthMode ? localDevUserName : kanbanSession?.user.email || kanbanSession?.user.displayName || '';
  const accountKey = isLocalDevAuthMode ? `local-dev:${localDevUserName}` : kanbanSession ? `kanban:${kanbanSession.user.id}` : '';
  const apiOwnerEpoch = isLocalDevAuthMode ? 0 : browserSessionController.getApiOwnerEpoch();
  const deletionOwnerRef = useRef(accountKey);
  deletionOwnerRef.current = accountKey;
  const accountApi = useMemo(() => {
    if (isLocalDevAuthMode) {
      return new KanbanApi(new LocalDevKanbanApiAuthProvider(), accountKey, () => deletionOwnerRef.current === accountKey);
    }

    return accountKey
      ? new KanbanApi(
        new BrowserSessionAuthProvider(
          browserSessionController.getRequestHeaders.bind(browserSessionController),
          browserSessionController.recover.bind(browserSessionController),
        ),
        accountKey,
        () => browserSessionController.getApiOwnerEpoch() === apiOwnerEpoch &&
          browserSessionController.getSnapshot().session?.user.id === kanbanSession?.user.id,
      )
      : null;
  }, [accountKey, apiOwnerEpoch]);
  // Consent can recover the signed-in account without starting workspace or billing requests.
  const api = mcpContinuation.active ? null : accountApi;
  const apiOwnerRef = useRef(api);
  apiOwnerRef.current = api;

  useEffect(() => {
    if (!isLocalDevAuthMode) {
      void browserSessionController.bootstrap().catch((exception) => {
        if (import.meta.env.DEV) console.info('Browser session bootstrap is temporarily unavailable.', exception);
        if (!browserSessionController.getSnapshot().session) {
          setSignInError(isEnvironmentAccessDenied(exception)
            ? 'This environment is restricted to approved testers.'
            : 'Kanban Tasker could not reach the cloud service. Check your connection and try again.');
        }
      });
    }
  }, []);

  useEffect(() => {
    if (isLocalDevAuthMode || kanbanSession || browserSessionSnapshot.status === 'loading' ||
        !account || !browserSessionController.hasPendingInteractiveSignIn('microsoft')) {
      return;
    }

    let cancelled = false;
    instance.acquireTokenSilent({ account, scopes: [apiScope] })
      .then((token) => browserSessionController.exchangeMicrosoft(token.accessToken))
      .then(() => {
        if (cancelled) {
          return;
        }

        setAuthError('');
      })
      .catch((exception) => {
        if (cancelled) {
          return;
        }

        browserSessionController.clearInteractiveSignIn();
        setSignInError(exception instanceof Error ? exception.message : 'Unable to finish Microsoft sign in.');
      })

    return () => {
      cancelled = true;
    };
  }, [account, browserSessionSnapshot.status, instance, kanbanSession]);

  useEffect(() => {
    const isAuthCallback = location.pathname.startsWith('/auth/callback');
    if (!isAuthCallback && isSigningIn) {
      setIsSigningIn(false);
    }

    if (isLocalDevAuthMode || !isAuthCallback) {
      return;
    }

    if (!canUseProvider('apple')) {
      navigate('/', { replace: true });
      return;
    }
    if (kanbanSession) {
      navigate('/account', { replace: true });
      return;
    }

    const appleAuthError = readAuthCallbackValue(location.search, location.hash, 'appleAuthError');
    if (appleAuthError) {
      browserSessionController.clearInteractiveSignIn();
      const message = readAuthCallbackValue(location.search, location.hash, 'message');
      setSignInError(formatAppleAuthError(appleAuthError, message || ''));
      setIsSigningIn(false);
      navigate('/', { replace: true });
      return;
    }

    const code = readAuthCallbackCode(location.search, location.hash);
    if (!code) {
      browserSessionController.clearInteractiveSignIn();
      setSignInError('Unable to finish Apple sign-in. The callback did not include a login code.');
      navigate('/', { replace: true });
      return;
    }

    let exchange = appleAuthCodeExchanges.get(code);
    if (!exchange) {
      exchange = browserSessionController.exchangeAppleCode(code).finally(() => {
        window.setTimeout(() => appleAuthCodeExchanges.delete(code), 30_000);
      });
      appleAuthCodeExchanges.set(code, exchange);
    }

    let isActive = true;
    setIsSigningIn(true);
    setSignInError('');
    exchange
      .then(() => {
        if (!isActive) {
          return;
        }

        setAuthError('');
        navigate('/account', { replace: true });
      })
      .catch((exception) => {
        if (!isActive) {
          return;
        }

        setSignInError(exception instanceof Error ? exception.message : 'Unable to finish Apple sign-in.');
        navigate('/', { replace: true });
      })
      .finally(() => {
        if (isActive) {
          setIsSigningIn(false);
        }
      });

    return () => {
      isActive = false;
    };
  }, [isSigningIn, kanbanSession, location.hash, location.pathname, location.search, navigate]);
  const [boards, setBoards] = useState<BoardDto[]>([]);
  const [selectedBoardId, setSelectedBoardId] = useState(0);
  const selectedBoardIdRef = useRef(0);
  const boardSelectionRevisionRef = useRef(0);
  const workspaceRequestIdRef = useRef(0);
  const workspaceLoadRef = useRef<Promise<void> | null>(null);
  const workspaceLoadRequestRef = useRef<AbortController | null>(null);
  const workspaceAccountKeyRef = useRef('');
  const workspaceListStartedFor = useRef('');
  const workspaceLoadLoggedRef = useRef(false);
  const taskDeepLinkRequestRef = useRef('');
  const [taskLinkFailure, setTaskLinkFailure] = useState<{ key: string; failure: TaskLinkFailure } | null>(null);
  const [taskLinkAttempt, setTaskLinkAttempt] = useState(0);
  const taskLinkTarget = parseTaskDeepLink(location.pathname, location.search);
  const taskLinkKey = taskLinkTarget ? `${accountKey}:${taskLinkTarget.workspaceId}:${taskLinkTarget.taskId}:${taskLinkAttempt}` : '';
  const currentTaskLinkKeyRef = useRef(taskLinkKey);
  currentTaskLinkKeyRef.current = taskLinkKey;
  const [workspaceListAccountKey, setWorkspaceListAccountKey] = useState('');
  const [workspaceLoadFailure, setWorkspaceLoadFailure] = useState<{ accountKey: string; message: string } | null>(null);
  const taskOpenHandlerRef = useRef<((task: TaskDto, verifiedDetail?: TaskDto) => Promise<unknown>) | null>(null);
  const [hasLoadedWorkspace, setHasLoadedWorkspace] = useState(false);
  const [columnsByBoard, setColumnsByBoard] = useState<Map<number, ColumnDto[]>>(new Map());
  const [tasks, setTasks] = useState<TaskDto[]>([]);
  const [taskLists, setTaskLists] = useState<TaskListDto[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceDto[]>([]);
  const [activeWorkspaceCount, setActiveWorkspaceCount] = useState(0);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState(0);
  const listCopyContextRef = useRef({ api, accountKey, workspaceId: selectedWorkspaceId });
  listCopyContextRef.current = { api, accountKey, workspaceId: selectedWorkspaceId };
  const boardMoveOwnerRef = useRef({ api, accountKey, workspaceId: selectedWorkspaceId });
  if (boardMoveOwnerRef.current.api !== api || boardMoveOwnerRef.current.accountKey !== accountKey
    || boardMoveOwnerRef.current.workspaceId !== selectedWorkspaceId)
    boardMoveOwnerRef.current = { api, accountKey, workspaceId: selectedWorkspaceId };
  const taskDetailRequestRef = useRef<AbortController | null>(null);
  useEffect(() => () => taskDetailRequestRef.current?.abort(), [api, accountKey, selectedWorkspaceId]);
  const [workspaceArchiveTarget, setWorkspaceArchiveTarget] = useState<WorkspaceDto | null>(null);
  const [workspaceDialogError, setWorkspaceDialogError] = useState('');
  const [workspaceSaving, setWorkspaceSaving] = useState(false);
  const [workspaceCreateUncertain, setWorkspaceCreateUncertain] = useState(false);
  const [workspaceSaveNotice, setWorkspaceSaveNotice] = useState('');
  const workspaceSaveInFlight = useRef<symbol | null>(null);
  const workspaceSaveOwner = useRef({ api, accountKey });
  workspaceSaveOwner.current = { api, accountKey };
  useEffect(() => {
    workspaceSaveInFlight.current = null;
    setWorkspaceSaving(false);
    setWorkspaceCreateUncertain(false);
    setWorkspaceDialogError('');
    setWorkspaceSaveNotice('');
    setWorkspaceDialogOpen(false);
    setWorkspaceDialogTarget(null);
    setWorkspaceDraft({ description: '', name: '' });
  }, [api, accountKey]);
  const [workspaceDialogOpen, setWorkspaceDialogOpen] = useState(false);
  const [workspaceDialogMode, setWorkspaceDialogMode] = useState<WorkspaceDialogMode | null>(null);
  const [workspaceDialogTarget, setWorkspaceDialogTarget] = useState<WorkspaceDto | null>(null);
  const [workspaceDraft, setWorkspaceDraft] = useState({ description: '', name: '' });
  const [workspaceMenuAnchor, setWorkspaceMenuAnchor] = useState<HTMLElement | null>(null);
  const [workspaceRevision, setWorkspaceRevision] = useState(0);
  const [taskArchiveNotice, setTaskArchiveNotice] = useState<TaskArchiveNotice | null>(null);
  const [pendingListItemOpen, setPendingListItemOpen] = useState<ListItemOpenTarget | null>(null);
  const [tagCatalog, setTagCatalog] = useState<TaskTagDto[]>([]);
  const [tagRevision, setTagRevision] = useState(0);
  const [billingSnapshot, setBillingSnapshot] = useState<BillingSnapshot>({ entitlements: null, plans: [], status: null, usageSummary: null, aiCredits: null, storageUsage: null });
  const [billingSnapshotApi, setBillingSnapshotApi] = useState<KanbanApi | null>(null);
  const billingReadId = useRef(0);
  const deferredOverview = useRef<KanbanApi | null>(null);
  const [billingError, setBillingError] = useState('');
  const [authError, setAuthError] = useState('');
  const [isBillingLoading, setIsBillingLoading] = useState(false);
  const [billingDenied, setBillingDenied] = useState<BillingDeniedState>(null);
  const [activeAnnouncements, setActiveAnnouncements] = useState<AppAnnouncementDto[]>([]);
  const [announcementStatus, setAnnouncementStatus] = useState('');
  const [selectedTask, setSelectedTask] = useState<TaskDto | null>(null);
  const [, setSelectedSteps] = useState<TaskStepDto[]>([]);
  const [activityError, setActivityError] = useState('');
  const [selectedTaskWorkspaceId, setSelectedTaskWorkspaceId] = useState(0);
  const [drawerWorkspaceData, setDrawerWorkspaceData] = useState<DrawerWorkspaceData | null>(null);
  const [isTaskDrawerOpen, setIsTaskDrawerOpen] = useState(false);
  const [attachmentOwnerSignal, setAttachmentOwnerSignal] = useState<AbortSignal>();
  const [agendaRefreshKey, setAgendaRefreshKey] = useState(0);
  const [workspaceSearch, setWorkspaceSearch] = useState('');
  const handleBillingDenied = useCallback((exception: KanbanApiError) => {
    setBillingDenied({
      billingState: exception.billingState,
      feature: exception.feature,
      managementMode: exception.managementMode,
      message: exception.message || (independent ? 'Your server does not allow this action.' : 'Subscribe to use cloud workspace.'),
      provider: exception.provider,
    });
  }, []);
  const refreshStorageUsage = useCallback(async () => {
    if (!api) {
      return;
    }

    try {
      const storageUsage = await api.getBillingStorageUsage();
      setBillingSnapshot((current) => ({ ...current, storageUsage }));
    } catch {
      // Storage usage is advisory UI; backend quota enforcement remains authoritative.
    }
  }, [api]);
  const taskAttachments = useTaskAttachments({
    api,
    fileLimitBytes: attachmentFileLimit(independent,
      api && billingSnapshotApi === api && billingSnapshot.billingEnabled === false
        ? billingSnapshot.entitlements?.features['attachments.max_file_size_bytes']
        : undefined),
    enabled: isTaskDrawerOpen,
    ownerSignal: attachmentOwnerSignal,
    selectedTask,
    selectedTaskWorkspaceId,
    selectedWorkspaceId,
    onBillingDenied: handleBillingDenied,
    onAttachmentsChanged: refreshStorageUsage,
  });
  const taskSteps = useTaskSteps(api, selectedTask?.id ?? 0, selectedTaskWorkspaceId || selectedWorkspaceId,
    isTaskDrawerOpen, setSelectedSteps);
  const taskActivity = useTaskActivity(api, selectedTask?.id ?? 0, selectedTaskWorkspaceId || selectedWorkspaceId,
    isTaskDrawerOpen, attachmentOwnerSignal);
  useEffect(() => {
    if (taskActivity.page?.loaded && !taskActivity.page.loading && !taskActivity.page.error)
      setActivityError('');
  }, [taskActivity.page]);
  const handleAccountBillingChanged = useCallback((snapshot: BillingSnapshot) => {
    if (apiOwnerRef.current !== api) return;

    // Account can verify access while the startup overview is still in flight.
    deferredOverview.current = null;
    billingReadId.current += 1;
    setBillingSnapshot(snapshot);
    setBillingSnapshotApi(api);
    setBillingError('');
    setAuthError('');
    setIsBillingLoading(false);
  }, [api]);
  const { error, isBusy, run, setError, retryAt } = useAsyncAction(handleBillingDenied);
  const goToPage = useCallback((targetPage: Page, options?: { preserveSearch?: boolean; replace?: boolean }) => {
    navigate(
      {
        pathname: pathFromPage(targetPage),
        search: options?.preserveSearch ? location.search : '',
      },
      { replace: options?.replace },
    );
  }, [location.search, navigate]);

  useEffect(() => {
    if (!isKnownPagePath(location.pathname)) {
      navigate('/', { replace: true });
    }
  }, [location.pathname, navigate]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const checkoutState = params.get('checkout');
    const checkoutKind = params.get('kind') || 'subscription';
    const checkoutTarget = checkoutKind === 'topup' && location.pathname === pathFromPage('ai')
      ? 'ai'
      : 'account';
    if (checkoutState === 'success') {
      capturePendingStripeCheckout(location.search, accountApi?.checkoutOwner);
      navigate(
        {
          pathname: pathFromPage(checkoutTarget),
          search: removeCheckoutReturnParams(location.search),
        },
        { replace: true }
      );
    } else if (checkoutState === 'cancel') {
      clearPendingStripeCheckout();
      navigate(
        {
          pathname: pathFromPage(checkoutTarget),
          search: removeCheckoutReturnParams(location.search),
        },
        { replace: true }
      );
    }
  }, [accountApi, location.pathname, location.search, navigate]);

  // Bind even a disabled or denied return to this signed-in API and account.
  // A later account in the same tab must not try to settle it.
  useEffect(() => {
    if (accountApi?.checkoutOwner) readPendingStripeCheckout(accountApi.checkoutOwner);
  }, [accountApi, location.search]);

  const theme = useMemo(() => createAppTheme(appliedThemeMode), [appliedThemeMode]);

  const selectedColumns = columnsByBoard.get(selectedBoardId) ?? [];
  const selectedWorkspace = useMemo(
    () => workspaces.find((workspace) => workspace.id === selectedWorkspaceId) ?? null,
    [selectedWorkspaceId, workspaces],
  );
  const selectedTasks = useMemo(() => tasks.filter((task) => task.boardId === selectedBoardId), [selectedBoardId, tasks]);
  const boardSelection = useBoardSelection(api, selectedWorkspaceId, accountKey, ({ board, columns }) => {
    boardSelectionRevisionRef.current += 1;
    setBoards([board]);
    setColumnsByBoard(new Map([[board.id, columns]]));
    selectedBoardIdRef.current = board.id;
    setSelectedBoardId(board.id);
  });
  const taskArchiveNoticeMessage = taskArchiveNotice
    ? `${taskArchiveNotice.kind === 'restored' ? 'Restored' : 'Archived'} "${taskArchiveNotice.task.title || 'task'}"`
    : '';
  const billingUiState = useMemo(
    () => resolveBillingUiState(billingSnapshot, isBillingLoading, billingError, authError),
    [authError, billingError, billingSnapshot, isBillingLoading],
  );
  const canLoadWorkspace = billingSnapshotApi === api && (!independent || Boolean(billingSnapshot.status)) && hasWorkspaceAccess(billingSnapshot);
  const selfHosted = billingSnapshotApi === api && isUnmeteredServer(billingSnapshot);
  // An unresolved overview is not approval to start a normal workspace read,
  // present paid offers or mount Kora. Background refresh can keep an existing
  // authorized workspace mounted without destroying an in-progress edit.
  const hideAssistant = (independent && !canLoadWorkspace) ||
    (selfHosted && billingSnapshot.entitlements?.features.ai_assistant !== true);
  const isWorkspaceLocked = billingUiState === 'auth_required' || billingUiState === 'required' || billingUiState === 'past_due' || billingUiState === 'unavailable';
  const taskLinkAccessRef = useRef(!isWorkspaceLocked && Boolean(api));
  taskLinkAccessRef.current = !isWorkspaceLocked && Boolean(api);
  const isWorkspaceSwitcherDisabled = billingUiState === 'auth_required' || isBillingLoading || isWorkspaceLocked;
  const attachmentDisabledReason = billingSnapshot.entitlements?.features['attachments.enabled'] === false
    ? selfHosted || independent ? 'Attachments are disabled on this server.' : 'Attachments are not included on Free Cloud. Upgrade to Personal to upload files.'
    : '';

  useEffect(() => {
    selectedBoardIdRef.current = selectedBoardId;
  }, [selectedBoardId]);

  const clearWorkspace = useCallback(() => {
    workspaceLoadRequestRef.current?.abort();
    workspaceRequestIdRef.current += 1;
    workspaceLoadRef.current = null;
    selectedBoardIdRef.current = 0;
    setBoards([]);
    setColumnsByBoard(new Map());
    setTasks([]);
    setTaskLists([]);
    setTagCatalog([]);
    setSelectedBoardId(0);
    setHasLoadedWorkspace(false);
  }, []);

  const loadWorkspaces = useCallback(async () => {
    if (!api) {
      setWorkspaces([]);
      setSelectedWorkspaceId(0);
      return null;
    }

    const storageKey = workspaceStorageKey(accountKey);
    workspaceListStartedFor.current = accountKey;
    setWorkspaceLoadFailure(null);
    const preferredId = Number(window.localStorage.getItem(storageKey) || '0');
    let windowRead: Awaited<ReturnType<typeof loadWorkspaceWindow<WorkspaceDto>>>;
    try {
      windowRead = await loadWorkspaceWindow(api, [selectedWorkspaceId, preferredId], new AbortController().signal, true);
    } catch (exception) {
      if (workspaceAccountKeyRef.current !== accountKey) return null;
      setWorkspaceLoadFailure({ accountKey, message: 'Workspaces could not load. Retry to check your agenda.' });
      setWorkspaceListAccountKey('');
      setWorkspaces([]);
      setSelectedWorkspaceId(0);
      api.setWorkspaceId(undefined);
      throw exception;
    }

    if (workspaceAccountKeyRef.current !== accountKey) return null;
    setWorkspaceListAccountKey(accountKey);
    const selected = windowRead.selected;
    setWorkspaces(windowRead.items);
    setActiveWorkspaceCount(windowRead.totalCount);
    setSelectedWorkspaceId(selected?.id ?? 0);
    if (selected?.id) {
      window.localStorage.setItem(storageKey, selected.id.toString());
      api.setWorkspaceId(selected.id);
    } else {
      api.setWorkspaceId(undefined);
    }

    return selected;
  }, [accountKey, api, selectedWorkspaceId]);

  const loadWorkspace = useCallback(async (preferredBoardId?: number, force = false, workspaceIdOverride?: number) => {
    if (!api) {
      return;
    }

    const workspaceId = workspaceIdOverride || selectedWorkspaceId;
    if (!workspaceId) {
      api.setWorkspaceId(undefined);
      clearWorkspace();
      return;
    }

    api.setWorkspaceId(workspaceId);

    if (workspaceLoadRef.current && !force) {
      return workspaceLoadRef.current;
    }

    const requestId = ++workspaceRequestIdRef.current;
    const selectionRevision = boardSelectionRevisionRef.current;
    workspaceLoadRequestRef.current?.abort();
    const request = new AbortController();
    workspaceLoadRequestRef.current = request;
    const loadPromise = (async () => {
      if (import.meta.env.DEV && !workspaceLoadLoggedRef.current) {
        console.debug(
          'Kanban Tasker workspace load: catalogs load on demand; startup reads only the selected board metadata. Browser CORS preflight OPTIONS requests are normal in dev.',
        );
        workspaceLoadLoggedRef.current = true;
      }

      const seed = await loadWorkspaceDataSeed(api, workspaceId, request.signal, [preferredBoardId ?? 0, selectedBoardIdRef.current]);
      const loadedBoards = seed.boards;
      const currentBoardId = selectedBoardIdRef.current;
      const nextBoardId =
        (preferredBoardId && loadedBoards.some((board) => board.id === preferredBoardId) && preferredBoardId) ||
        (currentBoardId && loadedBoards.some((board) => board.id === currentBoardId) && currentBoardId) ||
        loadedBoards[0]?.id ||
        0;
      if (requestId !== workspaceRequestIdRef.current) {
        return;
      }

      if (selectionRevision === boardSelectionRevisionRef.current) {
        setBoards(loadedBoards);
        setColumnsByBoard(seed.columnsByBoard);
        setSelectedBoardId(nextBoardId);
        selectedBoardIdRef.current = nextBoardId;
      }
      setTasks(seed.tasks);
      setTaskLists([]);
      setTagCatalog(seed.tags);
      setHasLoadedWorkspace(true);
    })().catch(exception => { if (!request.signal.aborted) throw exception; }).finally(() => {
      if (workspaceLoadRef.current === loadPromise) {
        workspaceLoadRef.current = null;
      }
    });

    workspaceLoadRef.current = loadPromise;
    return loadPromise;
  }, [api, clearWorkspace, selectedWorkspaceId]);

  const refreshBillingState = useCallback(async (forceRefresh = false) => {
    if (!api) return null;

    const readId = ++billingReadId.current;
    const isCurrent = () => apiOwnerRef.current === api && billingReadId.current === readId;
    setIsBillingLoading(true);
    setBillingError('');
    setAuthError('');
    try {
      const overview = await api.getBillingOverview(forceRefresh);
      if (!isCurrent()) return null;
      const snapshot = {
        entitlements: overview.entitlements,
        plans: overview.plans,
        billingEnabled: overview.billingEnabled,
        status: overview.status,
        usageSummary: overview.usageSummary ?? null,
        aiCredits: overview.aiCredits ?? null,
        storageUsage: overview.storageUsage ?? null,
      };
      setBillingSnapshot(snapshot);
      setBillingSnapshotApi(api);
      return snapshot;
    } catch (exception) {
      if (!isCurrent()) return null;
      if (exception instanceof KanbanApiAuthError) {
        setAuthError(exception.message);
        const unavailable = { entitlements: null, plans: [], status: null, usageSummary: null, aiCredits: null, storageUsage: null };
        setBillingSnapshot(unavailable);
        return unavailable;
      }

      const message = exception instanceof KanbanApiError && exception.code === 'billing_catalog_incomplete'
        ? billingCatalogIncompleteMessage
        : exception instanceof Error
          ? exception.message
          : 'Unable to load billing status.';
      setBillingError(message);
      const unavailable = { entitlements: null, plans: [], status: null, usageSummary: null, aiCredits: null, storageUsage: null };
      setBillingSnapshot(unavailable);
      return unavailable;
    } finally {
      if (isCurrent()) setIsBillingLoading(false);
    }
  }, [api]);

  const refreshAssistantAccess = useCallback(async () => {
    await refreshBillingState(true);
  }, [refreshBillingState]);

  const refreshAnnouncements = useCallback(async () => {
    if (!api) {
      setActiveAnnouncements([]);
      return;
    }

    try {
      setActiveAnnouncements(await api.getActiveAnnouncements());
    } catch (exception) {
      if (import.meta.env.DEV) {
        console.debug('Announcement refresh failed.', exception);
      }
    }
  }, [api]);

  const dismissAnnouncement = useCallback(async (announcement: AppAnnouncementDto) => {
    if (!api || !announcement.dismissible) {
      return;
    }

    setActiveAnnouncements((current) => current.filter((item) => item.id !== announcement.id));
    try {
      await api.dismissAnnouncement(announcement.id);
    } catch (exception) {
      setAnnouncementStatus('Could not dismiss announcement. It may reappear after refresh.');
      if (import.meta.env.DEV) {
        console.debug('Announcement dismissal failed.', exception);
      }
    }
  }, [api]);

  useEffect(() => {
    if (!api) {
      setActiveAnnouncements([]);
      return;
    }

    void refreshAnnouncements();
    const interval = window.setInterval(() => {
      void refreshAnnouncements();
    }, 10 * 60 * 1000);

    const onFocus = () => {
      void refreshAnnouncements();
    };
    const onVisibilityChanged = () => {
      if (document.visibilityState === 'visible') {
        void refreshAnnouncements();
      }
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChanged);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChanged);
    };
  }, [api, refreshAnnouncements]);

  const refreshAccessAndWorkspace = useCallback(async (forceRefresh = true) => {
    const snapshot = await refreshBillingState(forceRefresh);
    if (!snapshot) return null;
    if (!hasWorkspaceAccess(snapshot)) {
      clearWorkspace();
      return snapshot;
    }

    setBillingDenied(null);
    const selected = await loadWorkspaces();
    if (selected?.id) {
      await loadWorkspace(undefined, true, selected.id);
    } else {
      clearWorkspace();
    }

    return snapshot;
  }, [clearWorkspace, loadWorkspace, loadWorkspaces, refreshBillingState]);

  const loadDrawerWorkspaceData = useCallback(async (workspaceId: number, workspaceName: string) => {
    if (!api) {
      return;
    }

    const editorRequest = taskDetailRequestRef.current;
    if (!editorRequest) return;
    const isCurrent = () => taskDetailRequestRef.current === editorRequest && !editorRequest?.signal.aborted;
    setDrawerWorkspaceData({
      boards: [],
      columnsByBoard: new Map(),
      error: '',
      isLoading: true,
      tagCatalog: [],
      taskLists: [],
      workspaceId,
      workspaceName,
    });

    try {
      // Every selector owns bounded discovery; selected names resolve colors independently.
      if (!await api.supportsTagPaging(editorRequest.signal))
        throw new Error('This server does not support the required reversible tag catalog contract.');
      if (!isCurrent()) return;
      setDrawerWorkspaceData({
        boards: [],
        columnsByBoard: new Map(),
        error: '',
        isLoading: false,
        tagCatalog: [],
        taskLists: [],
        workspaceId,
        workspaceName,
      });
    } catch (exception) {
      if (!isCurrent()) return;
      setDrawerWorkspaceData((current) => ({
        boards: current?.boards ?? [],
        columnsByBoard: current?.columnsByBoard ?? new Map(),
        error: exception instanceof Error ? exception.message : 'Task opened, but workspace details could not load.',
        isLoading: false,
        tagCatalog: current?.tagCatalog ?? [],
        taskLists: current?.taskLists ?? [],
        workspaceId,
        workspaceName,
      }));
    }
  }, [api]);

  const openTask = (task: TaskDto, verifiedDetail?: TaskDto) =>
    run(async () => {
      if (!api) {
        return;
      }

      const taskWorkspaceId = (task as TaskDto & { workspaceId?: number }).workspaceId;
      const originWorkspaceId = taskWorkspaceId && taskWorkspaceId > 0 ? taskWorkspaceId : selectedWorkspaceId;
      const originWorkspaceName =
        (task as TaskDto & { workspaceName?: string }).workspaceName ||
        workspaces.find((workspace) => workspace.id === originWorkspaceId)?.name ||
        selectedWorkspace?.name ||
        'Workspace';

      taskDetailRequestRef.current?.abort();
      const request = new AbortController();
      taskDetailRequestRef.current = request;
      const owner = listCopyContextRef.current;
      const isCurrent = () => !request.signal.aborted && taskDetailRequestRef.current === request
        && listCopyContextRef.current.api === owner.api
        && listCopyContextRef.current.accountKey === owner.accountKey
        && listCopyContextRef.current.workspaceId === owner.workspaceId;
      // A card may be a bounded summary. Never seed an editable draft from its preview.
      let detail: TaskDto;
      try {
        detail = task.id ? verifiedDetail ?? await api.getTask(task.id, originWorkspaceId, request.signal) : task;
      } catch (exception) {
        if (!isCurrent()) return;
        throw exception;
      }
      if (!isCurrent()) return;
      if (detail.id !== task.id) throw new Error('Task lookup returned an unexpected target.');
      setSelectedTask({ ...detail, colorKey: detail.colorKey || detail.priority || 'None' });
      setSelectedTaskWorkspaceId(originWorkspaceId);
      setAttachmentOwnerSignal(request.signal);
      setSelectedSteps([]);
      setActivityError('');
      taskAttachments.clearAttachments();
      setIsTaskDrawerOpen(true);

      if (originWorkspaceId && originWorkspaceId !== selectedWorkspaceId) {
        void loadDrawerWorkspaceData(originWorkspaceId, originWorkspaceName);
      } else {
        setDrawerWorkspaceData(null);
      }

    });

  taskOpenHandlerRef.current = openTask;

  useEffect(() => {
    const target = parseTaskDeepLink(location.pathname, location.search);
    if (!target || !api || isWorkspaceLocked) {
      // A router Back/navigation must not leave the deep-linked editor over its destination.
      if (taskDeepLinkRequestRef.current) {
        setIsTaskDrawerOpen(false);
      }
      taskDeepLinkRequestRef.current = '';
      setTaskLinkFailure(null);
      return;
    }

    if (!accountKey || workspaceListAccountKey !== accountKey) {
      return;
    }

    const requestKey = taskLinkKey;
    const isCurrentRequest = () => taskDeepLinkRequestRef.current === requestKey
      && currentTaskLinkKeyRef.current === requestKey && taskLinkAccessRef.current;
    if (taskDeepLinkRequestRef.current === requestKey) {
      return;
    }

    setIsTaskDrawerOpen(false);
    setTaskLinkFailure(null);

    taskDeepLinkRequestRef.current = requestKey;
    void (async () => {
      try {
        let workspace = workspaces.find(item => item.id === target.workspaceId);
        if (!workspace) {
          try { workspace = await api.getWorkspace(target.workspaceId, new AbortController().signal); }
          catch (error) {
            if (error instanceof KanbanApiError && (error.status === 403 || error.status === 404)) {
              if (isCurrentRequest()) setTaskLinkFailure({ key: requestKey, failure: unavailableTaskWorkspace });
              return;
            }
            throw error;
          }
        }
        if (!isCurrentRequest()) return;
        if (workspace.archivedAt) {
          setTaskLinkFailure({ key: requestKey, failure: unavailableTaskWorkspace });
          return;
        }
        const task = await api.getTask(target.taskId, target.workspaceId);
        if (!isCurrentRequest()) {
          return;
        }

        if (task.id !== target.taskId) {
          throw new Error('Task lookup returned an unexpected target.');
        }

        if (target.workspaceId !== selectedWorkspaceId) {
          setSelectedWorkspaceId(target.workspaceId);
          api.setWorkspaceId(target.workspaceId);
          await loadWorkspace(task.boardId, true, target.workspaceId);
        } else if (selectedBoardIdRef.current !== task.boardId) {
          await loadWorkspace(task.boardId, true, target.workspaceId);
        }

        if (!isCurrentRequest()) {
          return;
        }

        await taskOpenHandlerRef.current?.({
          ...task,
          workspaceId: target.workspaceId,
          workspaceName: workspace.name,
        } as TaskDto, task);
      } catch (exception) {
        if (isCurrentRequest()) {
          setTaskLinkFailure({ key: requestKey, failure: describeTaskLinkFailure(exception) });
        }
      }
    })();
  }, [accountKey, api, isWorkspaceLocked, loadWorkspace, location.pathname, location.search, selectedWorkspaceId, taskLinkKey, workspaceListAccountKey, workspaces]);

  const startTask = (task: TaskDto) => {
    taskDetailRequestRef.current?.abort();
    taskDetailRequestRef.current = new AbortController();
    setAttachmentOwnerSignal(taskDetailRequestRef.current.signal);
    setSelectedTask(task);
    setSelectedTaskWorkspaceId(selectedWorkspaceId);
    setDrawerWorkspaceData(null);
    setSelectedSteps([]);
    setActivityError('');
    taskAttachments.clearAttachments();
    setIsTaskDrawerOpen(true);
  };

  const saveTask = async (task: TaskDto, pendingSteps: TaskStepDto[], progress?: TaskSaveProgress) => {
    if (!api) {
      return;
    }

    const isNewTask = task.id === 0;
    const request = taskDetailRequestRef.current;
    const owner = listCopyContextRef.current;
    const verifyOwner = () => {
      if (request?.signal.aborted || taskDetailRequestRef.current !== request
        || listCopyContextRef.current.api !== owner.api || listCopyContextRef.current.accountKey !== owner.accountKey)
        throw new DOMException('Task editor owner changed.', 'AbortError');
    };

    await run(async () => {
      const taskWorkspaceId = selectedTaskWorkspaceId || selectedWorkspaceId;
      const saved = await saveTaskChecklist(api, task, taskWorkspaceId, pendingSteps, {
        taskSaved: value => {
          // Saving a free-form name can create its workspace catalog tag.
          if (value.tags?.trim()) setTagRevision(current => current + 1);

          progress?.taskSaved(value);
          setSelectedTask({ ...value, workspaceId: taskWorkspaceId } as TaskDto);
        },
        stepSaved: (original, value, needsUpdate) => progress?.stepSaved(original, value, needsUpdate),
        uncertain: step => progress?.uncertain(step),
        stepCompletionFailed: (step, error) => progress?.stepCompletionFailed?.(step, error),
      }, verifyOwner).catch(async error => {
        verifyOwner();
        progress?.saveFailed?.(error);
        const refreshed = await taskSteps.refreshAfterSaveFailure();
        verifyOwner();
        if (refreshed) progress?.stepsRefreshed?.(refreshed);
        throw error;
      });
      if (isNewTask) {
        setActivityError('');
      }
      setAgendaRefreshKey((current) => current + 1);
      if (taskWorkspaceId === selectedWorkspaceId) {
        // The revision above refreshes the board's task pages. An edit on the
        // selected board does not change workspace selection or board metadata.
        if (isNewTask || saved.boardId !== selectedBoardIdRef.current) {
          await loadWorkspace(saved.boardId, true);
        }
      } else if (taskWorkspaceId) {
        await loadDrawerWorkspaceData(taskWorkspaceId, drawerWorkspaceData?.workspaceName || (task as TaskDto & { workspaceName?: string }).workspaceName || 'Workspace');
      }
      verifyOwner();
      setIsTaskDrawerOpen(false);
      if (isNewTask) {
        setSelectedTaskWorkspaceId(0);
        setDrawerWorkspaceData(null);
        setActivityError('');
        taskAttachments.clearAttachments();
      }
    });
  };

  const saveStep = async (step: TaskStepDto, anchor: ViewportAnchor | undefined,
    mutation: { kind: 'completion' } | { kind: 'title'; expectedTitle: string }) => {
    if (!api) {
      return;
    }

    const taskWorkspaceId = selectedTaskWorkspaceId || selectedWorkspaceId;
    const reader = taskSteps.capture();
    const release = reader?.holdReads();
    let saved: TaskStepDto;
    try {
      saved = mutation.kind === 'completion'
        ? await api.setStepCompletion(step.taskId, step.id, step.isComplete, taskWorkspaceId)
        : await api.renameStep(step.taskId, step.id, step.title, mutation.expectedTitle, taskWorkspaceId);
      if (taskSteps.capture() !== reader) return saved;
      taskSteps.acknowledge(saved, false, reader, anchor);
      if (taskWorkspaceId === selectedWorkspaceId) {
        setTasks(current => patchTaskStepInTasks(current, saved.taskId, saved));
      }
    } finally { release?.(); }
    await taskSteps.refresh(anchor, reader);
    if (taskSteps.capture() !== reader) return saved;
    setAgendaRefreshKey((current) => current + 1);
    return saved;
  };

  const toggleBoardCardStep = async (task: TaskDto, step: TaskStepDto, isComplete: boolean) => {
    if (!api || !step.id) {
      return;
    }

    const requestId = workspaceRequestIdRef.current;
    const previousStep = { ...step };
    const updatedStep = {
      ...step,
      completedAt: isComplete ? new Date().toISOString() : undefined,
      isComplete,
    };
    patchTaskStepState(task.id, updatedStep);
    setError('');

    try {
      const saved = await api.setStepCompletion(step.taskId, step.id, isComplete, selectedWorkspaceId);
      if (requestId !== workspaceRequestIdRef.current) return;
      patchTaskStepState(task.id, saved);
      // BoardPage refreshes the affected column. A board-wide revision would
      // reread column metadata and disable unrelated task-creation controls.
      return saved;
    } catch (exception) {
      if (requestId !== workspaceRequestIdRef.current) throw exception;
      patchTaskStepState(task.id, previousStep);
      if (exception instanceof KanbanApiAuthError) {
        setError(exception.message);
      } else if (exception instanceof KanbanApiError && exception.status === 402) {
        handleBillingDenied(exception);
        setError('');
      } else {
        setError(exception instanceof Error ? exception.message : 'Step update failed.');
      }
      throw exception;
    }
  };

  const patchTaskStepState = (taskId: number, step: TaskStepDto) => {
    setTasks((current) => patchTaskStepInTasks(current, taskId, step));
    setSelectedTask((current) => (current?.id === taskId ? { ...current, steps: patchTaskStepList(current.steps ?? [], step) } : current));
    setSelectedSteps((current) => {
      if (!current.some((item) => item.id === step.id || item.taskId === taskId)) {
        return current;
      }

      return patchTaskStepList(current, step);
    });
  };

  const archiveTask = async (task: TaskDto) => {
    if (!api || !task.id) {
      return;
    }

    await run(async () => {
      const taskWorkspaceId = selectedTaskWorkspaceId || selectedWorkspaceId;
      if (task.isArchived) {
        await api.saveTask({ ...task, isArchived: false, archivedAt: null }, taskWorkspaceId);
        setTaskArchiveNotice({ kind: 'restored', task, workspaceId: taskWorkspaceId });
      } else {
        await api.archiveTask(task.id, taskWorkspaceId);
        setTaskArchiveNotice({ kind: 'archived', task, workspaceId: taskWorkspaceId });
      }
      setIsTaskDrawerOpen(false);
      setSelectedTask(null);
      setSelectedSteps([]);
      setActivityError('');
      taskAttachments.clearAttachments();
      setSelectedTaskWorkspaceId(0);
      setDrawerWorkspaceData(null);
      setAgendaRefreshKey((current) => current + 1);
      if (taskWorkspaceId === selectedWorkspaceId) {
        await loadWorkspace(task.boardId, true);
      }
    });
  };

  const undoArchiveTask = async () => {
    if (!api || taskArchiveNotice?.kind !== 'archived') {
      return;
    }

    const { task, workspaceId } = taskArchiveNotice;
    setTaskArchiveNotice(null);
    await run(async () => {
      await api.saveTask(
        {
          ...task,
          isArchived: false,
          archivedAt: null,
        },
        workspaceId,
      );
      setAgendaRefreshKey((current) => current + 1);
      if (workspaceId === selectedWorkspaceId) {
        await loadWorkspace(task.boardId, true);
      }
      setTaskArchiveNotice({ kind: 'restored', task, workspaceId });
    });
  };

  const deleteTask = async (task: TaskDto) => {
    if (!api || !task.id) {
      return;
    }

    await run(async () => {
      const taskWorkspaceId = selectedTaskWorkspaceId || selectedWorkspaceId;
      await api.deleteTask(task.id, taskWorkspaceId);
      setIsTaskDrawerOpen(false);
      setSelectedTask(null);
      setSelectedSteps([]);
      setActivityError('');
      taskAttachments.clearAttachments();
      setSelectedTaskWorkspaceId(0);
      setDrawerWorkspaceData(null);
      setAgendaRefreshKey((current) => current + 1);
      if (taskWorkspaceId === selectedWorkspaceId) {
        await loadWorkspace(task.boardId, true);
      }
    });
  };

  const deleteStep = async (step: TaskStepDto, anchor?: ViewportAnchor) => {
    if (!api || !step.id) {
      return;
    }

    const taskWorkspaceId = selectedTaskWorkspaceId || selectedWorkspaceId;
    const reader = taskSteps.capture();
    try {
      await api.deleteStep(step.taskId, step.id, taskWorkspaceId);
      if (taskSteps.capture() !== reader) return;
      taskSteps.acknowledge(step, true, reader, anchor);
      if (taskWorkspaceId === selectedWorkspaceId) {
        setTasks(current => current.map(task => task.id === step.taskId
          ? { ...task, steps: task.steps?.filter(item => item.id !== step.id) } : task));
      }
      await taskSteps.refresh(anchor, reader);
      if (taskSteps.capture() !== reader) return;
      setAgendaRefreshKey((current) => current + 1);
    } catch (error) {
      if (error instanceof KanbanApiError && error.status === 402) handleBillingDenied(error);
      throw error;
    }
  };

  const saveActivity = async (taskId: number, body: string, activityId?: number) => {
    const reader = taskActivity.capture();
    setActivityError('');
    try {
      return await taskActivity.save(taskId, body, activityId);
    } catch (exception) {
      if (taskActivity.capture() === reader) {
        setActivityError(exception instanceof Error ? exception.message : 'Could not save activity.');
      }
      throw exception;
    }
  };

  const deleteActivity = async (entry: TaskActivityEntryDto, anchor?: ViewportAnchor) => {
    const reader = taskActivity.capture();
    setActivityError('');
    try {
      await taskActivity.remove(entry, anchor);
    } catch (exception) {
      if (taskActivity.capture() === reader) {
        setActivityError(exception instanceof Error ? exception.message : 'Could not delete activity.');
      }
      throw exception;
    }
  };

  const saveTag = async (tag: TaskTagDto, admission?: TagMutationAdmission) => {
    if (!api) {
      return;
    }

    const taskWorkspaceId = selectedTaskWorkspaceId || selectedWorkspaceId;
    const saved = await api.saveTag(tag, taskWorkspaceId, admission);
    if (apiOwnerRef.current !== api) return saved;
    setTagRevision(value => value + 1);
    setAgendaRefreshKey(value => value + 1);
    return saved;
  };

  const deleteTag = async (tag: TaskTagDto, removeFromTasks: boolean, admission?: TagMutationAdmission) => {
    if (!api || !tag.id) {
      return;
    }

    const taskWorkspaceId = selectedTaskWorkspaceId || selectedWorkspaceId;
    await api.deleteTag(tag.id, removeFromTasks, taskWorkspaceId, admission);
    if (apiOwnerRef.current !== api) return;
    setTagRevision(value => value + 1);
    setAgendaRefreshKey(value => value + 1);
  };

  const copyTaskToList = async (task: TaskDto, listId: number) => {
    if (!api || !task.id) {
      return;
    }

    await run(async () => {
      const taskWorkspaceId = selectedTaskWorkspaceId || selectedWorkspaceId;
      await api.convertTaskToListItem(listId, task.id, taskWorkspaceId);
    });
  };

  const openSelectedTaskWorkspace = async () => {
    if (!api || !selectedTaskWorkspaceId || selectedTaskWorkspaceId === selectedWorkspaceId) {
      return;
    }

    setSelectedWorkspaceId(selectedTaskWorkspaceId);
    api.setWorkspaceId(selectedTaskWorkspaceId);
    await loadWorkspace(selectedTask?.boardId, true, selectedTaskWorkspaceId);
  };

  const closeTaskDrawer = () => {
    taskDetailRequestRef.current?.abort();
    setIsTaskDrawerOpen(false);
    setSelectedTaskWorkspaceId(0);
    setDrawerWorkspaceData(null);
    setActivityError('');
    taskAttachments.clearAttachments();
  };

  const openTaskKey = isTaskDrawerOpen && selectedTask?.id
    ? `${selectedTaskWorkspaceId || selectedWorkspaceId}:${selectedTask.id}`
    : '';

  useEffect(() => {
    const handleTaskActivityChanged = (event: Event) => {
      const detail = (event as CustomEvent<TaskActivityChangedEventDetail>).detail;
      const taskId = detail?.taskId;
      if (!api || !taskId || !isTaskDrawerOpen || selectedTask?.id !== taskId) {
        return;
      }

      void taskActivity.refresh();
    };

    window.addEventListener(taskActivityChangedEventName, handleTaskActivityChanged);
    return () => window.removeEventListener(taskActivityChangedEventName, handleTaskActivityChanged);
  }, [api, isTaskDrawerOpen, selectedTask?.id, selectedTaskWorkspaceId, selectedWorkspaceId, taskActivity.refresh]);

  const accountWillVerifyCheckout = useEffectEvent(() => {
    if (independent) return false; // Independent servers must first confirm Billing is enabled.
    const params = new URLSearchParams(location.search);
    const redirectToAccount = params.get('checkout') === 'success'
      && !(params.get('kind') === 'topup' && page === 'ai');
    return (page === 'account' || redirectToAccount) && accountCheckoutPending(location.search, api?.checkoutOwner);
  });

  useEffect(() => {
    deferredOverview.current = null;
    if (!api || !accountKey) {
      workspaceAccountKeyRef.current = '';
      workspaceListStartedFor.current = '';
      setWorkspaceLoadFailure(null);
      setWorkspaceListAccountKey('');
      clearWorkspace();
      setWorkspaces([]);
      setSelectedWorkspaceId(0);
      setBillingSnapshot({ entitlements: null, plans: [], status: null, usageSummary: null, aiCredits: null, storageUsage: null });
      setBillingSnapshotApi(null);
      setBillingError('');
      setAuthError('');
      setIsBillingLoading(false);
      return;
    }

    if (workspaceAccountKeyRef.current !== accountKey) {
      workspaceAccountKeyRef.current = accountKey;
      workspaceListStartedFor.current = '';
      setWorkspaceLoadFailure(null);
      clearWorkspace();
    }
    if (accountWillVerifyCheckout()) {
      // Never unlock on the return URL. Only Account's verified overview can do so.
      deferredOverview.current = api;
      billingReadId.current += 1;
      setBillingSnapshotApi(null);
      setIsBillingLoading(true);
      return;
    }
    void refreshBillingState();
  }, [accountKey, api, clearWorkspace, refreshBillingState]);

  useEffect(() => {
    // Account can unmount before it publishes a snapshot, including on failure.
    if (!api || deferredOverview.current !== api || page === 'account' || accountWillVerifyCheckout()) return;
    deferredOverview.current = null;
    void refreshBillingState(true);
  }, [api, page, location.search, refreshBillingState]);

  useEffect(() => {
    if (!api || !accountKey || !canLoadWorkspace || isBillingLoading || isWorkspaceLocked
      || workspaceListStartedFor.current === accountKey) {
      return;
    }

    void run(loadWorkspaces);
  }, [accountKey, api, canLoadWorkspace, isBillingLoading, isWorkspaceLocked, loadWorkspaces, run]);

  useEffect(() => {
    if (!api || !selectedWorkspaceId || !canLoadWorkspace || workspaceListAccountKey !== accountKey) {
      return;
    }

    api.setWorkspaceId(selectedWorkspaceId);
    window.localStorage.setItem(workspaceStorageKey(accountKey), selectedWorkspaceId.toString());
    clearWorkspace();
    const controller = new AbortController();
    void run(async () => {
      try {
        const workspace = await api.getWorkspace(selectedWorkspaceId, controller.signal);
        if (controller.signal.aborted) return;
        if (workspace.archivedAt) throw new Error('This workspace is archived. Select an active workspace.');
        setWorkspaces(current => [...current.filter(item => item.id !== workspace.id).slice(0, 50), workspace]);
        await loadWorkspace(undefined, true, selectedWorkspaceId);
      } catch (error) { if (!controller.signal.aborted) throw error; }
    });
    return () => controller.abort();
  }, [accountKey, api, canLoadWorkspace, clearWorkspace, loadWorkspace, run, selectedWorkspaceId, workspaceListAccountKey]);

  useEffect(() => {
    writeRailPreference(isRailExpanded);
  }, [isRailExpanded]);

  useEffect(() => {
    if (!isCompactNavigation) {
      setIsMobileNavigationOpen(false);
    }
  }, [isCompactNavigation]);

  useEffect(() => {
    setIsMobileNavigationOpen(false);
  }, [location.pathname]);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = appliedThemeMode;
  }, [appliedThemeMode]);

  useEffect(() => {
    const lifecycle = browserSessionSnapshot.lifecycle;
    if (!lifecycle) return;

    void clearCachedMicrosoftAccounts();
    setIsSigningIn(false);
    if (lifecycle.type === 'environment-access-denied') {
      setSignInError('This environment is restricted to approved testers.');
    }
    goToPage('home', { replace: true });
    setBoards([]);
    setTasks([]);
    setTagCatalog([]);
    setColumnsByBoard(new Map());
    setWorkspaces([]);
    setSelectedWorkspaceId(0);
    setSelectedBoardId(0);
    setHasLoadedWorkspace(false);
    setBillingSnapshot({ entitlements: null, plans: [], status: null, usageSummary: null, aiCredits: null, storageUsage: null });
    setBillingDenied(null);
  }, [browserSessionSnapshot.lifecycle?.id, clearCachedMicrosoftAccounts, goToPage]);

  const requestThemeMode = useCallback((mode: ThemeMode) => {
    setIsThemeTooltipOpen(false);
    setRequestedThemeMode(mode);
    setAppliedThemeMode(mode);
    writeThemePreference(mode);
  }, []);

  const toggleThemeMode = useCallback(() => {
    requestThemeMode(requestedThemeMode === 'dark' ? 'light' : 'dark');
  }, [requestThemeMode, requestedThemeMode]);

  const signIn = async () => {
    if (env.AUTH_MODE === 'oidc') {
      window.location.assign(apiBaseUrl + '/signin');
      return;
    }
    setIsSigningIn(true);
    setSignInError('');
    browserSessionController.beginInteractiveSignIn('microsoft');
    try {
      await instance.loginRedirect({
        prompt: 'select_account',
        redirectStartPage: window.location.origin,
        scopes: [apiScope],
      });
    } catch (exception) {
      browserSessionController.clearInteractiveSignIn();
      setSignInError(exception instanceof Error ? exception.message : 'Unable to start sign in.');
      setIsSigningIn(false);
    }
  };

  const signInWithApple = () => {
    setIsSigningIn(true);
    setSignInError('');
    browserSessionController.beginInteractiveSignIn('apple');
    const returnUrl = `${window.location.origin}/auth/callback`;
    const entryPoint = mcpContinuation.request && hasActiveMcpContinuation() ? '&entryPoint=mcp' : '';
    window.location.href = `${apiBaseUrl}/api/v1/auth/apple/authorize?returnUrl=${encodeURIComponent(returnUrl)}&clientKind=web${entryPoint}`;
  };

  const getGoogleLoginChallenge = useCallback(
    () => KanbanApi.createGoogleBrowserChallenge(),
    [],
  );

  const signInWithGoogle = useCallback(async (challengeHandle: string, idToken: string) => {
    setIsSigningIn(true);
    setSignInError('');
    browserSessionController.beginInteractiveSignIn('google');
    try {
      await browserSessionController.exchangeGoogle(challengeHandle, idToken);
    } finally {
      setIsSigningIn(false);
    }
  }, []);

  const clearGoogleSignInError = useCallback(() => setSignInError(''), []);
  const handleGoogleSignInError = useCallback(
    (exception: unknown) => setSignInError(googleIdentityErrorMessage(exception)),
    [],
  );

  const signInAgain = async () => {
    if (env.AUTH_MODE === 'oidc') {
      window.location.assign(apiBaseUrl + '/signin');
      return;
    }
    if (env.AUTH_MODE === 'direct') {
      // Return to the configured choices, even on Google-only or Apple-only sites.
      setAuthError('');
      setSignInError('');
      await browserSessionController.logout().catch(() => undefined);
      return;
    }
    if (isLocalDevAuthMode) {
      setAuthError('');
      await refreshBillingState(true);
      return;
    }

    setIsSigningIn(true);
    setAuthError('');
    setSignInError('');
    await browserSessionController.logout().catch(() => undefined);
    browserSessionController.beginInteractiveSignIn('microsoft');
    try {
      await instance.loginRedirect({
        prompt: 'select_account',
        redirectStartPage: window.location.href,
        scopes: [apiScope],
      });
    } catch (exception) {
      browserSessionController.clearInteractiveSignIn();
      const message = exception instanceof Error ? exception.message : 'Unable to restart sign in.';
      setSignInError(message);
      setAuthError(message);
      setIsSigningIn(false);
    }
  };

  const updateKanbanUser = useCallback((user: KanbanAuthUser) => {
    browserSessionController.updateUser(user);
  }, []);

  const linkMicrosoftIdentity = useCallback(async () => {
    if (!api || !canUseProvider('microsoft')) return null;

    let activeAccount = instance.getActiveAccount() ?? accounts[0];
    if (!activeAccount) {
      const loginResult = await instance.loginPopup({
        prompt: 'select_account',
        redirectUri: msalPopupRedirectUri,
        scopes: [apiScope],
      });
      activeAccount = loginResult.account;
    }
    const token = await instance.acquireTokenPopup({
      account: activeAccount,
      prompt: 'select_account',
      redirectUri: msalPopupRedirectUri,
      scopes: [apiScope],
    });
    const response = await api.linkMicrosoftIdentity(token.accessToken);
    updateKanbanUser(response.user);
    return response;
  }, [accounts, api, apiScope, instance, updateKanbanUser]);

  const linkAppleIdentity = useCallback(async () => {
    if (!api) return;

    const returnUrl = `${window.location.origin}/account`;
    const response = await api.startAppleIdentityLink(returnUrl);
    window.location.href = response.authorizeUrl;
  }, [api]);

  const getGoogleLinkChallenge = useCallback(async () => {
    if (!api) throw new Error('Sign in before linking Google.');
    return api.createGoogleLinkChallenge();
  }, [api]);

  const linkGoogleIdentity = useCallback(async (challengeHandle: string, idToken: string) => {
    if (!api) throw new Error('Sign in before linking Google.');
    const response = await api.linkGoogleIdentity(challengeHandle, idToken);
    updateKanbanUser(response.user);
  }, [api, updateKanbanUser]);

  const unlinkIdentity = useCallback(async (identityId: number, verifierIdentityId: number) => {
    if (!api || !kanbanSession) return;

    const survivingIdentity = kanbanSession.user.identities.find(
      (identity) => identity.id === verifierIdentityId && identity.id !== identityId,
    );
    if (!survivingIdentity || !canUseProvider(survivingIdentity.provider)) {
      throw new Error('Link another sign-in method before removing this one.');
    }

    if (survivingIdentity.provider.toLowerCase() === 'apple') {
      sessionStorage.setItem(pendingAppleIdentityUnlinkKey, String(identityId));
      const response = await api.startAppleIdentityUnlinkReauthorization(identityId, `${window.location.origin}/account`);
      window.location.href = response.authorizeUrl;
      return;
    }

    if (survivingIdentity.provider.toLowerCase() !== 'microsoft') {
      throw new Error('This sign-in method cannot verify identity removal.');
    }

    const token = await instance.loginPopup({
      prompt: 'select_account',
      redirectUri: msalPopupRedirectUri,
      scopes: [apiScope],
    });
    const grant = await api.reauthorizeIdentityUnlinkWithMicrosoft(identityId, token.accessToken);
    const replacement = await api.unlinkIdentity(identityId, grant.reauthorizationGrant);
    browserSessionController.replaceAfterIdentityChange(replacement);
  }, [api, apiScope, instance, kanbanSession]);

  const googleReauthorizeAndUnlink = useCallback(async (
    identityId: number,
    challengeHandle: string,
    idToken: string,
  ) => {
    if (!api) throw new Error('Sign in before managing sign-in methods.');
    const grant = await api.reauthorizeIdentityUnlinkWithGoogle(identityId, challengeHandle, idToken);
    const replacement = await api.unlinkIdentity(identityId, grant.reauthorizationGrant);
    browserSessionController.replaceAfterIdentityChange(replacement);
  }, [api]);

  useEffect(() => {
    if (!api || location.pathname !== '/account') return;
    const params = new URLSearchParams(location.search);
    const grant = params.get('identityReauthorizationGrant');
    const errorCode = params.get('identityReauthorizationError');
    const pendingTarget = sessionStorage.getItem(pendingAppleIdentityUnlinkKey);
    if (!grant && !errorCode) return;

    const clearReturnState = () => {
      sessionStorage.removeItem(pendingAppleIdentityUnlinkKey);
      params.delete('flow');
      params.delete('identityReauthorizationGrant');
      params.delete('identityReauthorizationError');
      params.delete('verifiedIdentityId');
      params.delete('message');
      navigate(`${location.pathname}${params.size ? `?${params}` : ''}`, { replace: true });
    };

    if (errorCode || !grant || !pendingTarget || !Number.isInteger(Number(pendingTarget))) {
      setAuthError(identityReauthorizationCallbackMessage(errorCode));
      clearReturnState();
      return;
    }

    void api.unlinkIdentity(Number(pendingTarget), grant)
      .then((replacement) => {
        browserSessionController.replaceAfterIdentityChange(replacement);
        setAuthError('');
      })
      .catch((exception) => {
        setAuthError(exception instanceof Error ? exception.message : 'Could not remove this sign-in method.');
      })
      .finally(clearReturnState);
  }, [api, location.pathname, location.search, navigate]);

  const signOut = async () => {
    if (isLocalDevAuthMode) {
      goToPage('home', { replace: true });
      return;
    }

    await browserSessionController.logout();
    await clearCachedMicrosoftAccounts();

    goToPage('home', { replace: true });
    setBoards([]);
    setTasks([]);
    setTagCatalog([]);
    setColumnsByBoard(new Map());
    setWorkspaces([]);
    setSelectedWorkspaceId(0);
    setSelectedBoardId(0);
    setHasLoadedWorkspace(false);
  };

  const handleAccountDeleted = useCallback(async (message: string, expectedAccountKey: string) => {
    const currentSession = browserSessionController.getSnapshot().session;
    if (!isLocalDevAuthMode && currentSession && `kanban:${currentSession.user.id}` !== expectedAccountKey)
      throw new DOMException('Account changed', 'AbortError');
    if (deletionOwnerRef.current && deletionOwnerRef.current !== expectedAccountKey) throw new DOMException('Account changed', 'AbortError');
    browserSessionController.clearAfterAccountDeletion();

    goToPage('home', { replace: true });
    setBoards([]);
    setTasks([]);
    setTagCatalog([]);
    setColumnsByBoard(new Map());
    setWorkspaces([]);
    setSelectedWorkspaceId(0);
    setSelectedBoardId(0);
    setHasLoadedWorkspace(false);
    setBillingSnapshot({ entitlements: null, plans: [], status: null, usageSummary: null, aiCredits: null, storageUsage: null });
    setBillingDenied(null);
    setSignInError(message || 'Account deleted.');
  }, [goToPage]);

  const deletionRecovery = useDeletionRecovery(accountApi, accountKey, handleAccountDeleted);

  const workspaceOffer = independent
    ? billingUiState === 'required' && billingSnapshotApi === api ? serverWorkspaceOffer(billingSnapshot) : undefined
    : billingSnapshot.plans.find(isSubscriptionPlan);
  const startCheckout = async () => {
    if (!api) {
      return;
    }

    const targetPlanCode = workspaceOffer?.planCode;
    if (!targetPlanCode) {
      setBillingDenied({
        feature: 'workspace_access',
        message: 'No subscription plan is currently available. Try again after billing is configured.',
      });
      return;
    }

    await run(async () => {
      const { cancelUrl, successUrl } = buildCheckoutReturnUrls('stripe');
      const response = await api.createBillingCheckout(targetPlanCode, successUrl, cancelUrl);
      window.location.assign(response.checkoutUrl);
    });
  };

  const startCreditTopUp = async (planCode?: string, returnPage: Page = 'account') => {
    if (!api) {
      return;
    }

    if (independent && (billingUiState !== 'active' || billingSnapshotApi !== api || billingSnapshot.entitlements?.features.ai_assistant !== true ||
      !billingSnapshot.plans.some(plan => plan.planCode === planCode && isServerCreditPack(plan) && plan.checkoutAvailable === true))) {
      setBillingDenied({ feature: 'ai_credits', message: 'This credit pack is unavailable.' });
      return;
    }
    const targetPlanCode = planCode ?? sortedCreditTopUpPlans(billingSnapshot.plans)[0]?.planCode;
    if (!targetPlanCode) {
      setBillingDenied({
        feature: 'ai_credits',
        message: 'No AI credit pack is currently available. Try again after billing is configured.',
      });
      return;
    }

    await run(async () => {
      const { cancelUrl, successUrl } = buildCheckoutReturnUrls('stripe', 'topup', pathFromPage(returnPage));
      const response = await api.createBillingCheckout(targetPlanCode, successUrl, cancelUrl);
      window.location.assign(response.checkoutUrl);
    });
  };

  const selectWorkspace = (workspaceId: number) => {
    if (workspaceId > 0 && workspaceAccountKeyRef.current === accountKey) {
      setWorkspaceLoadFailure(null);
      setWorkspaceListAccountKey(accountKey);
    }
    setWorkspaceMenuAnchor(null);
    setWorkspaceSearch('');
    setSelectedWorkspaceId(workspaceId);
    setIsMobileNavigationOpen(false);
  };

  const openCreateWorkspaceDialog = () => {
    setIsMobileNavigationOpen(false);
    setWorkspaceMenuAnchor(null);
    setWorkspaceSearch('');
    setWorkspaceDialogError('');
    setWorkspaceDraft({ description: '', name: '' });
    setWorkspaceDialogTarget(null);
    setWorkspaceDialogMode('create');
    setWorkspaceDialogOpen(true);
  };

  const openEditWorkspaceDialog = (workspace: WorkspaceDto | null = selectedWorkspace) => {
    if (!workspace) {
      return;
    }

    setWorkspaceMenuAnchor(null);
    setWorkspaceSearch('');
    setWorkspaceDialogError('');
    setWorkspaceDraft({
      description: workspace.description ?? '',
      name: workspace.name,
    });
    setWorkspaceDialogTarget(workspace);
    setWorkspaceDialogMode('edit');
    setWorkspaceDialogOpen(true);
  };

  const closeWorkspaceDialog = () => {
    if (workspaceSaveInFlight.current) return;
    setWorkspaceDialogOpen(false);
  };

  const viewPlans = () => {
    setWorkspaceMenuAnchor(null);
    setWorkspaceSearch('');
    closeWorkspaceDialog();
    setBillingDenied(null);
    goToPage('account');
  };

  const requestArchiveWorkspace = (workspace: WorkspaceDto | null = selectedWorkspace) => {
    if (!workspace || activeWorkspaceCount <= 1) {
      return;
    }

    setWorkspaceMenuAnchor(null);
    setWorkspaceSearch('');
    setWorkspaceArchiveTarget(workspace);
  };

  const saveWorkspaceDialog = async () => {
    if (!api || !workspaceDialogMode || workspaceSaveInFlight.current || (workspaceDialogMode === 'create' && workspaceCreateUncertain)) {
      return;
    }

    const name = workspaceDraft.name.trim();
    const description = workspaceDraft.description.trim();
    if (!name) {
      setWorkspaceDialogError('Workspace name is required.');
      return;
    }

    const attempt = Symbol('workspace-save');
    const owned = () => workspaceSaveInFlight.current === attempt && workspaceSaveOwner.current.api === api && workspaceSaveOwner.current.accountKey === accountKey;
    const verifyOwner = () => { if (!owned()) throw new DOMException('Workspace owner changed.', 'AbortError'); };
    workspaceSaveInFlight.current = attempt;
    setWorkspaceSaving(true);
    setWorkspaceDialogError('');
    setWorkspaceSaveNotice('');
    try {
      const result = await saveWorkspaceEdit(api,
        workspaceDialogMode === 'edit' && workspaceDialogTarget ? { ...workspaceDialogTarget, description, name } : { description, name },
        saved => {
          setWorkspaceDialogTarget(saved);
          setWorkspaceDialogMode('edit');
          setWorkspaceLoadFailure(null);
          setWorkspaceListAccountKey(accountKey);
          setWorkspaces(current => [...current.filter(item => item.id !== saved.id).slice(0, 50), saved]);
          setSelectedWorkspaceId(saved.id);
          setWorkspaceRevision(current => current + 1);
          setWorkspaceDialogOpen(false);
        }, verifyOwner);
      if (result.window) {
        setWorkspaces(result.window.items);
        setActiveWorkspaceCount(result.window.totalCount);
      } else {
        setWorkspaceSaveNotice(`Workspace saved. The list could not be refreshed: ${result.refreshError} Refresh Workspaces to check it; do not create it again.`);
      }
    } catch (failure) {
      if (!owned()) return;
      if (failure instanceof WorkspaceCreateUncertainError) setWorkspaceCreateUncertain(true);
      setWorkspaceDialogError(independent && failure instanceof KanbanApiError && failure.status === 402 && selfHosted
        ? 'The server’s workspace limit was reached. Contact your administrator.'
        : failure instanceof Error ? failure.message : 'The workspace could not be saved.');
    } finally {
      if (workspaceSaveInFlight.current === attempt) {
        workspaceSaveInFlight.current = null;
        setWorkspaceSaving(false);
      }
    }
  };

  const confirmArchiveWorkspace = async () => {
    if (!api || !workspaceArchiveTarget) {
      return;
    }

    await run(async () => {
      await api.archiveWorkspace(workspaceArchiveTarget.id);
      const loaded = await loadWorkspaceWindow(api, [selectedWorkspaceId], new AbortController().signal);
      setWorkspaces(loaded.items);
      setActiveWorkspaceCount(loaded.totalCount);
      setSelectedWorkspaceId(loaded.selected?.id ?? 0);
      setWorkspaceRevision((current) => current + 1);
      setWorkspaceArchiveTarget(null);
    });
  };

  const restoreWorkspace = async (workspace: WorkspaceDto) => {
    if (!api) return;
    await run(async () => {
      await api.restoreWorkspace(workspace.id);
      const loaded = await loadWorkspaceWindow(api, [selectedWorkspaceId], new AbortController().signal);
      setWorkspaces(loaded.items);
      setActiveWorkspaceCount(loaded.totalCount);
      setWorkspaceRevision((current) => current + 1);
    });
  };

  const workspaceDeleted = async (workspaceId: number) => {
    if (!api) return;
    const loaded = await loadWorkspaceWindow(api, selectedWorkspaceId === workspaceId ? [] : [selectedWorkspaceId], new AbortController().signal);
    setWorkspaces(loaded.items);
    setActiveWorkspaceCount(loaded.totalCount);
    setSelectedWorkspaceId(loaded.selected?.id ?? 0);
    setWorkspaceRevision((current) => current + 1);
  };

  const drawerUsesActiveWorkspace = !selectedTaskWorkspaceId || selectedTaskWorkspaceId === selectedWorkspaceId;
  const drawerBoards = drawerUsesActiveWorkspace ? boards : drawerWorkspaceData?.boards ?? [];
  const drawerColumnsByBoard = drawerUsesActiveWorkspace ? columnsByBoard : drawerWorkspaceData?.columnsByBoard ?? new Map<number, ColumnDto[]>();
  const drawerTaskLists = drawerUsesActiveWorkspace ? taskLists : drawerWorkspaceData?.taskLists ?? [];
  const drawerTagCatalog = drawerUsesActiveWorkspace ? tagCatalog : drawerWorkspaceData?.tagCatalog ?? [];
  const drawerWorkspaceName =
    drawerUsesActiveWorkspace
      ? selectedWorkspace?.name
      : drawerWorkspaceData?.workspaceName ||
        (selectedTask as (TaskDto & { workspaceName?: string }) | null)?.workspaceName ||
        workspaces.find((workspace) => workspace.id === selectedTaskWorkspaceId)?.name;
  const drawerBoardName =
    drawerBoards.find((board) => board.id === selectedTask?.boardId)?.name ||
    (selectedTask as (TaskDto & { boardName?: string }) | null)?.boardName ||
    '';
  const renderPrimaryNavigationContent = ({
    controlsId,
    isExpanded,
    onToggle,
    toggleLabel,
  }: {
    controlsId: string;
    isExpanded: boolean;
    onToggle: () => void;
    toggleLabel: string;
  }) => (
    <>
      <div className="rail-brand-row">
        <span className="rail-logo"><img alt="" src="/kanban-tasker-logo.png" /></span>
        <Tooltip disableInteractive placement="right" title={toggleLabel}>
          <button
            aria-controls={controlsId}
            aria-expanded={isExpanded}
            aria-label={toggleLabel}
            className="rail-toggle"
            onClick={onToggle}
            type="button"
          >
            {isExpanded ? <ChevronsLeft size={19} /> : <ChevronsRight size={19} />}
          </button>
        </Tooltip>
      </div>
      <div className="rail-navigation">
        <Tooltip placement="right" title={isExpanded ? '' : selectedWorkspace?.name ?? 'Workspace'}>
          <span className="workspace-switcher-tooltip-anchor">
            <button
              aria-label="Switch or manage workspace"
              className="workspace-switcher-button"
              disabled={isWorkspaceSwitcherDisabled}
              onClick={(event) => setWorkspaceMenuAnchor(event.currentTarget)}
              type="button"
            >
              <Layers3 size={20} />
              <span className="workspace-switcher-copy">
                <strong>{selectedWorkspace?.name ?? (isBillingLoading ? 'Loading...' : 'Workspace')}</strong>
                {selectedWorkspace?.description ? <small>{selectedWorkspace.description}</small> : null}
              </span>
              <ChevronDown className="workspace-switcher-chevron" size={16} />
            </button>
          </span>
        </Tooltip>
        {navItems.filter(item => !(hideAssistant && item.key === 'ai')).map((item) => (
          <Tooltip key={item.key} placement="right" title={isExpanded ? '' : item.label}>
            <button
              aria-current={page === item.key ? 'page' : page === 'microsoft-todo' && item.key === 'account' ? 'location' : undefined}
              className={page === item.key || (page === 'microsoft-todo' && item.key === 'account') ? 'active' : ''}
              data-page={item.key}
              onClick={() => {
                goToPage(item.key);
                setIsMobileNavigationOpen(false);
              }}
              type="button"
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          </Tooltip>
        ))}
      </div>
      <div className="rail-actions">
        <Tooltip
          onClose={() => setIsThemeTooltipOpen(false)}
          onOpen={() => {
            if (!isExpanded && requestedThemeMode === appliedThemeMode) {
              setIsThemeTooltipOpen(true);
            }
          }}
          open={!isExpanded && isThemeTooltipOpen}
          placement="right"
          title={appliedThemeMode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          <button
            aria-label={appliedThemeMode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            className="rail-theme-toggle"
            onClick={toggleThemeMode}
            type="button"
          >
            {appliedThemeMode === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
            <span>{appliedThemeMode === 'dark' ? 'Light theme' : 'Dark theme'}</span>
          </button>
        </Tooltip>
        <Tooltip placement="right" title={isExpanded ? '' : 'Sign out'}>
          <button
            className="rail-signout"
            onClick={() => {
              setIsMobileNavigationOpen(false);
              void signOut();
            }}
            type="button"
          >
            <LogOut size={20} />
            <span>Sign out</span>
          </button>
        </Tooltip>
      </div>
    </>
  );

  return (
    <ThemeProvider theme={theme}>
      <TagColorsProvider api={api ?? undefined} workspaceId={selectedWorkspaceId} revision={tagRevision}>
      <CssBaseline />
      <DeletionRecoveryNotice recovery={deletionRecovery} signedIn={Boolean(accountApi)} />
      {env.DEPLOYMENT_ENVIRONMENT.toLowerCase() === 'staging' && (
        <Box aria-label="Staging environment" className="staging-environment-badge" role="status">
          Staging
        </Box>
      )}
      {accountApi && deletionRecovery.marker?.accountKey === accountKey ? (
        <Box component="main" aria-label="Account deletion pending" sx={{ minHeight: '100dvh' }} />
      ) : mcpContinuation.request && accountApi && !isLocalDevAuthMode && deletionRecovery.discoveryStatus === 'unavailable' ? (
        <Box component="main" sx={{ maxWidth: 540, mx: 'auto', p: 3 }}>
          <Alert severity="warning">We couldn’t check your account status. Try again before reviewing this connection.</Alert>
          <Button onClick={deletionRecovery.retryDiscovery}>Try again</Button>
          <Button onClick={mcpContinuation.cancel}>Return to Kanban</Button>
        </Box>
      ) : mcpContinuation.request && accountApi && !isLocalDevAuthMode && deletionRecovery.discoveryStatus === 'checking' ? (
        <Box component="main" role="status" sx={{ p: 3 }}>Checking your account…</Box>
      ) : mcpContinuation.active && (!mcpContinuation.request || kanbanSession || isLocalDevAuthMode) ? (
        <McpConnectPage
          apiBase={apiBaseUrl}
          request={mcpContinuation.request}
          account={displayAccountName}
          developmentAuth={isLocalDevAuthMode}
          onContinue={mcpContinuation.clear}
          onCancel={mcpContinuation.cancel}
        />
      ) : !api && (browserSessionSnapshot.status === 'loading' || isCompletingMicrosoftSignIn) ? (
        <Box component="main" className="signin-page" sx={{ justifyContent: 'center' }}>
          <Box role="status" aria-label="Loading Kanban Tasker" sx={{ display: 'grid', justifyItems: 'center', gap: 2 }}>
            <img alt="" src="/kanban-tasker-logo.png" width={40} height={40} />
            <Typography color="text.secondary">Loading Kanban Tasker…</Typography>
          </Box>
        </Box>
      ) : !api ? (
        <SignInPage
          error={signInError}
          getGoogleChallenge={getGoogleLoginChallenge}
          isGoogleReady={browserSessionSnapshot.status === 'unauthenticated'}
          isSigningIn={isSigningIn || browserSessionSnapshot.status === 'loading'}
          onAppleSignIn={signInWithApple}
          onGoogleAttempt={clearGoogleSignInError}
          onGoogleCredential={signInWithGoogle}
          onGoogleError={handleGoogleSignInError}
          onSignIn={signIn}
          onToggleTheme={toggleThemeMode}
          themeMode={appliedThemeMode}
        />
      ) : (
        <div className={`shell ${!isCompactNavigation && isRailExpanded ? 'rail-expanded' : ''}`}>
          <a className="skip-navigation" href="#main-workspace" onClick={event => jumpToSection(event, 'main-workspace')}>
            Skip to main content
          </a>
          {isCompactNavigation ? (
            <>
              <aside aria-label="Primary navigation" className="rail compact-navigation-rail" id="app-navigation-rail">
                {renderPrimaryNavigationContent({
                  controlsId: 'app-navigation-drawer',
                  isExpanded: false,
                  onToggle: () => setIsMobileNavigationOpen(true),
                  toggleLabel: 'Expand navigation',
                })}
              </aside>
              <Drawer
                anchor="left"
                className="mobile-navigation-drawer"
                ModalProps={{ keepMounted: true }}
                onClose={() => setIsMobileNavigationOpen(false)}
                open={isMobileNavigationOpen}
              >
                <aside aria-label="Primary navigation" className="rail mobile-navigation-rail" id="app-navigation-drawer">
                  {renderPrimaryNavigationContent({
                    controlsId: 'app-navigation-drawer',
                    isExpanded: true,
                    onToggle: () => setIsMobileNavigationOpen(false),
                    toggleLabel: 'Close navigation',
                  })}
                </aside>
              </Drawer>
            </>
          ) : (
            <aside aria-label="Primary navigation" className="rail" id="app-navigation">
              {renderPrimaryNavigationContent({
                controlsId: 'app-navigation',
                isExpanded: isRailExpanded,
                onToggle: () => setIsRailExpanded((current) => !current),
                toggleLabel: isRailExpanded ? 'Collapse navigation' : 'Expand navigation',
              })}
            </aside>
          )}

          <WorkspaceSwitcherPopover
            anchor={workspaceMenuAnchor}
            api={api}
            isBusy={isBillingLoading}
            isLocked={isWorkspaceLocked}
            onClose={() => {
              setWorkspaceMenuAnchor(null);
              setWorkspaceSearch('');
            }}
            onCreate={openCreateWorkspaceDialog}
            onManage={() => {
              setWorkspaceMenuAnchor(null);
              setWorkspaceSearch('');
              goToPage('workspaces');
              setIsMobileNavigationOpen(false);
            }}
            onSearchChange={setWorkspaceSearch}
            onSelect={selectWorkspace}
            search={workspaceSearch}
            selectedWorkspaceId={selectedWorkspaceId}
            workspaces={workspaces}
          />

          <WorkspaceEditorDialog
            draft={workspaceDraft}
            error={workspaceDialogError || (workspaceDialogMode === 'create' && workspaceCreateUncertain ? new WorkspaceCreateUncertainError().message : '')}
            isBusy={isBillingLoading || workspaceSaving}
            saveDisabled={workspaceDialogMode === 'create' && workspaceCreateUncertain}
            mode={workspaceDialogMode ?? 'create'}
            onChange={(draft) => {
              setWorkspaceDialogError('');
              setWorkspaceDraft(draft);
            }}
            onClose={closeWorkspaceDialog}
            onSave={() => void saveWorkspaceDialog()}
            open={workspaceDialogOpen}
          />

          <Dialog onClose={() => setWorkspaceArchiveTarget(null)} open={Boolean(workspaceArchiveTarget)}>
            <DialogTitle>Archive workspace?</DialogTitle>
            <DialogContent>
              <DialogContentText>
                Archive "{workspaceArchiveTarget?.name}"? Its boards and lists stay stored, and you can restore it from the Archived tab.
                {workspaceArchiveTarget?.id === selectedWorkspaceId ? ' Another active workspace will become current.' : ''}
              </DialogContentText>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setWorkspaceArchiveTarget(null)}>Cancel</Button>
              <Button color="warning" disabled={isBillingLoading} onClick={() => void confirmArchiveWorkspace()} variant="contained">
                Archive
              </Button>
            </DialogActions>
          </Dialog>

          <main className="workspace" id="main-workspace" tabIndex={-1}>
            {workspaceSaveNotice && <Alert severity="warning" onClose={() => setWorkspaceSaveNotice('')}>{workspaceSaveNotice}</Alert>}
            {!isWorkspaceLocked && taskLinkFailure?.key === taskLinkKey && taskLinkFailure && (
              <TaskLinkNotice
                failure={taskLinkFailure.failure}
                onDismiss={() => goToPage('boards', { replace: true })}
                onRetry={() => setTaskLinkAttempt((attempt) => attempt + 1)}
              />
            )}
            {activeAnnouncements[0] ? (
              <AppAnnouncementBanner
                announcement={activeAnnouncements[0]}
                onDismiss={() => void dismissAnnouncement(activeAnnouncements[0])}
              />
            ) : null}
            {page !== 'account' && (page !== 'workspaces' || billingUiState === 'auth_required' || !api) && isWorkspaceLocked && (
              <SubscriptionRequiredPage
                authError={authError}
                billingError={billingError}
                billingState={billingUiState}
                denied={billingDenied}
                isLoading={isBillingLoading}
                onOpenAccount={() => goToPage('account')}
                onDownloadWorkspaces={api && billingUiState !== 'auth_required' ? () => goToPage('workspaces') : undefined}
                onRefresh={() => void run(async () => {
                  await refreshAccessAndWorkspace(true);
                })}
                onSignInAgain={() => void signInAgain()}
                onSubscribe={() => void startCheckout()}
                primaryPlan={workspaceOffer}
              />
            )}
            <BillingLimitDialog
              denied={billingDenied}
              onClose={() => setBillingDenied(null)}
              onViewPlans={selfHosted || independent ? undefined : viewPlans}
              open={Boolean(billingDenied && !isWorkspaceLocked)}
            />
            {page === 'home' && !isWorkspaceLocked && (
              <HomePage
                workspaceName={selectedWorkspace?.name}
                workspaceReady={workspaceListAccountKey === accountKey}
                workspaceError={workspaceLoadFailure?.accountKey === accountKey ? workspaceLoadFailure.message : undefined}
                onRetryWorkspace={() => void run(() => refreshAccessAndWorkspace(true))}
                onOpenWorkspaces={() => goToPage('workspaces')}
                agendaRefreshKey={agendaRefreshKey}
                agendaAllWorkspaces={agendaAllWorkspaces}
                api={api}
                boards={boards}
                columnsByBoard={columnsByBoard}
                onOpenListItem={(listId, itemId, workspaceId) => {
                  if (workspaceId && workspaceId !== selectedWorkspaceId) {
                    setSelectedWorkspaceId(workspaceId);
                    api.setWorkspaceId(workspaceId);
                    void loadWorkspace(undefined, true, workspaceId);
                  }
                  setPendingListItemOpen({ itemId, listId, requestId: Date.now() });
                  goToPage('lists');
                }}
                onOpenTask={openTask}
                selectedOpenTaskKey={openTaskKey}
                onStartTask={startTask}
                selectedWorkspaceId={selectedWorkspaceId}
                tagCatalog={tagCatalog}
                taskLists={taskLists}
                tasks={tasks}
              />
            )}
            {page === 'workspaces' && api && billingUiState !== 'auth_required' && (canLoadWorkspace || (isWorkspaceLocked && (billingSnapshotApi === api || Boolean(billingError)))) && (
              <WorkspacesPage
                key={accountKey}
                activeWorkspaces={workspaces}
                api={api}
                exportOnly={isWorkspaceLocked}
                showBilling={!selfHosted && (!independent || (billingSnapshotApi === api && billingSnapshot.billingEnabled === true))}
                isBusy={isBusy || isBillingLoading}
                onArchive={requestArchiveWorkspace}
                onCreate={openCreateWorkspaceDialog}
                onEdit={openEditWorkspaceDialog}
                onDeleted={workspaceDeleted}
                onRestore={restoreWorkspace}
                onSwitch={selectWorkspace}
                revision={workspaceRevision}
                selectedWorkspaceId={selectedWorkspaceId}
              />
            )}
            {page === 'boards' && !isWorkspaceLocked && (
              <BoardPage
                api={api}
                workspaceId={selectedWorkspaceId}
                dataRevision={workspaceRequestIdRef.current + agendaRefreshKey}
                boards={boards}
                columns={selectedColumns}
                error={boardSelection.error || error}
                readRetryAt={retryAt}
                hasLoadedWorkspace={hasLoadedWorkspace}
                isBusy={isBusy || boardSelection.loading}
                onBoardDelete={(board) => api && run(async () => { await api.deleteBoard(board.id); await loadWorkspace(undefined, true); })}
                onBoardSave={async (board) => {
                  if (!api) {
                    return false;
                  }

                  const saved = await run(async () => {
                    const result = await api.saveBoard({ ...board, name: board.name.trim() });
                    await loadWorkspace(result.id, true);
                    return result;
                  });
                  return saved !== undefined;
                }}
                onMoveTask={async (task, request, paged) => {
                  if (!api) {
                    return;
                  }

                  const owner = boardMoveOwnerRef.current;
                  const ownsMove = () => boardMoveOwnerRef.current === owner;
                  setTasks((current) => optimisticallyMoveTask(current, task, request));
                  try {
                    const result = await api.moveTask(task.id, request, owner.workspaceId);
                    if (!ownsMove()) return result;
                    setTasks((current) => applyMoveResult(current, result));
                    return result;
                  } catch (exception) {
                    if (!ownsMove()) return;
                    setTasks((current) => current);
                    if (exception instanceof KanbanApiAuthError) {
                      setError(exception.message);
                    } else if (exception instanceof KanbanApiError && exception.status === 402) {
                      handleBillingDenied(exception);
                      setError('');
                    } else if (!paged) {
                      setError(exception instanceof Error ? exception.message : 'Task move failed.');
                    }
                    throw exception;
                  }
                }}
                onOpenTask={openTask}
                onRefresh={() => run(async () => {
                  const owner = boardMoveOwnerRef.current;
                  if (selectedWorkspaceId) await loadWorkspace(undefined, true);
                  else {
                    const selected = await loadWorkspaces();
                    if (!selected) return false;
                    await loadWorkspace(undefined, true, selected.id);
                  }
                  return boardMoveOwnerRef.current === owner;
                })}
                onSelectBoard={(boardId) => void boardSelection.select(boardId)}
                onStartTask={startTask}
                onStepToggle={toggleBoardCardStep}
                selectedBoardId={selectedBoardId}
                tagCatalog={tagCatalog}
                tasks={selectedTasks}
              />
            )}
            {page === 'lists' && !isWorkspaceLocked && (
              <ListsPage
                key={selectedWorkspaceId}
                api={api}
                boards={boards}
                columnsByBoard={columnsByBoard}
                onOpenTargetHandled={() => setPendingListItemOpen(null)}
                onListsChanged={setTaskLists}
                onTaskCopied={async () => {
                  const current = listCopyContextRef.current;
                  if (current.api !== api || current.accountKey !== accountKey || current.workspaceId !== selectedWorkspaceId) return;
                  await loadWorkspace(undefined, true);
                }}
                openTarget={pendingListItemOpen}
                workspaceId={selectedWorkspaceId}
              />
            )}
            {page === 'overview' && !isWorkspaceLocked && <OverviewPage agendaRefreshKey={agendaRefreshKey} agendaAllWorkspaces={agendaAllWorkspaces} api={api} boards={boards} columnsByBoard={columnsByBoard} onOpenTask={openTask} selectedOpenTaskKey={openTaskKey} selectedWorkspaceId={selectedWorkspaceId} tagCatalog={tagCatalog} tasks={tasks} />}
            {page === 'calendar' && !isWorkspaceLocked && <TaskCalendarPage agendaRefreshKey={agendaRefreshKey} agendaAllWorkspaces={agendaAllWorkspaces} api={api} boards={boards} columnsByBoard={columnsByBoard} onOpenTask={openTask} onStartTask={startTask} selectedWorkspaceId={selectedWorkspaceId} tagCatalog={tagCatalog} tasks={tasks} />}
            {page === 'scheduler' && !isWorkspaceLocked && <SchedulerPage agendaRefreshKey={agendaRefreshKey} agendaAllWorkspaces={agendaAllWorkspaces} api={api} boards={boards} columnsByBoard={columnsByBoard} onOpenTask={openTask} onStartTask={startTask} selectedWorkspaceId={selectedWorkspaceId} tagCatalog={tagCatalog} tasks={tasks} />}
            {page === 'microsoft-todo' && independent && <Alert severity="info">Microsoft To Do is not configured on this server.</Alert>}
            {page === 'microsoft-todo' && !independent && !isWorkspaceLocked && api && (
              <MicrosoftTodoPage
                accountKey={accountKey}
                api={api}
                currentWorkspaceId={selectedWorkspaceId}
                isMicrosoftTodoAllowed={billingSnapshot.entitlements?.features['integrations.microsoft_todo'] !== false}
                onBackToAccount={() => goToPage('account')}
                onImported={async () => {
                  await loadWorkspace(selectedBoardId, true, selectedWorkspaceId);
                }}
                workspaces={workspaces}
              />
            )}
            {page === 'ai' && selfHosted && canLoadWorkspace && hideAssistant && <Alert severity="info">AI is disabled by your server administrator.</Alert>}
            {page === 'ai' && canLoadWorkspace && !hideAssistant && !isWorkspaceLocked && (
              <AiPage
                key={JSON.stringify([accountKey, apiOwnerEpoch])}
                accountName={displayAccountName}
                signInLabel={formatSessionSignInLabel(kanbanSession?.user)}
                api={api}
                isAiAllowed={billingSnapshot.entitlements?.features.ai_assistant !== false}
                billingState={billingUiState}
                boards={boards}
                columnsByBoard={columnsByBoard}
                creditTopUpPlans={sortedCreditTopUpPlans(independent
                  ? billingSnapshot.plans.filter(plan => isServerCreditPack(plan) && plan.checkoutAvailable === true)
                  : billingSnapshot.plans)}
                checkoutSearch={location.search}
                onBillingChanged={refreshAssistantAccess}
                onBuyCredits={(planCode) => void startCreditTopUp(planCode, 'ai')}
                onWorkspaceChanged={async () => {
                  await loadWorkspace(selectedBoardId, true, selectedWorkspaceId);
                }}
                onOpenAccount={() => goToPage('account')}
                selectedWorkspaceId={selectedWorkspaceId}
                tasks={tasks}
                usageSummary={billingSnapshot.usageSummary}
                aiCredits={billingSnapshot.aiCredits}
              />
            )}
            {page === 'account' && (
              <AccountPage
                key={JSON.stringify([accountKey, apiOwnerEpoch])}
                accountName={displayAccountName}
                api={api}
                agendaAllWorkspaces={agendaAllWorkspaces}
                authError={authError}
                checkoutSearch={location.search}
                initialSnapshot={billingSnapshotApi === api ? billingSnapshot : {
                  entitlements: null, plans: [], status: null, usageSummary: null, storageUsage: null, aiCredits: null,
                }}
                kanbanUser={kanbanSession?.user ?? null}
                onBillingChanged={handleAccountBillingChanged}
                onBillingContactChanged={updateKanbanUser}
                onAgendaAllWorkspacesChanged={setAgendaAllWorkspaces}
                onLinkApple={linkAppleIdentity}
                getGoogleLinkChallenge={getGoogleLinkChallenge}
                onLinkGoogleCredential={linkGoogleIdentity}
                onGoogleReauthorizeAndUnlink={googleReauthorizeAndUnlink}
                onLinkMicrosoft={linkMicrosoftIdentity}
                onUnlinkIdentity={unlinkIdentity}
                onDeleteAccount={deletionRecovery.begin}
                onAuthorizeDeletion={deletionRecovery.authorizeApple}
                deletionAppleReady={deletionRecovery.appleReady}
                onSignInAgain={() => void signInAgain()}
                onSignOut={signOut}
                selectedWorkspaceId={selectedWorkspaceId}
              />
            )}
          </main>

          <TaskDrawer
            api={api ?? undefined}
            workspaceId={selectedTaskWorkspaceId || selectedWorkspaceId}
            attachmentBusyId={taskAttachments.busyAttachmentId}
            attachmentDisabledReason={attachmentDisabledReason}
            attachmentError={taskAttachments.error}
            attachmentUploadItems={taskAttachments.uploadItems}
            attachments={taskAttachments.attachments}
            attachmentReceipts={taskAttachments.receipts}
            attachmentsReady={taskAttachments.ready}
            attachmentTotalCount={taskAttachments.totalCount}
            canLoadMoreAttachments={taskAttachments.canLoadMore}
            canLoadPreviousAttachments={taskAttachments.canLoadPrevious}
            attachmentsRetryAt={taskAttachments.retryAt}
            attachmentsAccessDenied={taskAttachments.accessDenied}
            onLoadPreviousAttachments={taskAttachments.loadPreviousAttachments}
            onAttachmentViewportReader={taskAttachments.bindViewport}
            attachmentsRefreshRequired={taskAttachments.refreshRequired}
            onLoadMoreAttachments={anchor => void taskAttachments.loadMoreAttachments(anchor)}
            onRestartAttachments={() => void taskAttachments.restartAttachments()}
            attachmentsAnchored={taskAttachments.isAnchoredWindow}
            attachmentRestoration={taskAttachments.restoration}
            activityEntries={taskActivity.page?.items ?? []}
            activityReceipts={taskActivity.receipts}
            activityTotalCount={taskActivity.page?.totalCount}
            activityError={taskActivity.page?.error || activityError}
            activityReady={Boolean(taskActivity.page?.loaded)}
            activityAccessDenied={taskActivity.page?.accessDenied}
            activityRetryAt={taskActivity.page?.retryAt}
            canLoadMoreActivity={taskActivity.page?.hasMore}
            canLoadPreviousActivity={taskActivity.page?.hasPrevious}
            activityRefreshRequired={taskActivity.page?.refreshRequired}
            activityRestoration={taskActivity.restoration}
            onActivityViewportReader={taskActivity.bindViewport}
            onLoadMoreActivity={taskActivity.more}
            onLoadPreviousActivity={taskActivity.previous}
            boardName={drawerBoardName}
            boards={drawerBoards}
            columnsByBoard={drawerColumnsByBoard}
            isAttachmentsLoading={taskAttachments.isLoading}
            isActivityLoading={taskActivity.page?.loading ?? false}
            isMetadataLoading={!drawerUsesActiveWorkspace && Boolean(drawerWorkspaceData?.isLoading)}
            metadataError={!drawerUsesActiveWorkspace ? drawerWorkspaceData?.error ?? '' : ''}
            isBusy={isBusy}
            onArchive={archiveTask}
            onClose={closeTaskDrawer}
            onCopyToList={copyTaskToList}
            onDelete={deleteTask}
            onDeleteActivity={deleteActivity}
            onCancelAttachmentUpload={taskAttachments.cancelUpload}
            onDeleteAttachment={taskAttachments.deleteAttachment}
            onDownloadAttachment={taskAttachments.downloadAttachment}
            onDeleteStep={deleteStep}
            onDeleteTag={deleteTag}
            onOpenWorkspace={selectedTaskWorkspaceId && selectedTaskWorkspaceId !== selectedWorkspaceId ? () => void openSelectedTaskWorkspace() : undefined}
            onRemoveAttachmentUpload={taskAttachments.removeUpload}
            onRetryAttachmentUpload={taskAttachments.retryUpload}
            onSave={saveTask}
            onSaveActivity={saveActivity}
            onSaveStep={saveStep}
            onSaveTag={saveTag}
            onUploadAttachments={taskAttachments.uploadAttachments}
            open={isTaskDrawerOpen}
            steps={taskSteps.page?.items ?? []}
            stepTotalCount={taskSteps.page?.totalCount}
            stepCompletedCount={taskSteps.page?.stepCounts?.completedCount}
            stepsLoading={taskSteps.page?.loading ?? false}
            stepsError={taskSteps.page?.error ?? ''}
            stepsRefreshRequired={taskSteps.page?.refreshRequired ?? false}
            stepsAnchored={taskSteps.page?.isAnchoredWindow ?? false}
            stepRestoration={taskSteps.restoration}
            canLoadMoreSteps={taskSteps.page?.hasMore ?? false}
            canLoadPreviousSteps={taskSteps.page?.hasPrevious ?? false}
            stepsRetryAt={taskSteps.page?.retryAt}
            stepsAccessDenied={taskSteps.page?.accessDenied}
            onStepViewportReader={taskSteps.bindViewport}
            onLoadPreviousSteps={taskSteps.previous}
            onLoadMoreSteps={taskSteps.more}
            onRestartSteps={taskSteps.start}
            tagCatalog={drawerTagCatalog}
            taskLists={drawerTaskLists}
            task={selectedTask}
            workspaceName={drawerWorkspaceName}
          />
          {taskArchiveNotice ? (
            <Snackbar
              action={
                taskArchiveNotice.kind === 'archived' ? (
                  <Button color="primary" disabled={isBusy} onClick={() => void undoArchiveTask()} size="small">
                    Undo
                  </Button>
                ) : undefined
              }
              anchorOrigin={{ horizontal: 'center', vertical: 'bottom' }}
              autoHideDuration={6000}
              key={`${taskArchiveNotice.kind}-${taskArchiveNotice.task.id}-${taskArchiveNotice.workspaceId}`}
              message={taskArchiveNoticeMessage}
              onClose={(_, reason) => {
                if (reason !== 'clickaway') {
                  setTaskArchiveNotice(null);
                }
              }}
              open
            />
          ) : null}
          <Snackbar
            anchorOrigin={{ horizontal: 'center', vertical: 'top' }}
            autoHideDuration={5000}
            message={announcementStatus}
            onClose={(_, reason) => {
              if (reason !== 'clickaway') {
                setAnnouncementStatus('');
              }
            }}
            open={Boolean(announcementStatus)}
          />
        </div>
      )}
      </TagColorsProvider>
    </ThemeProvider>
  );
}

function pageFromPath(pathName: string): Page {
  const segment = pathName.replace(/^\/+/, '').split('/')[0]?.toLowerCase();
  if (
    segment === 'workspaces' ||
    segment === 'boards' ||
    segment === 'lists' ||
    segment === 'overview' ||
    segment === 'calendar' ||
    segment === 'scheduler' ||
    segment === 'microsoft-todo' ||
    segment === 'ai' ||
    segment === 'account'
  ) {
    return segment;
  }
  return 'home';
}

function pathFromPage(page: Page) {
  return page === 'home' ? '/' : `/${page}`;
}

function isKnownPagePath(pathName: string) {
  if (pathName === '/mcp/connect') return true;

  const relativePath = pathName.replace(/^\/+/, '');
  if (!relativePath) {
    return true;
  }

  const segment = relativePath.split('/', 1)[0]?.toLowerCase();
  if (segment === 'auth') {
    return relativePath.toLowerCase().startsWith('auth/callback');
  }

  return segment === 'boards' ||
    segment === 'workspaces' ||
    segment === 'lists' ||
    segment === 'overview' ||
    segment === 'calendar' ||
    segment === 'scheduler' ||
    segment === 'microsoft-todo' ||
    segment === 'ai' ||
    segment === 'account';
}

function readAuthCallbackCode(search: string, hash: string) {
  return readAuthCallbackValue(search, hash, 'code');
}

function readAuthCallbackValue(search: string, hash: string, name: string) {
  const queryValue = new URLSearchParams(search).get(name);
  if (queryValue) {
    return queryValue;
  }

  const trimmedHash = hash.startsWith('#') ? hash.slice(1) : hash;
  return new URLSearchParams(trimmedHash).get(name);
}

function formatAppleAuthError(code: string, message: string) {
  if (code === 'environment_access_denied') {
    return 'This environment is restricted to approved testers.';
  }

  if (code === 'identity_link_conflict') {
    return 'That Apple sign-in method is already linked to another Kanban account.';
  }

  return message || 'Apple sign-in could not be completed. Try again.';
}

function identityReauthorizationCallbackMessage(code: string | null) {
  switch (code) {
    case 'identity_reauthentication_expired':
      return 'Identity verification expired. Verify again before removing this sign-in method.';
    case 'identity_reauthentication_wrong_identity':
      return 'Use a different linked sign-in method to verify this removal.';
    case 'last_identity':
      return 'Link another sign-in method before removing this one.';
    default:
      return 'Identity verification could not be completed. Try again.';
  }
}

function isEnvironmentAccessDenied(exception: unknown) {
  return exception instanceof KanbanApiError &&
    exception.status === 403 &&
    exception.code === 'environment_access_denied';
}

function SubscriptionRequiredPage({
  authError,
  billingError,
  billingState,
  denied,
  isLoading,
  onOpenAccount,
  onDownloadWorkspaces,
  onRefresh,
  onSignInAgain,
  onSubscribe,
  primaryPlan,
}: {
  authError: string;
  billingError: string;
  billingState: BillingUiState;
  denied: BillingDeniedState;
  isLoading: boolean;
  onOpenAccount: () => void;
  onDownloadWorkspaces?: () => void;
  onRefresh: () => void;
  onSignInAgain: () => void;
  onSubscribe: () => void;
  primaryPlan?: BillingPlan;
}) {
  if (independent && (billingState === 'auth_required' || billingState === 'unavailable')) {
    const needsSignIn = billingState === 'auth_required';
    return (
      <div className="page-frame subscription-required-page">
        <Box className="subscription-gate-card">
          <Typography variant="h1">{needsSignIn ? 'Sign in again to load your workspace.' : 'Workspace access is temporarily unavailable.'}</Typography>
          <Typography color="text.secondary">Check your connection and try again. If the problem continues, contact your server administrator.</Typography>
          <Box className="subscription-gate-actions">
            {needsSignIn && <Button disabled={isLoading} onClick={onSignInAgain} variant="contained">Sign in again</Button>}
            <Button disabled={isLoading} onClick={onRefresh} variant="outlined">Refresh access</Button>
            {onDownloadWorkspaces && <Button onClick={onDownloadWorkspaces} variant="outlined">Download my workspaces</Button>}
            <Button onClick={onOpenAccount} variant="text">Account</Button>
          </Box>
        </Box>
      </div>
    );
  }
  const message = billingState === 'auth_required'
    ? 'Sign in again to load your workspace.'
    : billingState === 'past_due'
    ? independent ? 'Update your payment method to keep using this workspace.' : 'Update billing to keep using your cloud workspace.'
    : billingState === 'unavailable'
      ? 'Billing status is temporarily unavailable.'
      : independent ? 'Your current plan does not include workspace access.' : 'Subscribe to use your cloud workspace.';
  const chipLabel = billingState === 'auth_required'
    ? 'Sign in required'
    : billingState === 'unavailable'
      ? 'Billing unavailable'
      : 'Subscription required';

  return (
    <div className="page-frame subscription-required-page">
      <Box className="subscription-gate-card">
        <Chip color={billingState === 'unavailable' || billingState === 'auth_required' ? 'warning' : 'primary'} label={chipLabel} />
        <Typography variant="h1">{message}</Typography>
        <Typography color="text.secondary">
          {billingState === 'auth_required'
            ? 'Kanban has not been contacted yet because Microsoft token refresh failed in the browser.'
            : independent ? 'Review the plans available on this server or contact your administrator.'
            : 'Local/self-hosted mode stays open. This hosted cloud workspace requires an active `workspace_access` entitlement so your data and AI usage are covered by a plan.'}
        </Typography>
        {(authError || denied || billingError) && (
          <Alert severity={billingState === 'unavailable' ? 'warning' : 'info'}>
            {authError || denied?.message || billingError}
            {denied?.feature && ` (${denied.feature})`}
          </Alert>
        )}
        <Box className="subscription-gate-actions">
          {billingState === 'auth_required' ? (
            <Button disabled={isLoading} onClick={onSignInAgain} variant="contained">
              Sign in again
            </Button>
          ) : independent && !primaryPlan ? null : (
            <Button disabled={isLoading || !primaryPlan} onClick={onSubscribe} startIcon={<CreditCard size={16} />} variant="contained">
              {primaryPlan ? `Subscribe to ${primaryPlan.displayName || primaryPlan.planCode}` : 'Subscribe'}
            </Button>
          )}
          {billingState !== 'auth_required' && (
            <Button disabled={isLoading} onClick={onRefresh} variant="outlined">
              Refresh access
            </Button>
          )}
          {billingState === 'auth_required' && (
            <Button disabled={isLoading} onClick={onRefresh} variant="outlined">
              Retry silently
            </Button>
          )}
          {onDownloadWorkspaces && (
            <Button onClick={onDownloadWorkspaces} variant="outlined">Download my workspaces</Button>
          )}
          <Button onClick={onOpenAccount} variant="text">
            Account and billing
          </Button>
        </Box>
      </Box>
    </div>
  );
}

function resolveBillingUiState(snapshot: BillingSnapshot, isLoading: boolean, billingError: string, authError: string): BillingUiState {
  if (isLoading) {
    return 'loading';
  }

  if (authError) {
    return 'auth_required';
  }

  if (billingError || (independent && !snapshot.status)) {
    return 'unavailable';
  }

  if (isUnmeteredServer(snapshot)) return hasWorkspaceAccess(snapshot) ? 'disabled' : 'unavailable';
  if (snapshot.billingEnabled === false || snapshot.status?.subscriptionStatus === 'disabled') return 'unavailable';

  if (snapshot.status?.subscriptionStatus === 'past_due' || snapshot.status?.subscriptionStatus === 'unpaid') {
    return hasWorkspaceAccess(snapshot) ? 'active' : 'past_due';
  }

  return hasWorkspaceAccess(snapshot) ? 'active' : 'required';
}

function readRailPreference() {
  try {
    return localStorage.getItem('kanban-tasker:rail-expanded') === 'true';
  } catch {
    return false;
  }
}

function readThemePreference(): ThemeMode {
  try {
    return localStorage.getItem('kanban-tasker:theme') === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function readAgendaScopePreference() {
  try {
    return localStorage.getItem('kanban-tasker:agenda-all-workspaces') === 'true';
  } catch {
    return false;
  }
}

function writeRailPreference(isExpanded: boolean) {
  try {
    localStorage.setItem('kanban-tasker:rail-expanded', String(isExpanded));
  } catch {
    // Storage can be unavailable in restricted browser contexts; compact navigation still works.
  }
}

function writeThemePreference(mode: ThemeMode) {
  try {
    localStorage.setItem('kanban-tasker:theme', mode);
  } catch {
    // Storage can be unavailable in restricted browser contexts; the in-memory theme still works.
  }
}

function workspaceStorageKey(accountKey: string) {
  return `kanban-tasker:selected-workspace:${accountKey || 'anonymous'}`;
}

function applyMoveResult(current: TaskDto[], result: MoveTaskResultDto) {
  const orderById = new Map(result.affectedTasks.map((item) => [item.id, item]));
  return current.map((task) => {
    const order = orderById.get(task.id);
    const orderingPatch = order ? { category: order.category, positionKey: order.positionKey } : null;

    if (task.id === result.task.id) {
      return mergeMovedTask(task, result.task, orderingPatch);
    }

    return orderingPatch ? { ...task, ...orderingPatch } : task;
  });
}

function mergeMovedTask(current: TaskDto, moved: TaskDto, orderingPatch: Pick<TaskDto, 'category' | 'positionKey'> | null) {
  return {
    ...current,
    ...moved,
    ...orderingPatch,
    steps: current.steps,
  };
}

function patchTaskStepInTasks(current: TaskDto[], taskId: number, step: TaskStepDto) {
  return current.map((task) => (
    task.id === taskId
      ? { ...task, steps: patchTaskStepList(task.steps ?? [], step) }
      : task
  ));
}

function patchTaskStepList(current: TaskStepDto[], step: TaskStepDto) {
  const didPatch = current.some((item) => item.id === step.id);
  const next = didPatch
    ? current.map((item) => (item.id === step.id ? step : item))
    : [...current, step];

  return next.sort((left, right) => left.position - right.position || left.id - right.id);
}

function optimisticallyMoveTask(current: TaskDto[], movedTask: TaskDto, request: MoveTaskRequestDto) {
  const targetCategory = request.category?.trim() || movedTask.category;
  const targetColumnTasks = current
    .filter((task) => task.boardId === movedTask.boardId && task.category === targetCategory && !task.isArchived && task.id !== movedTask.id)
    .sort(compareTaskPosition);
  const beforeTask = request.beforeTaskId ? targetColumnTasks.find((task) => task.id === request.beforeTaskId) : undefined;
  const afterTask = request.afterTaskId ? targetColumnTasks.find((task) => task.id === request.afterTaskId) : undefined;
  const positionKey = estimatePositionKey(afterTask?.positionKey, beforeTask?.positionKey);

  return current.map((task) => (
    task.id === movedTask.id
      ? { ...task, category: targetCategory, positionKey }
      : task
  ));
}

function compareTaskPosition(left: TaskDto, right: TaskDto) {
  return (left.positionKey ?? 0) - (right.positionKey ?? 0) || left.id - right.id;
}

function estimatePositionKey(afterPositionKey?: number, beforePositionKey?: number) {
  const step = 1_000_000;
  if (afterPositionKey == null && beforePositionKey == null) {
    return step;
  }

  if (afterPositionKey == null) {
    return beforePositionKey != null ? beforePositionKey / 2 : step;
  }

  if (beforePositionKey == null) {
    return afterPositionKey + step;
  }

  return afterPositionKey + ((beforePositionKey - afterPositionKey) / 2);
}

function removeCheckoutReturnParams(search: string) {
  const params = new URLSearchParams(search);
  for (const key of ['checkout', 'provider', 'kind', 'session_id']) {
    params.delete(key);
  }

  const nextSearch = params.toString();
  return nextSearch ? `?${nextSearch}` : '';
}

export function useAsyncAction(onBillingDenied?: (exception: KanbanApiError) => void) {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string>('');
  const [retryAt, setRetryAt] = useState<number>();

  const run = useCallback(async <T,>(action: () => Promise<T>) => {
    setIsBusy(true);
    setError('');
    setRetryAt(undefined);
    try {
      return await action();
    } catch (exception) {
      if (exception instanceof KanbanApiError && exception.status === 429)
        setRetryAt(Date.now() + (exception.retryAfterMs ?? 60000));
      if (exception instanceof KanbanApiAuthError) {
        setError(exception.message);
      } else if (exception instanceof KanbanApiError && exception.status === 402) {
        onBillingDenied?.(exception);
        setError('');
      } else {
        setError(exception instanceof Error ? exception.message : 'Something went wrong.');
      }
      return undefined;
    } finally {
      setIsBusy(false);
    }
  }, [onBillingDenied]);

  return { error, isBusy, run, setError, retryAt };
}
