import { parseAiAvailability, unavailableAiRegion, type AiAvailability } from '../models/aiAvailability';
import { hasActiveMcpContinuation } from '../features/auth/mcpContinuation';
import { BillingCheckoutConfirmation } from '../features/billing/BillingCheckoutConfirmation';
import { BillingReadCoordinator, BillingReadCooldownError, parseRetryAfter } from '../features/billing/BillingReadCoordinator';
import type { AccountInfo, IPublicClientApplication } from '@azure/msal-browser';
import { env } from '../config/env';
import { apiScope } from '../security/msalConfig';
import { uploadAzureBlobDirect } from '../utils/azureBlobUpload';
import { downloadBlobFromUrl } from '../utils/blobDownload';
import { PagingCapabilityObservation, type PagingCapabilities } from './pagingCapabilities';
import { requireCompletedAccountDeletion } from './accountDeletionResult';
import { readPreparedCatalog } from './readPreparedCatalog';
import { validateDeletionOperation, type AccountDeletionOperation } from '../models/accountDeletion';
import type { AiWorkspaceContextDto } from '../models/aiWorkspaceContext';
import type { CalendarDaysQuery, CalendarDaysSummary, CalendarMonthRead } from '../models/calendarPaging';
import type { AgendaBoardSummaryDto, AgendaTaskSection, TodayOverviewRead, TodaySummaryDto } from '../models/agendaPaging';
import type { CollectionPage, DiscoveryPageFilters } from '../models/paging';
import { hydrateTagDisplay } from '../models/tagDisplay';
import { TagDisplaySnapshots } from '../models/TagDisplaySnapshots';
import type { TagSeek, TagSelection, TagMutationAdmission } from '../models/tagPaging';
import type { ColumnMutationResult, ColumnOrderIntent } from '../models/columnPaging';
import type { RenderedColumnSummary } from '../models/renderedColumns';
import type { ScheduleOccurrencePage, ScheduleOccurrenceSeek, ScheduleProjectionRead, ScheduleProjectionStatus } from '../models/schedulePaging';
import type { BoardCardRead, BoardSummaryDto, TaskSummaryDto, ListCardRead, TaskListSummaryDto } from '../models/collectionSummaries';
import type {
  AiConversationActionDto,
  AiChatMessage,
  AiChatResponse,
  AiConversationDetailDto,
  AiConversationExchangeResult,
  AiConversationExchangeStatus,
  AiConversationMessageDto,
  AiConversationSummaryDto,
  AiPendingAction,
  AiToolResult,
  AgendaQuery,
  AgendaTaskDto,
  AppAnnouncementDto,
  AttachmentDownloadLinkDto,
  AttachmentUploadSessionDto,
  BillingCheckoutResponse,
  BillingCheckoutFinalizeResponse,
  BillingEntitlements,
  BillingLifecycleSyncResponse,
  BillingOverview,
  BillingPlan,
  BillingPortalResponse,
  BillingStatus,
  AttachmentStorageUsage,
  BillingUsageQuoteResponse,
  BillingUsageSummary,
  BoardDto,
  ColumnDto,
  CreateFeedbackSubmissionRequestDto,
  CreateAiConversationRequestDto,
  ExecuteAiConversationActionResponseDto,
  FeedbackScreenshotConfigDto,
  FeedbackSubmissionDto,
  MicrosoftTodoAddOptions,
  MicrosoftTodoBulkImportRequestDto,
  MicrosoftTodoBulkResultDto,
  MicrosoftTodoListDto,
  MicrosoftTodoSnapshotDto,
  MicrosoftTodoStatusDto,
  MicrosoftTodoTaskDto,
  MoveTaskRequestDto,
  MoveTaskResultDto,
  NotificationPreferencesDto,
  NotificationPushConfigDto,
  NotificationPushEndpointDto,
  TaskActivityEntryDto,
  TaskAttachmentDto,
  TaskDto,
  TaskMetadataDto,
  TaskListDto,
  TaskListItemDto,
  TaskListItemSearchOptions,
  TaskStepDto,
  TaskTagDto,
  ScheduleOccurrenceKind,
  SendAiConversationMessageRequestDto,
  SendAiConversationMessageResponseDto,
  SubmitUserFeedbackRequestDto,
  UpdateWorkspaceRequestDto,
  UserFeedbackDto,
  WorkspaceDeletionImpactDto,
  WorkspaceDto,
  WorkspaceExportDownloadLinkDto,
  WorkspaceExportJobDto,
} from '../models/kanban';

const useHttpsForLocalApi = env.USE_HTTPS_FOR_LOCAL_API;
const defaultApiBaseUrl = useHttpsForLocalApi ? 'https://localhost:7002' : 'http://localhost:5002';
export const apiBaseUrl = (env.API_BASE_URL || defaultApiBaseUrl).replace(/\/$/, '');
export const isLocalDevAuthMode = import.meta.env.DEV && env.AUTH_MODE === 'local-dev';
export const localDevUserName = env.LOCAL_DEV_USER;

if (import.meta.env.DEV) {
  console.info(`Kanban Tasker API base URL: ${apiBaseUrl}`);
}

export type KanbanApiAuthProvider = {
  getHeaders(method: string): Promise<Record<string, string>>;
  recover?(response: Response): Promise<boolean>;
};

export type KanbanAuthUser = {
  id: number;
  currentIdentityId?: number | null;
  displayName: string;
  email: string;
  billingEmail: string;
  billingDisplayName: string;
  billingEmailUpdatedAt?: string | null;
  identities: Array<{
    id: number;
    provider: string;
    issuer: string;
    subject: string;
    tenantId: string;
    email: string;
    emailVerified: boolean;
    displayName: string;
    createdAt: string;
    lastUsedAt: string;
  }>;
};

export type KanbanAuthSession = {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  user: KanbanAuthUser;
};

export type BrowserAuthSession = {
  absoluteExpiresAt: string;
  csrfExpiresAt: string;
  csrfToken: string;
  expiresAt: string;
  user: KanbanAuthUser;
};

export type IdentityLinkResponse = {
  user: KanbanAuthUser;
  result: 'linked' | 'already_linked';
};

export type AccountDeletionSummary = {
  canDelete: boolean;
  confirmationText: string;
  linkedIdentityCount: number;
  connectedMicrosoftTodoCount: number;
  workspaceCount: number;
  soleMemberWorkspaceCount: number;
  sharedWorkspaceCount: number;
  boardCount: number;
  taskCount: number;
  listCount: number;
  billingProvider?: string | null;
  billingManagementMode?: string | null;
  billingSubscriptionStatus?: string | null;
  billingCanCancelSubscription: boolean;
  billingRequiresExternalSubscriptionManagement: boolean;
  externalSubscriptionManagementMessage?: string | null;
  deletedData: string[];
  retainedData: string[];
};

export type AccountDeletionResult = {
  deleted: boolean;
  message: string;
  billing?: {
    productCode: string;
    accountId: string;
    deleted: boolean;
    contactAnonymized: boolean;
    canceledSubscriptions: Array<{ provider: string; providerSubscriptionId: string; status: string }>;
    warnings: string[];
  } | null;
  warnings: string[];
};

export type ProviderAuthorizeUrl = {
  authorizeUrl: string;
};

export type IdentityReauthorizationGrant = {
  reauthorizationGrant: string;
  expiresAt: string;
  verifiedIdentityId: number;
};

export type GoogleChallenge = {
  handle: string;
  nonce: string;
  purpose: 'login' | 'link' | 'identity_reauthorization';
  expiresAt: string;
};

export class KanbanSessionAuthProvider implements KanbanApiAuthProvider {
  private readonly getAccessToken: () => Promise<string>;

  constructor(getAccessToken: () => Promise<string>) {
    this.getAccessToken = getAccessToken;
  }

  async getHeaders(): Promise<Record<string, string>> {
    const accessToken = await this.getAccessToken();
    return { Authorization: `Bearer ${accessToken}` };
  }
}

export class MsalKanbanApiAuthProvider implements KanbanApiAuthProvider {
  private readonly account: AccountInfo;
  private readonly msal: IPublicClientApplication;

  constructor(msal: IPublicClientApplication, account: AccountInfo) {
    this.msal = msal;
    this.account = account;
  }

  async getHeaders(): Promise<Record<string, string>> {
    try {
      const token = await this.msal.acquireTokenSilent({
        account: this.account,
        scopes: [apiScope],
      });
      return { Authorization: `Bearer ${token.accessToken}` };
    } catch (exception) {
      throw KanbanApiAuthError.fromMsal(exception);
    }
  }
}

export class LocalDevKanbanApiAuthProvider implements KanbanApiAuthProvider {
  async getHeaders(): Promise<Record<string, string>> {
    if (!isLocalDevAuthMode) {
      throw new Error('Local development auth is only available while running Vite in development mode.');
    }

    return { 'X-Kanban-Dev-User': localDevUserName };
  }
}

export class BrowserSessionAuthProvider implements KanbanApiAuthProvider {
  private readonly getRequestHeaders: (method: string) => Promise<Record<string, string>>;
  private readonly recoverSession: (response: Response) => Promise<boolean>;

  constructor(
    getRequestHeaders: (method: string) => Promise<Record<string, string>>,
    recoverSession: (response: Response) => Promise<boolean>,
  ) {
    this.getRequestHeaders = getRequestHeaders;
    this.recoverSession = recoverSession;
  }

  async getHeaders(method: string): Promise<Record<string, string>> {
    return this.getRequestHeaders(method);
  }

  recover(response: Response): Promise<boolean> {
    return this.recoverSession(response);
  }
}

// Presentation metadata only. Auth exchanges post credentials directly to the configured
// API. Reject redirects so neither those credentials nor the platform hint can be forwarded.
function authPlatformHeaders() {
  return { 'X-Kanban-Platform': hasActiveMcpContinuation() ? 'mcp' : 'web' };
}

function authJsonHeaders() {
  return { ...authPlatformHeaders(), 'Content-Type': 'application/json' };
}

export class KanbanApi {
  readonly tagDisplaySnapshots = new TagDisplaySnapshots();
  private readonly tagDisplayResponses = new WeakMap<Response, number>();
  private readonly pagingCapabilities: PagingCapabilityObservation;
  private deletionCapabilities?: Promise<boolean>;
  private readRetryAt = 0;
  private announcements?: { promise: Promise<AppAnnouncementDto[]>; expiresAt: number };
  private readonly billingReads: BillingReadCoordinator;
  private readonly billingConfirmation = new BillingCheckoutConfirmation();
  private readonly authProvider: KanbanApiAuthProvider;
  private workspaceId?: number;
  private readonly recoveryAccountKey: string;

  get checkoutOwner(): string | undefined {
    return this.recoveryAccountKey ? JSON.stringify([apiBaseUrl, this.recoveryAccountKey]) : undefined;
  }
  private readonly isCurrentOwner: () => boolean;

  constructor(authProvider: KanbanApiAuthProvider, accountKey = '', isCurrentOwner: () => boolean = () => true) {
    this.authProvider = authProvider;
    this.isCurrentOwner = isCurrentOwner;
    this.pagingCapabilities = new PagingCapabilityObservation(
      () => this.get('/api/v1/paging/capabilities'), () => this.ensureCurrentOwner());
    this.recoveryAccountKey = accountKey;
    this.billingReads = BillingReadCoordinator.forAccount(apiBaseUrl, accountKey);
  }

  static async exchangeMicrosoft(accessToken: string, clientKind = 'web', deviceName = browserDeviceName()): Promise<KanbanAuthSession> {
    const response = await fetch(`${apiBaseUrl}/api/v1/auth/microsoft/exchange`, {
      body: JSON.stringify({ clientKind, deviceName }),
      headers: { ...authJsonHeaders(), Authorization: `Bearer ${accessToken}` },
      method: 'POST',
      redirect: 'error',
    });
    return readAuthResponse(response);
  }

  static async bootstrapBrowserSession(signal?: AbortSignal): Promise<BrowserAuthSession | null> {
    const response = await fetch(`${apiBaseUrl}/api/v1/auth/browser/session`, {
      cache: 'no-store',
      credentials: 'include',
      signal,
    });
    if (response.status === 401) return null;
    return readBrowserAuthResponse(response);
  }

  static async exchangeMicrosoftBrowser(accessToken: string, signal?: AbortSignal): Promise<BrowserAuthSession> {
    const response = await fetch(`${apiBaseUrl}/api/v1/auth/browser/microsoft/exchange`, {
      cache: 'no-store',
      credentials: 'include',
      headers: { ...authPlatformHeaders(), Authorization: `Bearer ${accessToken}` },
      method: 'POST',
      redirect: 'error',
      signal,
    });
    return readBrowserAuthResponse(response);
  }

  static async createGoogleBrowserChallenge(signal?: AbortSignal): Promise<GoogleChallenge> {
    const response = await fetch(`${apiBaseUrl}/api/v1/auth/browser/google/challenge`, {
      cache: 'no-store',
      credentials: 'include',
      method: 'POST',
      signal,
    });
    return readJsonResponse<GoogleChallenge>(response);
  }

  static async exchangeGoogleBrowser(
    challengeHandle: string,
    idToken: string,
    signal?: AbortSignal,
  ): Promise<BrowserAuthSession> {
    const response = await fetch(`${apiBaseUrl}/api/v1/auth/browser/google/exchange`, {
      body: JSON.stringify({ challengeHandle, clientKind: 'web', deviceName: browserDeviceName(), idToken }),
      cache: 'no-store',
      credentials: 'include',
      headers: authJsonHeaders(),
      method: 'POST',
      redirect: 'error',
      signal,
    });
    return readBrowserAuthResponse(response);
  }

  static async exchangeAppleCodeBrowser(code: string, signal?: AbortSignal): Promise<BrowserAuthSession> {
    const response = await fetch(`${apiBaseUrl}/api/v1/auth/browser/session/exchange-code`, {
      body: JSON.stringify({ code }),
      cache: 'no-store',
      credentials: 'include',
      headers: authJsonHeaders(),
      method: 'POST',
      redirect: 'error',
      signal,
    });
    return readBrowserAuthResponse(response);
  }

  static async migrateBrowserSession(refreshToken: string, signal?: AbortSignal): Promise<BrowserAuthSession> {
    const response = await fetch(`${apiBaseUrl}/api/v1/auth/browser/session/migrate`, {
      body: JSON.stringify({ refreshToken }),
      cache: 'no-store',
      credentials: 'include',
      headers: authJsonHeaders(),
      method: 'POST',
      redirect: 'error',
      signal,
    });
    return readBrowserAuthResponse(response);
  }

  static async logoutBrowserSession(csrfToken: string, signal?: AbortSignal): Promise<void> {
    const response = await fetch(`${apiBaseUrl}/api/v1/auth/browser/session/logout`, {
      cache: 'no-store',
      credentials: 'include',
      headers: { 'X-Kanban-Csrf': csrfToken },
      method: 'POST',
      signal,
    });
    if (!response.ok && response.status !== 401) {
      await readBrowserAuthResponse(response);
    }
  }

  static async exchangeAppleCode(code: string, clientKind = 'web', deviceName = browserDeviceName()): Promise<KanbanAuthSession> {
    const response = await fetch(`${apiBaseUrl}/api/v1/auth/session/exchange-code`, {
      body: JSON.stringify({ clientKind, code, deviceName }),
      headers: authJsonHeaders(),
      method: 'POST',
      redirect: 'error',
    });
    return readAuthResponse(response);
  }

  static async refreshSession(refreshToken: string, clientKind = 'web', deviceName = browserDeviceName()): Promise<KanbanAuthSession> {
    const response = await fetch(`${apiBaseUrl}/api/v1/auth/session/refresh`, {
      body: JSON.stringify({ clientKind, deviceName, refreshToken }),
      headers: authJsonHeaders(),
      method: 'POST',
      redirect: 'error',
    });
    return readAuthResponse(response);
  }

  static async logoutSession(refreshToken: string): Promise<void> {
    await fetch(`${apiBaseUrl}/api/v1/auth/session/logout`, {
      body: JSON.stringify({ refreshToken }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    });
  }

  /** Management uses the API issuer's browser session, never a delegated or bearer token. */
  async isMcpConnectionManagementAvailable(signal?: AbortSignal): Promise<boolean> {
    this.ensureCurrentOwner();
    const response = await fetch(`${apiBaseUrl}/mcp/connections/availability`, {
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
      signal,
    });
    this.ensureCurrentOwner();
    if (response.status !== 200) return false;
    const result: unknown = await response.json();
    this.ensureCurrentOwner();
    return result !== null && typeof result === 'object'
      && 'managementAvailable' in result && result.managementAvailable === true;
  }

  async getAuthUser(): Promise<KanbanAuthUser> {
    return this.get('/api/v1/auth/me');
  }

  async getLinkedIdentities(): Promise<KanbanAuthUser['identities']> {
    return this.get('/api/v1/auth/identities');
  }

  async linkMicrosoftIdentity(accessToken: string): Promise<IdentityLinkResponse> {
    return this.send('/api/v1/auth/identities/microsoft/link', 'POST', { accessToken });
  }

  async createGoogleLinkChallenge(): Promise<GoogleChallenge> {
    return this.send('/api/v1/auth/identities/google/link/challenge', 'POST', {
      clientKind: 'web',
      deviceName: browserDeviceName(),
    });
  }

  async linkGoogleIdentity(challengeHandle: string, idToken: string): Promise<IdentityLinkResponse> {
    return this.send('/api/v1/auth/identities/google/link', 'POST', {
      challengeHandle,
      clientKind: 'web',
      deviceName: browserDeviceName(),
      idToken,
    });
  }

  async startAppleIdentityLink(returnUrl: string): Promise<ProviderAuthorizeUrl> {
    return this.send('/api/v1/auth/identities/apple/link', 'POST', { clientKind: 'web', returnUrl });
  }

  async reauthorizeIdentityUnlinkWithMicrosoft(identityId: number, accessToken: string): Promise<IdentityReauthorizationGrant> {
    return this.send(`/api/v1/auth/identities/${identityId}/unlink/reauthorization/microsoft`, 'POST', {
      accessToken,
      clientKind: 'web',
      deviceName: browserDeviceName(),
    });
  }

  async startAppleIdentityUnlinkReauthorization(identityId: number, returnUrl: string): Promise<ProviderAuthorizeUrl> {
    return this.send(`/api/v1/auth/identities/${identityId}/unlink/reauthorization/apple`, 'POST', {
      clientKind: 'web',
      returnUrl,
    });
  }

  async createGoogleIdentityReauthorizationChallenge(identityId: number): Promise<GoogleChallenge> {
    return this.send(`/api/v1/auth/identities/${identityId}/unlink/reauthorization/google/challenge`, 'POST', {
      clientKind: 'web',
      deviceName: browserDeviceName(),
    });
  }

  async reauthorizeIdentityUnlinkWithGoogle(
    identityId: number,
    challengeHandle: string,
    idToken: string,
  ): Promise<IdentityReauthorizationGrant> {
    return this.send(`/api/v1/auth/identities/${identityId}/unlink/reauthorization/google`, 'POST', {
      challengeHandle,
      clientKind: 'web',
      deviceName: browserDeviceName(),
      idToken,
    });
  }

  async unlinkIdentity(identityId: number, reauthorizationGrant: string): Promise<BrowserAuthSession> {
    return this.send(`/api/v1/auth/browser/identities/${identityId}/unlink`, 'POST', {
      clientKind: 'web',
      deviceName: browserDeviceName(),
      reauthorizationGrant,
    });
  }

  async updateBillingContact(email: string): Promise<KanbanAuthUser> {
    return this.send('/api/v1/auth/billing-contact', 'PATCH', { email });
  }

  async getAccountDeletionSummary(): Promise<AccountDeletionSummary> {
    return this.get('/api/v1/account/deletion');
  }

  async deleteAccount(confirmation: string, saveLocalFirst = false, appleReauthorizationGrant?: string, signal?: AbortSignal): Promise<AccountDeletionResult> {
    const result = await this.send<AccountDeletionResult>('/api/v1/account/deletion', 'POST', { confirmation, saveLocalFirst, appleReauthorizationGrant }, signal);
    return requireCompletedAccountDeletion(result);
  }

  async supportsDurableDeletion(): Promise<boolean> {
    this.ensureCurrentOwner();
    if (!this.deletionCapabilities) {
      this.deletionCapabilities = this.readDeletionCapabilities();
      this.deletionCapabilities.catch(() => { this.deletionCapabilities = undefined; });
    }
    const supported = await this.deletionCapabilities;
    this.ensureCurrentOwner(); return supported;
  }

  private async readDeletionCapabilities(): Promise<boolean> {
    const response = await this.request('/api/v1/account/deletion/capabilities', 'GET');
    if (response.status === 404) {
      const detail = await response.clone().json().catch(() => null) as { code?: string } | null;
      if (!detail?.code) return false;
    }
    const value = await this.read<{ version: number; durableDeletion: boolean }>(response);
    if (value.version !== 1 || value.durableDeletion !== true) throw new Error('The account deletion contract is not supported.');
    return true;
  }

  async appleDeletionAuthorizationUrl(returnUrl: string): Promise<string> {
    const result = await this.send<ProviderAuthorizeUrl>('/api/v1/auth/apple/deletion-reauthorization', 'POST', { returnUrl, clientKind: 'web' });
    return result.authorizeUrl;
  }

  async beginAccountDeletion(confirmation: string, appleReauthorizationGrant?: string, signal?: AbortSignal): Promise<AccountDeletionOperation> {
    return validateDeletionOperation(await this.send('/api/v1/account/deletion/operations', 'POST', { confirmation, saveLocalFirst: false, appleReauthorizationGrant }, signal));
  }

  async currentAccountDeletion(): Promise<AccountDeletionOperation | null> {
    const response = await this.request('/api/v1/account/deletion/operations/current', 'GET');
    if (response.status === 404) {
      const detail = await response.clone().json().catch(() => null) as { code?: string } | null;
      if (detail?.code === 'account_deletion_operation_not_found') return null;
    }
    return validateDeletionOperation(await this.read(response));
  }

  async resumeAccountDeletion(appleReauthorizationGrant: string, signal?: AbortSignal): Promise<AccountDeletionOperation> {
    return validateDeletionOperation(await this.send('/api/v1/account/deletion/operations/reauthorize', 'POST', { appleReauthorizationGrant }, signal));
  }

  async acknowledgeAccountDeletion(signal?: AbortSignal): Promise<AccountDeletionOperation> {
    return validateDeletionOperation(await this.send('/api/v1/account/deletion/operations/acknowledge', 'POST', {}, signal));
  }

  static async accountDeletionStatus(): Promise<AccountDeletionOperation> {
    const response = await fetch(`${apiBaseUrl}/api/v1/account/deletion/operations/status`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
    if (!response.ok) {
      const parsed = readErrorDetail(await response.text());
      throw new KanbanApiError(parsed.message || 'Deletion status could not be checked.', response.status, parsed.code,
        undefined, undefined, undefined, undefined, parseRetryAfter(response.headers.get('Retry-After')));
    }
    return validateDeletionOperation(await response.json() as AccountDeletionOperation);
  }

  setWorkspaceId(workspaceId?: number): void {
    this.workspaceId = workspaceId && workspaceId > 0 ? workspaceId : undefined;
  }

  async getWorkspaces(includeArchived = false): Promise<WorkspaceDto[]> {
    return this.readCompleteCollection('/api/v1/workspaces', { includeArchived });
  }

  private async readCompleteCollection<T>(path: string, filters: Parameters<typeof buildQuery>[0] = {}, signal?: AbortSignal): Promise<T[]> {
    const items: T[] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    let version: string | undefined;
    do {
      signal?.throwIfAborted();
      const page: CollectionPage<T> = await this.get(`${path}${buildQuery({
        ...filters, cursor: cursor ?? undefined, pageSize: 100,
      })}`, signal);
      if (!Array.isArray(page.items) || page.items.length > 100 || !page.collectionVersion?.trim()
        || (version !== undefined && version !== page.collectionVersion)) {
        throw new Error('The collection changed during loading.');
      }
      version = page.collectionVersion;
      items.push(...page.items);
      cursor = page.nextCursor;
      if (cursor !== null && (typeof cursor !== 'string' || !cursor.trim() || seen.has(cursor))) throw new Error('The collection continuation did not advance.');
      if (cursor !== null) seen.add(cursor);
    } while (cursor !== null);
    signal?.throwIfAborted();
    return items;
  }

  async getWorkspace(workspaceId: number, signal: AbortSignal): Promise<WorkspaceDto> {
    return this.get(`/api/v1/workspaces/${workspaceId}`, signal);
  }

  async ensureDefaultWorkspace(signal?: AbortSignal): Promise<WorkspaceDto> {
    return this.send('/api/v1/workspaces/default', 'POST', undefined, signal);
  }

  async saveWorkspace(workspace: Partial<WorkspaceDto> & { name: string }): Promise<WorkspaceDto> {
    if (!workspace.id) {
      return this.send('/api/v1/workspaces', 'POST', workspace);
    }

    const request: UpdateWorkspaceRequestDto = {
      description: workspace.description,
      name: workspace.name,
    };

    return this.send(`/api/v1/workspaces/${workspace.id}`, 'PATCH', request);
  }

  async archiveWorkspace(workspaceId: number): Promise<void> {
    await this.send(`/api/v1/workspaces/${workspaceId}/archive`, 'POST');
  }

  async restoreWorkspace(workspaceId: number): Promise<WorkspaceDto> {
    return this.send(`/api/v1/workspaces/${workspaceId}/restore`, 'POST');
  }

  async getWorkspaceDeletionImpact(workspaceId: number): Promise<WorkspaceDeletionImpactDto> {
    return this.get(`/api/v1/workspaces/${workspaceId}/deletion-impact`);
  }

  async deleteWorkspacePermanently(workspaceId: number): Promise<void> {
    await this.send(`/api/v1/workspaces/${workspaceId}`, 'DELETE');
  }

  async createWorkspaceExport(workspaceId: number): Promise<WorkspaceExportJobDto> {
    return this.send(`/api/v1/workspaces/${workspaceId}/exports`, 'POST');
  }

  async getWorkspaceExport(exportId: string): Promise<WorkspaceExportJobDto> {
    return this.get(`/api/v1/workspace-exports/${exportId}`);
  }

  async createWorkspaceExportDownloadLink(exportId: string): Promise<WorkspaceExportDownloadLinkDto> {
    return this.send(`/api/v1/workspace-exports/${exportId}/download-link`, 'POST');
  }

  async cancelWorkspaceExport(exportId: string): Promise<void> {
    await this.send(`/api/v1/workspace-exports/${exportId}`, 'DELETE');
  }

  async saveBoard(board: BoardDto, workspaceId?: number): Promise<BoardDto> {
    if ('readKind' in board && board.readKind === 'summary') throw new Error('Read the complete board before saving changes.');
    return board.id
      ? this.send(this.workspacePath(`boards/${board.id}`, workspaceId), 'PATCH', board)
      : this.send(this.workspacePath('boards', workspaceId), 'POST', board);
  }

  async deleteBoard(boardId: number, workspaceId?: number): Promise<void> {
    await this.send(this.workspacePath(`boards/${boardId}`, workspaceId), 'DELETE');
  }

  async getColumns(boardId: number, workspaceId?: number, signal?: AbortSignal): Promise<ColumnDto[]> {
    const configured = await this.readCompleteCollection<{ id: number; boardId: number; name: string; position: number; details?: ColumnDto }>(
      this.workspacePath(`boards/${boardId}/configured-columns`, workspaceId), {}, signal);
    return configured.map(item => {
      const full = item.details;
      if (!full || item.id <= 0 || item.id !== full.id || item.boardId !== boardId || full.boardId !== boardId
        || item.name !== full.columnName || item.position !== full.position) {
        throw new Error('Complete configured column details do not match this board.');
      }
      return full;
    });
  }

  async getConfiguredColumnsPage(workspaceId: number, boardId: number, query: string, cursor: string | null, signal: AbortSignal,
    position?: { anchorColumnId?: number; beforeColumnId?: number }): Promise<CollectionPage<{ id: number; boardId: number; name: string; position: number }>> {
    const capabilities = await this.getPagingCapabilities();
    signal.throwIfAborted();
    if (!capabilities?.collections.includes('configured-columns')) throw new Error('Paged column destinations are not available on this server yet.');
    if ((position?.anchorColumnId !== undefined || position?.beforeColumnId !== undefined)
      && !capabilities.collections.includes('configured-column-anchors')) {
      throw new Error('Reversible column destinations are unavailable.');
    }
    if ([position?.anchorColumnId, position?.beforeColumnId].some(id => id !== undefined && (!Number.isSafeInteger(id) || id <= 0))
      || position?.anchorColumnId !== undefined && position?.beforeColumnId !== undefined) {
      throw new Error('Choose one valid column position.');
    }
    return this.get(`${this.workspacePath(`boards/${boardId}/configured-columns`, workspaceId)}${buildQuery({ query, ...position, cursor: cursor ?? undefined, pageSize: 50 })}`, signal);
  }

  async getConfiguredColumnSelection(workspaceId: number, boardId: number, name: string | undefined, signal: AbortSignal, requireFirstConfigured = false): Promise<{
    selected: { id: number; boardId: number; name: string; position: number } | null;
    firstConfiguredColumn?: { id: number; boardId: number; name: string; position: number } | null;
    defaultCategory: string; collectionVersion: string;
  }> {
    const capabilities = await this.getPagingCapabilities();
    signal.throwIfAborted();
    if (!capabilities?.collections.includes('configured-columns')) throw new Error('Column selection is not available on this server yet.');
    if (requireFirstConfigured && !capabilities.collections.includes('configured-column-details')) {
      throw new Error('The first configured column is not available on this server yet.');
    }
    const result = await this.get<{
      selected: { id: number; boardId: number; name: string; position: number } | null;
      firstConfiguredColumn?: { id: number; boardId: number; name: string; position: number } | null;
      defaultCategory: string; collectionVersion: string;
    }>(`${this.workspacePath(`boards/${boardId}/configured-columns/selection`, workspaceId)}${buildQuery({ name })}`, signal);
    if (requireFirstConfigured && result.firstConfiguredColumn === undefined) throw new Error('The first configured column response is incomplete.');
    return result;
  }

  async getTask(taskId: number, workspaceId?: number, signal?: AbortSignal): Promise<TaskDto> {
    const capabilities = await this.getPagingCapabilities();
    signal?.throwIfAborted();
    if (!capabilities?.collections.includes('tasks')) throw new Error('Task metadata is not available on this server yet.');
    return this.get<TaskMetadataDto>(this.workspacePath(`tasks/${taskId}/metadata`, workspaceId), signal);
  }

  async supportsTaskPaging(): Promise<boolean> {
    const capabilities = await this.getPagingCapabilities();
    if (!capabilities?.collections.includes('tasks')) throw new Error('Paged tasks are not available on this server yet.');
    if (!capabilities.collections.includes('task-effective-columns') || !capabilities.collections.includes('task-effective-column-move')) {
      throw new Error('This server does not yet support complete board-column paging and safe ordering.');
    }
    if (!capabilities.collections.includes('task-before-anchors')) {
      throw new Error('This server cannot yet provide bidirectional task windows.');
    }
    return true;
  }

  async supportsColumnManagement(signal: AbortSignal): Promise<boolean> {
    const capabilities = await this.getPagingCapabilities();
    signal.throwIfAborted();
    if (!capabilities || !['configured-columns', 'configured-column-details', 'column-mutations'].every(name => capabilities.collections.includes(name))) {
      throw new Error('Complete paged column management is not available on this server yet.');
    }
    return true;
  }

  async supportsRenderedColumnPaging(signal: AbortSignal): Promise<boolean> {
    const capabilities = await this.getPagingCapabilities();
    signal.throwIfAborted();
    if (capabilities === null) return false;
    return capabilities.collections.includes('effective-board-columns');
  }

  async getRenderedColumnsPage(workspaceId: number, boardId: number,
    filters: { query: string; archive: 'active' | 'archived'; sort: string; timeZoneId: string; anchorColumnId?: number; beforeColumnId?: number },
    cursor: string | null, signal: AbortSignal): Promise<CollectionPage<RenderedColumnSummary>> {
    if (!await this.supportsRenderedColumnPaging(signal)) throw new Error('This server uses legacy board columns.');
    const page = await this.get<CollectionPage<RenderedColumnSummary>>(
      `${this.workspacePath(`boards/${boardId}/effective-columns`, workspaceId)}${buildQuery({ ...filters, cursor: cursor ?? undefined, pageSize: 50 })}`, signal);
    if (!Array.isArray(page.items) || page.items.length > 50 || new Set(page.items.map(item => item.id)).size !== page.items.length) {
      throw new Error('Rendered column page is invalid.');
    }
    if (!cursor && (!Number.isSafeInteger(page.totalCount) || page.totalCount! < page.items.length
      || !Number.isSafeInteger(page.boardColumnCounts?.matchedTaskCount) || page.boardColumnCounts!.matchedTaskCount < 0)) {
      throw new Error('Complete board column counts are unavailable.');
    }
    if (page.items.some(item => !Number.isSafeInteger(item.id) || item.id <= 0 || item.boardId !== boardId
      || item.groupKey !== '' || typeof item.name !== 'string' || typeof item.defaultCategory !== 'string'
      || !Number.isSafeInteger(item.taskCount) || item.taskCount < 0)) {
      throw new Error('Rendered column metadata does not match this board.');
    }
    return page;
  }

  async getEditableColumnsPage(workspaceId: number, boardId: number, query: string, cursor: string | null, signal: AbortSignal,
    seek: { anchorColumnId?: number; beforeColumnId?: number } = {}): Promise<CollectionPage<ColumnDto>> {
    if (seek.anchorColumnId !== undefined && (!Number.isSafeInteger(seek.anchorColumnId) || seek.anchorColumnId <= 0)
      || seek.beforeColumnId !== undefined && (!Number.isSafeInteger(seek.beforeColumnId) || seek.beforeColumnId <= 0)
      || seek.anchorColumnId !== undefined && seek.beforeColumnId !== undefined) throw new Error('Choose one valid column seek direction.');
    if (!await this.supportsColumnManagement(signal)) throw new Error('This server uses legacy column management.');
    const capabilities = await this.getPagingCapabilities();
    signal.throwIfAborted();
    if (!capabilities?.collections.includes('configured-column-anchors')) throw new Error('Reversible column management is not available on this server yet.');
    const page = await this.get<CollectionPage<{ id: number; boardId: number; details?: ColumnDto }>>(
      `${this.workspacePath(`boards/${boardId}/configured-columns`, workspaceId)}${buildQuery({ query, cursor: cursor ?? undefined, pageSize: 50, ...seek })}`, signal);
    if (!Array.isArray(page.items) || page.items.length > 50 || !page.collectionVersion
      || new Set(page.items.map(item => item.id)).size !== page.items.length
      || (page.nextCursor !== null && (typeof page.nextCursor !== 'string' || !page.nextCursor))
      || (seek.anchorColumnId !== undefined || seek.beforeColumnId !== undefined) && !page.isAnchoredWindow
      || !cursor && seek.anchorColumnId !== undefined && page.items[0]?.id !== seek.anchorColumnId)
      throw new Error('The editable column page did not match the requested window.');
    if (cursor === null && (!Number.isSafeInteger(page.totalCount) || page.totalCount! < page.items.length)) {
      throw new Error('Complete column counts are unavailable.');
    }
    return { ...page, items: page.items.map(item => {
      if (!item.details || !Number.isSafeInteger(item.id) || item.id <= 0 || item.id !== item.details.id || item.boardId !== boardId || item.details.boardId !== boardId) {
        throw new Error('The editable column does not match this board.');
      }
      return item.details;
    }) };
  }

  async writeColumn(workspaceId: number, column: ColumnDto, collectionVersion: string, signal: AbortSignal): Promise<ColumnMutationResult> {
    if ('readKind' in column && column.readKind === 'summary') throw new Error('Read the complete column before saving changes.');
    // New columns append under the server's revision/transaction lock, never at a loaded-page position.
    const value = column.id === 0 ? { ...column, position: 0 } : column;
    return this.send(this.workspacePath(`boards/${column.boardId}/columns/write`, workspaceId), 'POST', { column: value, collectionVersion }, signal);
  }

  async getColumnForEdit(workspaceId: number, boardId: number, columnId: number, signal: AbortSignal): Promise<{ column: ColumnDto; collectionVersion: string }> {
    const capabilities = await this.getPagingCapabilities();
    signal.throwIfAborted();
    if (!capabilities?.collections.includes('configured-column-by-id')) throw new Error('Exact column editing is not available on this server yet.');
    const result = await this.get<{ selected: { id: number; boardId: number; details?: ColumnDto } | null; collectionVersion: string }>(
      `${this.workspacePath(`boards/${boardId}/configured-columns/selection`, workspaceId)}${buildQuery({ columnId })}`, signal);
    const item = result.selected;
    if (item?.id !== columnId || item.boardId !== boardId || item.details?.id !== columnId || item.details.boardId !== boardId || !result.collectionVersion) {
      throw new Error('This column is no longer available.');
    }
    return { column: item.details, collectionVersion: result.collectionVersion };
  }

  async saveColumnOrder(workspaceId: number, boardId: number, collectionVersion: string, moves: ColumnOrderIntent[], signal: AbortSignal): Promise<ColumnMutationResult> {
    return this.send(this.workspacePath(`boards/${boardId}/columns/positions`, workspaceId), 'POST', { collectionVersion, moves }, signal);
  }

  async removeColumn(workspaceId: number, boardId: number, columnId: number, collectionVersion: string, signal: AbortSignal): Promise<ColumnMutationResult> {
    return this.send(this.workspacePath(`boards/${boardId}/columns/${columnId}/remove`, workspaceId), 'POST', { collectionVersion, deleteTasks: true }, signal);
  }

  async getBoardsPage(workspaceId: number, filters: DiscoveryPageFilters, cursor: string | null, signal: AbortSignal,
    position?: { anchorBoardId?: number; beforeBoardId?: number }): Promise<CollectionPage<BoardCardRead>> {
    const capabilities = await this.getPagingCapabilities();
    signal.throwIfAborted();
    if (!capabilities?.collections.includes('boards')) throw new Error('Paged boards are not available on this server yet.');
    if ((position?.anchorBoardId !== undefined || position?.beforeBoardId !== undefined)
      && (!capabilities.collections.includes('board-anchors') || !capabilities.collections.includes('board-before-anchors'))) {
      throw new Error('Reversible board discovery is unavailable.');
    }
    if ([position?.anchorBoardId, position?.beforeBoardId].some(id => id !== undefined && (!Number.isSafeInteger(id) || id <= 0))
      || position?.anchorBoardId !== undefined && position?.beforeBoardId !== undefined) {
      throw new Error('Choose one valid board position.');
    }
    const query = buildQuery({ ...filters, ...position, cursor: cursor ?? undefined, pageSize: 50 });
    const page = await this.get<CollectionPage<BoardSummaryDto>>(`${this.workspacePath('boards', workspaceId)}${query}`, signal);
    return { ...page, items: page.items.map(board => ({ id: board.id, workspaceId: board.workspaceId ?? undefined,
      name: board.name, notesPreview: board.notesPreview, readKind: 'summary' as const })) };
  }

  async getBoardMetadata(boardId: number, workspaceId: number, signal: AbortSignal): Promise<BoardDto> {
    const capabilities = await this.getPagingCapabilities();
    signal.throwIfAborted();
    if (!capabilities?.collections.includes('boards')) throw new Error('Board metadata is not available on this server yet.');
    return this.get(this.workspacePath(`boards/${boardId}/metadata`, workspaceId), signal);
  }

  async getBoardTaskPage(workspaceId: number, boardId: number, effectiveColumnId: number,
    filters: { query: string; archive: 'active' | 'archived'; sort: string; timeZoneId: string; anchorTaskId?: number; beforeTaskId?: number },
    cursor: string | null, signal: AbortSignal): Promise<CollectionPage<TaskSummaryDto>> {
    if (filters.beforeTaskId !== undefined) {
      if (filters.anchorTaskId !== undefined) throw new Error('Forward and preceding task anchors cannot be combined.');
      const capabilities = await this.getPagingCapabilities();
      signal.throwIfAborted();
      if (!capabilities?.collections.includes('task-before-anchors')) throw new Error('Preceding task windows are unavailable on this server.');
    }
    const query = buildQuery({ ...filters, boardId, effectiveColumnId, pageSize: 50, cursor: cursor ?? undefined });
    const page = await this.get<CollectionPage<TaskSummaryDto>>(`${this.workspacePath('tasks', workspaceId)}${query}`, signal);
    if (filters.beforeTaskId !== undefined && !page.isAnchoredWindow) throw new Error('The preceding task read did not match its anchor.');
    return page;
  }

  async saveTask(task: TaskDto, workspaceId?: number): Promise<TaskDto> {
    if ('readKind' in task && task.readKind === 'summary') throw new Error('Read the complete task before saving changes.');
    return task.id
      ? this.send(this.workspacePath(`tasks/${task.id}`, workspaceId), 'PATCH', task)
      : this.send(this.workspacePath('tasks', workspaceId), 'POST', task);
  }

  async moveTask(taskId: number, request: MoveTaskRequestDto, workspaceId?: number): Promise<MoveTaskResultDto> {
    return this.send(this.workspacePath(`tasks/${taskId}/move`, workspaceId), 'POST', request);
  }

  async archiveTask(taskId: number, workspaceId?: number): Promise<void> {
    await this.send(this.workspacePath(`tasks/${taskId}/archive`, workspaceId), 'POST');
  }

  async deleteTask(taskId: number, workspaceId?: number): Promise<void> {
    await this.send(this.workspacePath(`tasks/${taskId}`, workspaceId), 'DELETE');
  }

  async getAttachments(taskId: number, workspaceId?: number): Promise<TaskAttachmentDto[]> {
    return this.readCompleteCollection(this.workspacePath(`tasks/${taskId}/attachments`, workspaceId));
  }

  async getAttachmentPage(taskId: number, workspaceId: number, cursor: string | null, signal: AbortSignal,
    anchorAttachmentId?: number, beforeAttachmentId?: number, requireReverse = false): Promise<CollectionPage<TaskAttachmentDto>> {
    if ([anchorAttachmentId, beforeAttachmentId].some(id => id !== undefined && (!Number.isSafeInteger(id) || id <= 0))
      || (anchorAttachmentId !== undefined && beforeAttachmentId !== undefined)) throw new Error('Choose one valid attachment seek.');
    const capabilities = await this.getPagingCapabilities();
    signal.throwIfAborted();
    if (!capabilities?.collections.includes('task-attachments')) throw new Error('Attachment collection support is unavailable.');
    if (anchorAttachmentId !== undefined && !capabilities.collections.includes('task-attachment-anchors')) {
      throw new Error('This server cannot restore the attachment position. Retry after the server update.');
    }
    if ((requireReverse || beforeAttachmentId !== undefined)
      && (!capabilities.collections.includes('task-attachment-anchors') || !capabilities.collections.includes('task-attachment-before-anchors')))
      throw new Error('Reversible attachment support is unavailable. Retry after the server update.');
    const page = await this.get<CollectionPage<TaskAttachmentDto>>(`${this.workspacePath(`tasks/${taskId}/attachments`, workspaceId)}${buildQuery({ pageSize: 50,
      cursor: cursor ?? undefined, anchorAttachmentId, beforeAttachmentId })}`, signal);
    if (!Array.isArray(page.items) || page.items.length > 50 || !page.collectionVersion
      || new Set(page.items.map(item => item.id)).size !== page.items.length
      || page.items.some(item => !Number.isSafeInteger(item.id) || item.id <= 0 || item.taskId !== taskId || item.workspaceId !== workspaceId
        || item.uploadStatus !== 'active' || item.deletedAt != null || item.id === beforeAttachmentId)
      || (page.nextCursor !== null && (typeof page.nextCursor !== 'string' || !page.nextCursor))
      || (!page.items.length && page.nextCursor)
      || (cursor === null && (!Number.isSafeInteger(page.totalCount) || page.totalCount! < page.items.length))
      || ((anchorAttachmentId !== undefined || beforeAttachmentId !== undefined) && !page.isAnchoredWindow)
      || (anchorAttachmentId !== undefined && cursor === null && page.items[0]?.id !== anchorAttachmentId))
      throw new Error('The attachment response does not match the requested task window.');
    return page;
  }

  async uploadAttachment(
    taskId: number,
    file: File,
    clientUploadId?: string,
    workspaceId?: number,
    onProgress?: (percent: number) => void,
    signal?: AbortSignal,
    admission?: () => boolean,
  ): Promise<TaskAttachmentDto> {
    const session = await this.startAttachmentUpload(taskId, file, clientUploadId, workspaceId, signal, admission);
    if (!session.uploadUrl) {
      return session.attachment;
    }

    try {
      const etag = await uploadAzureBlobDirect(session, file, { onProgress, signal });
      return await this.completeAttachmentUpload(taskId, session.attachment.id, { eTag: etag, sizeBytes: file.size }, workspaceId, signal, admission);
    } catch (exception) {
      if (!admission || admission())
        await this.cancelAttachmentUpload(taskId, session.attachment.id, workspaceId, admission).catch(() => undefined);
      throw exception;
    }
  }

  async downloadAttachment(taskId: number, attachmentId: number, workspaceId?: number, admission?: () => boolean): Promise<{ blob: Blob; fileName?: string }> {
    const link = await this.createAttachmentDownloadLink(taskId, attachmentId, workspaceId, admission);
    if (admission && !admission()) throw new DOMException('Attachment editor changed.', 'AbortError');
    return downloadBlobFromUrl(link.downloadUrl, link.fileName);
  }

  async startAttachmentUpload(
    taskId: number,
    file: File,
    clientUploadId?: string,
    workspaceId?: number,
    signal?: AbortSignal,
    admission?: () => boolean,
  ): Promise<AttachmentUploadSessionDto> {
    return this.send(this.workspacePath(`tasks/${taskId}/attachments/uploads`, workspaceId), 'POST', {
      clientUploadId,
      contentType: file.type || 'application/octet-stream',
      fileName: file.name,
      sizeBytes: file.size,
    }, signal, admission);
  }

  async completeAttachmentUpload(
    taskId: number,
    attachmentId: number,
    request: { eTag?: string | null; sizeBytes?: number },
    workspaceId?: number,
    signal?: AbortSignal,
    admission?: () => boolean,
  ): Promise<TaskAttachmentDto> {
    return this.send(this.workspacePath(`tasks/${taskId}/attachments/${attachmentId}/complete`, workspaceId), 'POST', request, signal, admission);
  }

  async cancelAttachmentUpload(taskId: number, attachmentId: number, workspaceId?: number, admission?: () => boolean): Promise<void> {
    await this.send(this.workspacePath(`tasks/${taskId}/attachments/${attachmentId}/cancel`, workspaceId), 'POST', undefined, undefined, admission);
  }

  async createAttachmentDownloadLink(
    taskId: number,
    attachmentId: number,
    workspaceId?: number,
    admission?: () => boolean,
  ): Promise<AttachmentDownloadLinkDto> {
    return this.send(this.workspacePath(`tasks/${taskId}/attachments/${attachmentId}/download-link`, workspaceId), 'POST', undefined, undefined, admission);
  }

  async deleteAttachment(taskId: number, attachmentId: number, workspaceId?: number, admission?: () => boolean): Promise<void> {
    await this.send(this.workspacePath(`tasks/${taskId}/attachments/${attachmentId}`, workspaceId), 'DELETE', undefined, undefined, admission);
  }

  async getSteps(taskId: number, workspaceId?: number): Promise<TaskStepDto[]> {
    return this.readCompleteCollection(this.workspacePath(`tasks/${taskId}/steps`, workspaceId));
  }

  async saveStep(step: TaskStepDto, workspaceId?: number): Promise<TaskStepDto> {
    if (step.id > 0) throw new Error('Existing checklist entries require a field-specific update.');
    return this.send(this.workspacePath(`tasks/${step.taskId}/steps`, workspaceId), 'POST', step);
  }

  async setStepCompletion(taskId: number, stepId: number, isComplete: boolean, workspaceId: number): Promise<TaskStepDto> {
    return this.mutateStep(taskId, stepId, workspaceId, 'completion', { isComplete });
  }

  async renameStep(taskId: number, stepId: number, title: string, expectedTitle: string, workspaceId: number): Promise<TaskStepDto> {
    return this.mutateStep(taskId, stepId, workspaceId, 'title', { title, expectedTitle });
  }

  private async mutateStep(taskId: number, stepId: number, workspaceId: number, field: 'completion' | 'title', body: unknown): Promise<TaskStepDto> {
    const capabilities = await this.getPagingCapabilities();
    if (!capabilities?.collections.includes('task-step-field-mutations-v1'))
      throw new KanbanApiError('Safe checklist updates are unavailable on this server. Update the server before editing steps.', 409);
    const saved = await this.send<TaskStepDto>(this.workspacePath(`tasks/${taskId}/steps/${stepId}/${field}`, workspaceId), 'PATCH', body);
    if (saved.id !== stepId || saved.taskId !== taskId) throw new Error('The checklist receipt did not match this task.');
    return saved;
  }

  async deleteStep(taskId: number, stepId: number, workspaceId?: number): Promise<void> {
    await this.send(this.workspacePath(`tasks/${taskId}/steps/${stepId}`, workspaceId), 'DELETE');
  }

  async getActivity(taskId: number, workspaceId?: number): Promise<TaskActivityEntryDto[]> {
    return this.readCompleteCollection(this.workspacePath(`tasks/${taskId}/activity`, workspaceId));
  }

  async addActivity(taskId: number, body: string, workspaceId?: number, admission?: () => boolean): Promise<TaskActivityEntryDto> {
    return this.send(this.workspacePath(`tasks/${taskId}/activity`, workspaceId), 'POST', { body }, undefined, admission);
  }

  async updateActivity(taskId: number, activityId: number, body: string, workspaceId?: number, admission?: () => boolean): Promise<TaskActivityEntryDto> {
    return this.send(this.workspacePath(`tasks/${taskId}/activity/${activityId}`, workspaceId), 'PATCH', { body }, undefined, admission);
  }

  async deleteActivity(taskId: number, activityId: number, workspaceId?: number, admission?: () => boolean): Promise<void> {
    await this.send(this.workspacePath(`tasks/${taskId}/activity/${activityId}`, workspaceId), 'DELETE', undefined, undefined, admission);
  }

  async getTags(workspaceId?: number, signal?: AbortSignal): Promise<TaskTagDto[]> {
    const requestSignal = signal ?? new AbortController().signal;
    return readPreparedCatalog(() => this.readCompleteCollection<TaskTagDto>(
      this.workspacePath('tags', workspaceId), {}, requestSignal), requestSignal);
  }

  async supportsTagPaging(signal: AbortSignal): Promise<boolean> {
    const capabilities = await this.getPagingCapabilities();
    signal.throwIfAborted();
    return Boolean(capabilities?.collections.includes('tags') && capabilities.collections.includes('tag-catalog-anchors'));
  }

  async getTagsPage(workspaceId: number, query: string, cursor: string | null, signal: AbortSignal, seek: TagSeek = {}): Promise<CollectionPage<TaskTagDto>> {
    if (query.length > 500 || (seek.anchorTagId !== undefined && seek.beforeTagId !== undefined)
      || [seek.anchorTagId, seek.beforeTagId].some(id => id !== undefined && (!Number.isSafeInteger(id) || id <= 0)))
      throw new Error('Tag search must fit within 500 characters and use one positive real tag anchor.');
    const capabilities = await this.getPagingCapabilities();
    signal.throwIfAborted();
    if (!capabilities?.collections.includes('tags')) throw new Error('Tag collection support is unavailable.');
    if ((seek.anchorTagId !== undefined || seek.beforeTagId !== undefined) && !capabilities.collections.includes('tag-catalog-anchors'))
      throw new Error('Reversible tag collection support is unavailable.');
    const page = await readPreparedCatalog(() => this.get<CollectionPage<TaskTagDto>>(
      `${this.workspacePath('tags', workspaceId)}${buildQuery({ q: query, cursor: cursor ?? undefined, pageSize: 50, ...seek })}`, signal), signal);
    if (!Array.isArray(page.items) || page.items.length > 50 || !page.collectionVersion?.trim()
      || (page.nextCursor !== null && (typeof page.nextCursor !== 'string' || !page.nextCursor.trim()))
      || (page.items.length === 0 && page.nextCursor !== null)
      || new Set(page.items.map(tag => tag.id)).size !== page.items.length
      || page.items.some(tag => !Number.isSafeInteger(tag.id) || tag.id <= 0 || tag.workspaceId !== workspaceId || typeof tag.name !== 'string')
      || (cursor === null && (!Number.isSafeInteger(page.totalCount) || page.totalCount! < page.items.length))
      || ((seek.anchorTagId !== undefined || seek.beforeTagId !== undefined) && !page.isAnchoredWindow))
      throw new Error('Tag discovery did not match the owned workspace and bounded window.');
    return page;
  }

  async getTagSelection(workspaceId: number, tags: string, signal: AbortSignal): Promise<TagSelection> {
    if (tags.length > 2000) throw new Error('Tags must fit within 2,000 characters. Your selection is unchanged.');
    if (!await this.supportsTagPaging(signal)) throw new Error('This server does not support the required tag catalog contract.');
    const selection = await readPreparedCatalog(() => this.send<TagSelection>(this.workspacePath('tags/selection', workspaceId), 'POST', { tags }, signal), signal);
    const names = new Set(tags.split(',').map(name => name.trim()).filter(Boolean));
    if (!selection.collectionVersion?.trim() || !Array.isArray(selection.items) || selection.items.length !== names.size
      || new Set(selection.items.map(item => item.name)).size !== names.size
      || selection.items.some(item => !names.has(item.name) || item.selected &&
        (!Number.isSafeInteger(item.selected.id) || item.selected.id <= 0 || item.selected.workspaceId !== workspaceId)))
      throw new Error('Selected tags did not match the owned workspace and names.');
    return selection;
  }

  async saveTag(tag: TaskTagDto, workspaceId?: number, admission?: TagMutationAdmission): Promise<TaskTagDto> {
    return this.send(this.workspacePath(tag.id ? `tags/${tag.id}` : 'tags', workspaceId), tag.id ? 'PATCH' : 'POST', tag, admission?.signal, admission?.current);
  }

  async deleteTag(tagId: number, removeFromTasks = true, workspaceId?: number, admission?: TagMutationAdmission): Promise<void> {
    await this.send(`${this.workspacePath(`tags/${tagId}`, workspaceId)}?removeFromTasks=${removeFromTasks}`, 'DELETE', undefined, admission?.signal, admission?.current);
  }

  async getListsPage(workspaceId: number, filters: DiscoveryPageFilters, cursor: string | null, signal: AbortSignal,
    position?: { anchorListId?: number; beforeListId?: number }): Promise<CollectionPage<ListCardRead>> {
    const capabilities = await this.getPagingCapabilities();
    signal.throwIfAborted();
    if (!capabilities?.collections.includes('lists')) throw new Error('Paged lists are not available on this server yet.');
    if ((position?.anchorListId !== undefined || position?.beforeListId !== undefined)
      && (!capabilities.collections.includes('list-anchors') || !capabilities.collections.includes('list-before-anchors'))) {
      throw new Error('Reversible list discovery is unavailable on this server.');
    }
    if (
      [position?.anchorListId, position?.beforeListId].some(id =>
        id !== undefined && (!Number.isSafeInteger(id) || id <= 0))
      || position?.anchorListId !== undefined && position?.beforeListId !== undefined
    ) {
      throw new Error('Choose one valid list position.');
    }
    const query = buildQuery({ ...filters, ...position, cursor: cursor ?? undefined, pageSize: 50 });
    const page = await this.get<CollectionPage<TaskListSummaryDto>>(`${this.workspacePath('lists', workspaceId)}${query}`, signal);
    return { ...page, items: page.items.map(list => ({ ...list, workspaceId: list.workspaceId ?? undefined,
      updatedAt: list.updatedAt ?? undefined, archivedAt: list.archivedAt ?? undefined, readKind: 'summary' as const })) };
  }

  async getListMetadata(listId: number, workspaceId: number, signal: AbortSignal): Promise<TaskListDto> {
    const capabilities = await this.getPagingCapabilities();
    signal.throwIfAborted();
    if (!capabilities?.collections.includes('lists')) throw new Error('List metadata is not available on this server yet.');
    return this.get(this.workspacePath(`lists/${listId}/metadata`, workspaceId), signal);
  }

  async saveList(list: TaskListDto, workspaceId?: number): Promise<TaskListDto> {
    if ('readKind' in list && list.readKind === 'summary') throw new Error('Read the complete list before saving changes.');
    if (list.id) return this.send(this.workspacePath(`lists/${list.id}`, workspaceId), 'PATCH', list);
    const capabilities = await this.getPagingCapabilities();
    if (!capabilities?.collections.includes('list-append')) throw new Error('Safe list creation is not available on this server yet.');
    return this.send(this.workspacePath('lists', workspaceId), 'POST', { ...list, sortOrder: 0, appendToEnd: true });
  }

  async deleteList(listId: number, workspaceId?: number): Promise<void> {
    await this.send(this.workspacePath(`lists/${listId}`, workspaceId), 'DELETE');
  }

  async getListItems(listId: number, options: TaskListItemSearchOptions = {}): Promise<TaskListItemDto[]> {
    return this.readCompleteCollection(this.workspacePath(`lists/${listId}/items`), {
      From: options.from,
      IncludeArchived: options.includeArchived,
      IncludeCompleted: options.includeCompleted,
      Query: options.query,
      To: options.to,
    });
  }

  async getStepPage(taskId: number, workspaceId: number, cursor: string | null, signal: AbortSignal,
    anchorStepId?: number, requireCounts = false, beforeStepId?: number, requireReverse = false, pageSize = 50): Promise<CollectionPage<TaskStepDto>> {
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 50) throw new Error('Choose a bounded checklist page size.');
    if ([anchorStepId, beforeStepId].some(id => id !== undefined && (!Number.isSafeInteger(id) || id <= 0))
      || anchorStepId !== undefined && beforeStepId !== undefined) throw new Error('Choose one valid checklist position.');
    const capabilities = await this.getPagingCapabilities();
    signal.throwIfAborted();
    if (!capabilities?.collections.includes('task-steps')) throw new Error('Checklist collection support is unavailable.');
    if (requireCounts && !capabilities.collections.includes('task-step-counts')) {
      throw new Error('Complete checklist counts are not available on this server yet.');
    }
    if (anchorStepId !== undefined && !capabilities.collections.includes('task-step-anchors')) {
      throw new Error('This server cannot restore the checklist position.');
    }
    if ((requireReverse || beforeStepId !== undefined) && (!capabilities.collections.includes('task-step-anchors')
      || !capabilities.collections.includes('task-step-before-anchors'))) throw new Error('Reversible checklist paging is unavailable on this server.');
    const query = buildQuery({ pageSize, cursor: cursor ?? undefined, anchorStepId, beforeStepId });
    const page = await this.get<CollectionPage<TaskStepDto>>(`${this.workspacePath(`tasks/${taskId}/steps`, workspaceId)}${query}`, signal);
    if (!Array.isArray(page.items) || page.items.length > pageSize || !page.collectionVersion
      || typeof page.collectionVersion !== 'string' || new Set(page.items.map(item => item.id)).size !== page.items.length
      || page.items.some(item => !Number.isSafeInteger(item.id) || item.id <= 0 || item.taskId !== taskId)
      || page.nextCursor !== null && (typeof page.nextCursor !== 'string' || !page.nextCursor)
      || !page.items.length && page.nextCursor !== null
      || requireCounts && !cursor && (!Number.isSafeInteger(page.totalCount) || !Number.isSafeInteger(page.stepCounts?.completedCount)
        || page.totalCount! < 0 || page.stepCounts!.completedCount < 0 || page.stepCounts!.completedCount > page.totalCount!)
      || (anchorStepId !== undefined || beforeStepId !== undefined) && !page.isAnchoredWindow
      || !cursor && anchorStepId !== undefined && page.items[0]?.id !== anchorStepId)
      throw new Error('The checklist response does not match this task window.');
    return page;
  }

  async getOwnedStep(taskId: number, workspaceId: number, stepId: number): Promise<TaskStepDto> {
    const step = await this.get<TaskStepDto>(this.workspacePath(`tasks/${taskId}/steps/${stepId}`, workspaceId));
    if (step.id !== stepId || step.taskId !== taskId) throw new Error('The checklist step does not belong to this task.');
    return step;
  }

  async appendStep(taskId: number, workspaceId: number, title: string, collectionVersion: string): Promise<{ step: TaskStepDto; collectionVersion: string }> {
    const capabilities = await this.getPagingCapabilities();
    if (!capabilities?.collections.includes('step-append')) throw new Error('Safe checklist append is unavailable on this server.');
    return this.send(this.workspacePath(`tasks/${taskId}/steps/append`, workspaceId), 'POST', { title, collectionVersion });
  }

  async getListItem(listId: number, itemId: number, workspaceId: number, signal?: AbortSignal): Promise<TaskListItemDto> {
    return this.get(this.workspacePath(`lists/${listId}/items/${itemId}`, workspaceId), signal);
  }

  async getListItemsPage(
    listId: number, workspaceId: number, options: TaskListItemSearchOptions,
    cursor: string | null, dueTodayFrom: string, dueTodayTo: string, signal?: AbortSignal,
    position?: { anchorItemId?: number; beforeItemId?: number },
  ): Promise<CollectionPage<TaskListItemDto>> {
    const capabilities = await this.getPagingCapabilities();
    signal?.throwIfAborted();
    const filters = {
      From: options.from, To: options.to, IncludeArchived: options.includeArchived,
      IncludeCompleted: options.includeCompleted, Query: options.query,
    };
    if (!capabilities?.collections.includes('list-items')) throw new Error('List item collection support is unavailable.');
    if (!capabilities.collections.includes('list-item-anchors') || !capabilities.collections.includes('list-item-before-anchors')) {
      throw new Error('Reversible list items are unavailable on this server.');
    }
    if (
      [position?.anchorItemId, position?.beforeItemId].some(id =>
        id !== undefined && (!Number.isSafeInteger(id) || id <= 0))
      || position?.anchorItemId !== undefined && position?.beforeItemId !== undefined
    ) {
      throw new Error('Choose one valid item position.');
    }
    const query = buildQuery({ ...filters, ...position, pageSize: 50, cursor: cursor ?? undefined, dueTodayFrom, dueTodayTo });
    return this.get(`${this.workspacePath(`lists/${listId}/items`, workspaceId)}${query}`, signal);
  }

  async saveListItem(listId: number, item: TaskListItemDto): Promise<TaskListItemDto> {
    return item.id
      ? this.send(this.workspacePath(`lists/${listId}/items/${item.id}`), 'PATCH', item)
      : this.send(this.workspacePath(`lists/${listId}/items`), 'POST', item);
  }

  async deleteListItem(listId: number, itemId: number): Promise<void> {
    await this.send(this.workspacePath(`lists/${listId}/items/${itemId}`), 'DELETE');
  }

  async toggleListItem(listId: number, itemId: number, isCompleted: boolean): Promise<TaskListItemDto> {
    return this.send(this.workspacePath(`lists/${listId}/items/${itemId}/toggle`), 'POST', { isCompleted });
  }

  async reorderListItems(listId: number, orderedItemIds: number[]): Promise<void> {
    await this.send(this.workspacePath(`lists/${listId}/items/reorder`), 'POST', { orderedItemIds });
  }

  async convertListItemToTask(listId: number, itemId: number, boardId: number, columnName?: string, workspaceId?: number): Promise<TaskDto> {
    return this.send(this.workspacePath(`lists/${listId}/items/${itemId}/convert-to-task`, workspaceId), 'POST', { boardId, columnName });
  }

  async convertTaskToListItem(listId: number, taskId: number, workspaceId?: number): Promise<TaskListItemDto> {
    return this.send(this.workspacePath(`lists/${listId}/items/from-task`, workspaceId), 'POST', { taskId });
  }

  async chat(messages: AiChatMessage[], boardId?: number): Promise<AiChatResponse> {
    return this.send(this.workspacePath('ai/chat'), 'POST', { boardId, messages, workspaceId: this.workspaceId?.toString() });
  }

  async executeAiAction(action: AiPendingAction, workspaceId?: number): Promise<AiToolResult> {
    return this.send(this.workspacePath('ai/actions/execute', workspaceId), 'POST', {
      arguments: action.arguments ?? {},
      name: action.name,
    });
  }

  async getAiConversations(workspaceId?: number): Promise<AiConversationSummaryDto[]> {
    return this.readCompleteCollection(this.workspacePath('ai/conversations', workspaceId));
  }

  async positionListItem(listId: number, itemId: number, workspaceId: number,
    position: { beforeItemId: number | null; afterItemId: number | null; collectionVersion: string }): Promise<TaskListItemDto> {
    return this.send(this.workspacePath(`lists/${listId}/items/${itemId}/position`, workspaceId), 'POST', position);
  }

  async getActivityPage(taskId: number, workspaceId: number, cursor: string | null, signal?: AbortSignal,
    anchorActivityId?: number, beforeActivityId?: number, requireReverse = false): Promise<CollectionPage<TaskActivityEntryDto>> {
    if ([anchorActivityId, beforeActivityId].some(id => id !== undefined && (!Number.isSafeInteger(id) || id <= 0))
      || (anchorActivityId !== undefined && beforeActivityId !== undefined)) throw new Error('Choose one valid activity seek.');
    const capabilities = await this.getPagingCapabilities();
    signal?.throwIfAborted();
    if (!capabilities?.collections.includes('task-activity')) throw new Error('Activity collection support is unavailable.');
    if ((requireReverse || anchorActivityId !== undefined || beforeActivityId !== undefined)
      && (!capabilities.collections.includes('task-activity-anchors') || !capabilities.collections.includes('task-activity-before-anchors')))
      throw new Error('Reversible activity support is unavailable. Retry after the server update.');
    const query = buildQuery({ pageSize: 50, cursor: cursor ?? undefined, anchorActivityId, beforeActivityId });
    const page = await this.get<CollectionPage<TaskActivityEntryDto>>(this.workspacePath(`tasks/${taskId}/activity${query}`, workspaceId), signal);
    if (!Array.isArray(page.items) || page.items.length > 50 || !page.collectionVersion
      || new Set(page.items.map(item => item.id)).size !== page.items.length
      || page.items.some(item => !Number.isSafeInteger(item.id) || item.id <= 0 || item.taskId !== taskId
        || item.deletedAt != null || item.id === beforeActivityId || typeof item.body !== 'string'
        || !Number.isFinite(Date.parse(item.createdAt)))
      || (page.nextCursor !== null && (typeof page.nextCursor !== 'string' || !page.nextCursor))
      || (!page.items.length && page.nextCursor)
      || (cursor === null && (!Number.isSafeInteger(page.totalCount) || page.totalCount! < page.items.length))
      || ((anchorActivityId !== undefined || beforeActivityId !== undefined) && !page.isAnchoredWindow)
      || (anchorActivityId !== undefined && cursor === null && page.items[0]?.id !== anchorActivityId))
      throw new Error('The activity response does not match the requested task window.');
    return page;
  }

  async getAiConversationsPage(workspaceId: number, cursor: string | null, signal?: AbortSignal,
    anchorConversationId?: number, beforeConversationId?: number, requireReverse = false): Promise<CollectionPage<AiConversationSummaryDto>> {
    this.validateAiSeek(anchorConversationId, beforeConversationId);
    const capabilities = await this.getPagingCapabilities();
    signal?.throwIfAborted();
    if (!capabilities?.collections.includes('ai-conversations')) {
      throw new Error('This server has not enabled paged chat history yet. Please try again after the server update.');
    }
    this.requireAiReverse(capabilities, 'ai-conversation', requireReverse || anchorConversationId !== undefined || beforeConversationId !== undefined);
    const query = buildQuery({ pageSize: 50, cursor: cursor ?? undefined, anchorConversationId, beforeConversationId });
    const page = await this.get<CollectionPage<AiConversationSummaryDto>>(this.workspacePath(`ai/conversations${query}`, workspaceId), signal);
    this.validateAiPage(page, cursor, anchorConversationId, beforeConversationId);
    if (page.items.some(item => !this.isValidAiSummary(item, workspaceId))) {
      throw new Error('Chat history belongs to another workspace or has an invalid ordering key.');
    }
    return page;
  }

  private validateAiSeek(anchorId?: number, beforeId?: number): void {
    if ([anchorId, beforeId].some(id => id !== undefined && (!Number.isSafeInteger(id) || id <= 0))
      || (anchorId !== undefined && beforeId !== undefined)) throw new Error('Choose one valid chat history seek.');
  }

  private isValidAiSummary(summary: AiConversationSummaryDto, workspaceId: number): boolean {
    return Boolean(summary) && Number.isSafeInteger(summary.id) && summary.id > 0
      && summary.workspaceId === workspaceId && typeof summary.title === 'string'
      && Number.isFinite(Date.parse(summary.lastMessageAt || summary.updatedAt));
  }

  private requireAiReverse(capabilities: PagingCapabilities, prefix: string, required: boolean): void {
    if (required && (!capabilities.collections.includes(`${prefix}-anchors`)
      || !capabilities.collections.includes(`${prefix}-before-anchors`))) {
      throw new Error('Reversible chat history is unavailable. Retry after the server update.');
    }
  }

  private validateAiPage<T extends { id: number }>(page: CollectionPage<T>, cursor: string | null,
    anchorId?: number, beforeId?: number): void {
    this.validateAiPageEnvelope(page, cursor);
    if (new Set(page.items.map(item => item.id)).size !== page.items.length
      || page.items.some(item => !Number.isSafeInteger(item.id) || item.id <= 0 || item.id === beforeId)) {
      throw new Error('Chat history contains an invalid or duplicate row identity.');
    }
    if ((cursor === null && (!Number.isSafeInteger(page.totalCount) || page.totalCount! < page.items.length))
      || ((anchorId !== undefined || beforeId !== undefined) && !page.isAnchoredWindow)
      || (anchorId !== undefined && cursor === null && page.items[0]?.id !== anchorId)) {
      throw new Error('The chat response does not match the requested window.');
    }
  }

  private validateAiPageEnvelope<T>(page: CollectionPage<T>, cursor: string | null): void {
    if (!Array.isArray(page.items) || page.items.length > 50 || !page.collectionVersion
      || (page.nextCursor !== null && (typeof page.nextCursor !== 'string' || !page.nextCursor))
      || (!page.items.length && page.nextCursor) || (cursor !== null && page.nextCursor === cursor)) {
      throw new Error('The chat response contains an invalid continuation.');
    }
  }

  private async getPagingCapabilities(): Promise<PagingCapabilities | null> {
    return this.pagingCapabilities.read();
  }

  async getWorkspacesPage(filters: DiscoveryPageFilters, cursor: string | null, signal?: AbortSignal,
    position?: { anchorWorkspaceId?: number; beforeWorkspaceId?: number }, exportOnly = false): Promise<CollectionPage<WorkspaceDto>> {
    const capabilities = await this.getPagingCapabilities();
    signal?.throwIfAborted();
    if (!capabilities?.collections.includes('workspaces')) throw new Error('Paged workspaces are not available on this server yet.');
    if ((position?.anchorWorkspaceId !== undefined || position?.beforeWorkspaceId !== undefined)
      && (!capabilities.collections.includes('workspace-anchors') || !capabilities.collections.includes('workspace-before-anchors'))) {
      throw new Error('Reversible workspace discovery is unavailable.');
    }
    if ([position?.anchorWorkspaceId, position?.beforeWorkspaceId].some(id => id !== undefined && (!Number.isSafeInteger(id) || id <= 0))
      || position?.anchorWorkspaceId !== undefined && position?.beforeWorkspaceId !== undefined) {
      throw new Error('Choose one valid workspace position.');
    }
    const query = new URLSearchParams({ pageSize: '50', query: filters.query, archive: filters.archive });
    if (cursor !== null) query.set('cursor', cursor);
    if (position?.anchorWorkspaceId !== undefined) query.set('anchorWorkspaceId', String(position.anchorWorkspaceId));
    if (position?.beforeWorkspaceId !== undefined) query.set('beforeWorkspaceId', String(position.beforeWorkspaceId));
    const path = exportOnly ? '/api/v1/workspace-exports/workspaces' : '/api/v1/workspaces';
    return this.get(`${path}?${query}`, signal);
  }

  async createAiConversation(request: CreateAiConversationRequestDto, workspaceId?: number): Promise<AiConversationDetailDto> {
    return this.send(this.workspacePath('ai/conversations', workspaceId), 'POST', request);
  }

  async getAiConversation(conversationId: number, workspaceId?: number): Promise<AiConversationDetailDto> {
    return this.get(this.workspacePath(`ai/conversations/${conversationId}`, workspaceId));
  }

  async getAiConversationMessagesPage(conversationId: number, workspaceId: number, cursor: string | null, signal?: AbortSignal,
    anchorMessageId?: number, beforeMessageId?: number, requireReverse = false): Promise<CollectionPage<AiConversationMessageDto>> {
    this.validateAiSeek(anchorMessageId, beforeMessageId);
    const capabilities = await this.getPagingCapabilities();
    signal?.throwIfAborted();
    if (!capabilities?.collections.includes('ai-messages')) throw new Error('Paged messages are not available on this server yet.');
    this.requireAiReverse(capabilities, 'ai-message', requireReverse || anchorMessageId !== undefined || beforeMessageId !== undefined);
    const query = buildQuery({ pageSize: 50, cursor: cursor ?? undefined, anchorMessageId, beforeMessageId });
    const page = await this.get<CollectionPage<AiConversationMessageDto>>(
      this.workspacePath(`ai/conversations/${conversationId}/messages${query}`, workspaceId), signal);
    this.validateAiPage(page, cursor, anchorMessageId, beforeMessageId);
    if (page.items.some(item => !this.isValidAiMessage(item, conversationId))) {
      throw new Error('Messages belong to another chat or have an invalid ordering key.');
    }
    return page;
  }

  private isValidAiMessage(message: AiConversationMessageDto, conversationId: number): boolean {
    return Boolean(message) && Number.isSafeInteger(message.id) && message.id > 0
      && message.conversationId === conversationId && Number.isFinite(Date.parse(message.createdAt))
      && typeof message.content === 'string' && typeof message.role === 'string'
      && Array.isArray(message.actions) && message.actions.every(action => this.isValidAiAction(action, message.id));
  }

  private isValidAiAction(action: AiConversationActionDto, messageId: number): boolean {
    return Boolean(action) && Number.isSafeInteger(action.id) && action.id > 0 && action.conversationMessageId === messageId
      && typeof action.name === 'string' && typeof action.status === 'string'
      && action.arguments !== null && typeof action.arguments === 'object'
      && !Array.isArray(action.arguments) && (action.resultContent == null || typeof action.resultContent === 'string');
  }

  async getAiWorkspaceContext(workspaceId: number, boardId?: number, signal?: AbortSignal): Promise<AiWorkspaceContextDto> {
    const capabilities = await this.getPagingCapabilities();
    signal?.throwIfAborted();
    if (!capabilities?.collections.includes('ai-workspace-context')) throw new Error('Workspace context is not available on this server yet.');
    const query = new URLSearchParams({ profile: 'web-v1', timeZoneId: Intl.DateTimeFormat().resolvedOptions().timeZone });
    if (boardId !== undefined) query.set('boardId', boardId.toString());
    const context = await this.get<AiWorkspaceContextDto>(this.workspacePath(`ai/workspace-context?${query}`, workspaceId), signal);
    if (context.workspaceId !== workspaceId || context.profile !== 'web-v1') throw new Error('Workspace context belongs to another selection.');
    return context;
  }

  async getAiConversationQuoteContext(conversationId: number, workspaceId: number): Promise<AiChatMessage[]> {
    const capabilities = await this.getPagingCapabilities();
    if (!capabilities?.collections.includes('ai-messages')) throw new Error('Conversation context is not available on this server yet.');
    const response = await this.get<{ messages: AiChatMessage[]; historyPolicy: string }>(this.workspacePath(`ai/conversations/${conversationId}/context`, workspaceId));
    if (response.historyPolicy !== 'first-80-created-at-id-v1'
      || !Array.isArray(response.messages) || response.messages.length > 80) throw new Error('Unsupported conversation context policy.');
    return response.messages;
  }

  async deleteAiConversation(conversationId: number, workspaceId?: number): Promise<void> {
    await this.send(this.workspacePath(`ai/conversations/${conversationId}`, workspaceId), 'DELETE');
  }

  async deleteAllAiConversations(): Promise<void> {
    await this.send('/api/v1/ai/conversations', 'DELETE');
  }

  async sendAiConversationMessage(
    conversationId: number,
    request: SendAiConversationMessageRequestDto,
    workspaceId?: number,
  ): Promise<SendAiConversationMessageResponseDto> {
    return this.send(this.workspacePath(`ai/conversations/${conversationId}/messages`, workspaceId), 'POST', request);
  }

  async executeAiConversationAction(conversationId: number, actionId: number, workspaceId?: number): Promise<ExecuteAiConversationActionResponseDto> {
    return this.send(this.workspacePath(`ai/conversations/${conversationId}/actions/${actionId}/execute`, workspaceId), 'POST');
  }

  async getAiPendingActionsPage(conversationId: number, workspaceId: number, cursor: string | null,
    signal: AbortSignal, seek: { anchorId?: number; beforeId?: number } = {}): Promise<CollectionPage<AiConversationActionDto>> {
    const capabilities = await this.getPagingCapabilities();
    signal.throwIfAborted();
    if (!capabilities?.collections.includes('ai-pending-actions')
      || !capabilities.collections.includes('ai-pending-action-anchors')
      || !capabilities.collections.includes('ai-pending-action-before-anchors')) {
      throw new Error('Reversible saved action recovery is not available on this server yet.');
    }
    if ([seek.anchorId, seek.beforeId].some(id => id !== undefined && (!Number.isSafeInteger(id) || id <= 0))
      || (seek.anchorId !== undefined && seek.beforeId !== undefined)) {
      throw new Error('Choose one valid saved-action seek direction.');
    }
    const query = new URLSearchParams({ pageSize: '50', status: 'recoverable', autoAppliedOnly: 'true' });
    if (cursor !== null) query.set('cursor', cursor);
    if (seek.anchorId !== undefined) query.set('anchorActionId', String(seek.anchorId));
    if (seek.beforeId !== undefined) query.set('beforeActionId', String(seek.beforeId));
    const page = await this.get<CollectionPage<AiConversationActionDto>>(
      this.workspacePath(`ai/conversations/${conversationId}/pending-actions?${query}`, workspaceId), signal);
    if (!Array.isArray(page.items) || page.items.length > 50 || !page.collectionVersion?.trim()
      || (page.nextCursor !== null && (typeof page.nextCursor !== 'string' || !page.nextCursor.trim()))
      || (page.items.length === 0 && page.nextCursor !== null)
      || (cursor === null && (!Number.isSafeInteger(page.totalCount) || page.totalCount! < page.items.length))
      || (cursor !== null && page.nextCursor === cursor)
      || page.items.some((action, index) => !Number.isSafeInteger(action.id) || action.id <= 0
        || !action.isAutoApplied || !['pending', 'executing', 'execution_unknown'].includes(action.status)
        || (index > 0 && action.id <= page.items[index - 1].id)
        || (seek.beforeId !== undefined && action.id >= seek.beforeId))
      || (cursor === null && seek.anchorId !== undefined && page.items[0]?.id !== seek.anchorId)
      || ((seek.anchorId !== undefined || seek.beforeId !== undefined) && page.isAnchoredWindow !== true)) {
      throw new Error('Saved-action paging returned an invalid bounded page.');
    }
    return page;
  }

  async quoteAiChatUsage(messages: AiChatMessage[], boardId?: number): Promise<BillingUsageQuoteResponse> {
    return this.send('/api/v1/billing/usage/ai-chat/quote', 'POST', { boardId: boardId?.toString(), messages, workspaceId: this.workspaceId?.toString() });
  }

  async getTodayOverview(query: AgendaQuery, signal: AbortSignal): Promise<TodayOverviewRead> {
    const capabilities = await this.getPagingCapabilities();
    signal.throwIfAborted();
    if (!capabilities?.collections.includes('agenda-summary') || !capabilities.collections.includes('agenda-tasks')
      || !capabilities.collections.includes('agenda-task-anchors') || !capabilities.collections.includes('agenda-task-before-anchors')) {
      throw new Error('Reversible agenda is not available on this server yet.');
    }
    const summary = await this.get<TodaySummaryDto>(`/api/v1/agenda/today/summary${buildAgendaQuery(query, this.workspaceId)}`, signal);
    if (!summary.collectionVersion || typeof summary.collectionVersion !== 'string'
      || [summary.dueTodayCount, summary.overdueCount].some(count => !Number.isSafeInteger(count) || count < 0)
      || [summary.upcoming, summary.highPriority, summary.listItemsDueToday].some(items => !Array.isArray(items) || items.length > 8)
      || [...summary.upcoming, ...summary.highPriority, ...summary.listItemsDueToday].some(item => !Number.isSafeInteger(item.id) || item.id <= 0
        || (query.scope === 'current' && item.workspaceId !== (query.workspaceId ?? this.workspaceId))))
      throw new Error('Agenda summary did not match the owned bounded previews.');
    return { kind: 'paged', summary };
  }

  async getAgendaTasksPage(section: AgendaTaskSection, query: AgendaQuery, cursor: string | null, signal: AbortSignal,
    seek: { anchorTaskId?: number; beforeTaskId?: number; collectionVersion?: string; requireReverse?: boolean } = {}): Promise<CollectionPage<AgendaTaskDto>> {
    const capabilities = await this.getPagingCapabilities();
    signal.throwIfAborted();
    if (!capabilities?.collections.includes('agenda-tasks')) throw new Error('Paged agenda tasks are not available on this server yet.');
    if (seek.requireReverse && (!capabilities.collections.includes('agenda-task-anchors')
      || !capabilities.collections.includes('agenda-task-before-anchors'))) {
      throw new Error('Reversible agenda tasks are not available on this server yet.');
    }
    if ((seek.anchorTaskId !== undefined && seek.beforeTaskId !== undefined)
      || [seek.anchorTaskId, seek.beforeTaskId].some(id => id !== undefined && (!Number.isSafeInteger(id) || id <= 0)))
      throw new Error('Agenda seek requires one positive task identity.');
    if ((seek.anchorTaskId !== undefined && !capabilities.collections.includes('agenda-task-anchors'))
      || (seek.beforeTaskId !== undefined && !capabilities.collections.includes('agenda-task-before-anchors')))
      throw new Error('Reversible agenda tasks are not available on this server yet.');
    const parameters = new URLSearchParams(buildAgendaQuery(query, this.workspaceId).replace(/^\?/, ''));
    parameters.set('pageSize', '50');
    if (cursor) parameters.set('cursor', cursor);
    if (seek.anchorTaskId !== undefined) parameters.set('anchorTaskId', String(seek.anchorTaskId));
    if (seek.beforeTaskId !== undefined) parameters.set('beforeTaskId', String(seek.beforeTaskId));
    if (seek.collectionVersion !== undefined) parameters.set('collectionVersion', seek.collectionVersion);
    const page = await this.get<CollectionPage<AgendaTaskDto>>(`/api/v1/agenda/${section}/tasks?${parameters}`, signal);
    // Existing adjacent consumers keep their default transport contract. The
    // bounded Today owner and explicit seekers require the stronger admission.
    if (section !== 'today-due' && section !== 'today-overdue'
      && !seek.requireReverse && seek.anchorTaskId === undefined && seek.beforeTaskId === undefined) return page;
    if (!Array.isArray(page.items) || page.items.length > 50 || !page.collectionVersion
      || page.items.some(task => !Number.isSafeInteger(task.id) || task.id <= 0
        || (query.scope === 'current' && task.workspaceId !== (query.workspaceId ?? this.workspaceId)))
      || new Set(page.items.map(task => task.id)).size !== page.items.length
      || (page.nextCursor !== null && (typeof page.nextCursor !== 'string' || !page.nextCursor))
      || (!page.items.length && page.nextCursor)
      || ((seek.anchorTaskId !== undefined || seek.beforeTaskId !== undefined) && !page.isAnchoredWindow)
      || (!cursor && seek.anchorTaskId !== undefined && page.items[0]?.id !== seek.anchorTaskId)
      || (seek.beforeTaskId !== undefined && page.items.some(task => task.id === seek.beforeTaskId))
      || (!cursor && (!Number.isSafeInteger(page.totalCount) || page.totalCount! < page.items.length)))
      throw new Error('Agenda response did not match the owned task window.');
    return page;
  }

  async getCalendarMonth(query: CalendarDaysQuery, signal: AbortSignal): Promise<CalendarMonthRead> {
    const capabilities = await this.getPagingCapabilities();
    signal.throwIfAborted();
    if (!capabilities?.collections.includes('calendar-days') || !capabilities.collections.includes('calendar-day-effective-due')
      || !capabilities.collections.includes('calendar-day-anchors') || !capabilities.collections.includes('calendar-day-before-anchors'))
      throw new Error('Reversible calendar with matching due-date ordering is not available on this server yet.');
    const summary = await this.get<CalendarDaysSummary>(`/api/v1/agenda/calendar/days?${calendarParameters(query)}`, signal);
    if (!summary.collectionVersion || !Array.isArray(summary.days) || summary.days.length > 366
      || summary.days.some(day => !Number.isSafeInteger(day.totalCount) || day.totalCount < 0
        || day.date < query.fromDate || day.date >= query.toDate)
      || new Set(summary.days.map(day => day.date)).size !== summary.days.length) throw new Error('Calendar counts are invalid.');
    return { kind: 'paged', summary, anchorsSupported: capabilities.collections.includes('calendar-day-anchors') };
  }

  async getCalendarDayPage(query: CalendarDaysQuery, date: string, cursor: string | null, signal: AbortSignal): Promise<CollectionPage<AgendaTaskDto>> {
    if ((query.anchorTaskId !== undefined && query.beforeTaskId !== undefined)
      || [query.anchorTaskId, query.beforeTaskId].some(id => id !== undefined && (!Number.isSafeInteger(id) || id <= 0)))
      throw new Error('Calendar seek requires one positive task identity.');
    const parameters = calendarParameters(query);
    parameters.set('pageSize', '50');
    if (cursor) parameters.set('cursor', cursor);
    const page = await this.get<CollectionPage<AgendaTaskDto>>(`/api/v1/agenda/calendar/days/${encodeURIComponent(date)}/tasks?${parameters}`, signal);
    if (!Array.isArray(page.items) || page.items.length > 50 || !page.collectionVersion
      || page.items.some(task => query.scope === 'current' && task.workspaceId !== query.workspaceId)
      || ((query.anchorTaskId !== undefined || query.beforeTaskId !== undefined) && !page.isAnchoredWindow)
      || (!cursor && query.anchorTaskId !== undefined && page.items[0]?.id !== query.anchorTaskId)
      || (query.beforeTaskId !== undefined && page.items.some(task => task.id === query.beforeTaskId))
      || (!cursor && (!Number.isSafeInteger(page.totalCount) || page.totalCount! < page.items.length)))
      throw new Error('Calendar response did not match the owned task window.');
    return page;
  }

  async supportsAiExchanges(): Promise<boolean> {
    const capabilities = await this.getPagingCapabilities();
    if (!capabilities?.collections.includes('ai-exchanges')) throw new Error('Recoverable Kora requests are not available on this server yet.');
    return true;
  }

  async aiExchangeStorageKey(workspaceId: number): Promise<string> {
    if (!this.recoveryAccountKey || workspaceId <= 0) throw new Error('A signed-in workspace is required for Kora recovery.');
    const scope = new TextEncoder().encode(JSON.stringify([apiBaseUrl, this.recoveryAccountKey, workspaceId]));
    const hash = await crypto.subtle.digest('SHA-256', scope);
    return `kanban-tasker:kora-exchange:${Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')}`;
  }

  async sendAiExchange(conversationId: number, request: SendAiConversationMessageRequestDto, workspaceId: number): Promise<AiConversationExchangeResult> {
    const result = await this.send<AiConversationExchangeResult>(
      this.workspacePath(`ai/conversations/${conversationId}/messages/send`, workspaceId), 'POST', request);
    this.validateAiExchange(result, conversationId, workspaceId, request.clientMessageId);
    return result;
  }

  async getAiExchangeStatus(conversationId: number, clientMessageId: string, workspaceId: number, signal: AbortSignal): Promise<AiConversationExchangeStatus> {
    const query = new URLSearchParams({ clientMessageId });
    const status = await this.get<AiConversationExchangeStatus>(
      this.workspacePath(`ai/conversations/${conversationId}/messages/status?${query}`, workspaceId), signal);
    if (status.state === 'completed') this.validateAiExchange(status.result, conversationId, workspaceId, clientMessageId);
    return status;
  }

  private validateAiExchange(result: AiConversationExchangeResult | null, conversationId: number,
    workspaceId: number, clientMessageId: string): void {
    if (!result || result.conversation?.id !== conversationId || !this.isValidAiSummary(result.conversation, workspaceId)) {
      throw new Error('Kora response belongs to another chat or workspace.');
    }
    if (!this.isValidAiMessage(result.userMessage, conversationId)
      || !this.isValidAiMessage(result.assistantMessage, conversationId)) {
      throw new Error('Kora response has an invalid message or action identity.');
    }
    if (result.userMessage.role !== 'user' || result.assistantMessage.role !== 'assistant'
      || result.userMessage.id === result.assistantMessage.id || result.userMessage.clientMessageId !== clientMessageId) {
      throw new Error('Kora response does not match the saved request.');
    }
  }

  async getSchedulePage(query: AgendaQuery, cursor: string | null, projectionId: string | null, signal: AbortSignal,
    seek: ScheduleOccurrenceSeek = {}): Promise<ScheduleProjectionRead> {
    const anchors = [seek.anchorOccurrenceOrdinal, seek.beforeOccurrenceOrdinal];
    if (anchors.some(ordinal => ordinal !== undefined && (!Number.isSafeInteger(ordinal) || ordinal <= 0))
      || seek.anchorOccurrenceOrdinal !== undefined && seek.beforeOccurrenceOrdinal !== undefined) {
      throw new Error('Choose one valid projection occurrence position.');
    }
    const capabilities = await this.getPagingCapabilities();
    signal.throwIfAborted();
    if (!capabilities?.collections.includes('schedule')) throw new Error('Paged schedule is not available on this server yet.');
    const reversible = seek.requireReverse || anchors.some(ordinal => ordinal !== undefined);
    if (reversible && ['schedule-occurrence-ordinals', 'schedule-occurrence-anchors', 'schedule-occurrence-before-anchors']
      .some(capability => !capabilities.collections.includes(capability))) {
      throw new Error('Reversible schedule paging is unavailable on this server.');
    }
    const parameters = new URLSearchParams(buildAgendaQuery(query, this.workspaceId).replace(/^\?/, ''));
    if (query.timeZoneId) parameters.set('timeZoneId', query.timeZoneId);
    parameters.set('pageSize', '50');
    if (cursor !== null) parameters.set('cursor', cursor);
    if (projectionId !== null) parameters.set('projectionId', projectionId);
    if (seek.anchorOccurrenceOrdinal !== undefined) parameters.set('anchorOccurrenceOrdinal', String(seek.anchorOccurrenceOrdinal));
    if (seek.beforeOccurrenceOrdinal !== undefined) parameters.set('beforeOccurrenceOrdinal', String(seek.beforeOccurrenceOrdinal));
    if (seek.collectionVersion !== undefined) parameters.set('collectionVersion', seek.collectionVersion);
    const response = await this.request(`/api/v1/agenda/schedule?${parameters}`, 'GET', undefined, signal);
    if (response.status === 202) return { kind: 'preparing', operation: await this.read<ScheduleProjectionStatus>(response), retryAfterMs: scheduleRetryAfter(response) };
    const page = await this.read<ScheduleOccurrencePage>(response);
    if (reversible && (!Array.isArray(page.items) || page.items.length > 50
      || !page.collectionVersion || typeof page.collectionVersion !== 'string'
      || !page.projectionId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(page.projectionId)
      || projectionId !== null && page.projectionId !== projectionId
      || new Set(page.items.map(item => item.projectionOrdinal)).size !== page.items.length
      || page.items.some(item => !Number.isSafeInteger(item.projectionOrdinal) || item.projectionOrdinal! <= 0
        || !item.id || typeof item.id !== 'string' || item.projectionOrdinal === seek.beforeOccurrenceOrdinal)
      || (seek.anchorOccurrenceOrdinal !== undefined || seek.beforeOccurrenceOrdinal !== undefined) && !page.isAnchoredWindow
      || cursor === null && seek.anchorOccurrenceOrdinal !== undefined && page.items[0]?.projectionOrdinal !== seek.anchorOccurrenceOrdinal)) {
      throw new Error('The schedule response does not match this projection occurrence window.');
    }
    return { kind: 'page', page: { ...page, items: page.items.map(item => ({ ...item, kind: normalizeScheduleOccurrenceKind(item.kind) })) } };
  }

  async getScheduleProjection(projectionId: string, signal: AbortSignal): Promise<{ operation: ScheduleProjectionStatus; retryAfterMs: number }> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(projectionId)) throw new Error('Invalid schedule preparation identity.');
    const response = await this.request(`/api/v1/agenda/schedule/projections/${projectionId}`, 'GET', undefined, signal);
    return { operation: await this.read<ScheduleProjectionStatus>(response), retryAfterMs: scheduleRetryAfter(response) };
  }

  async getMyPlatePage(query: AgendaQuery, cursor: string | null, signal: AbortSignal,
    seek: { anchorTaskId?: number; beforeTaskId?: number; collectionVersion?: string } = {}): Promise<CollectionPage<AgendaTaskDto>> {
    return this.getAgendaTasksPage('my-plate', query, cursor, signal, { ...seek, requireReverse: true });
  }

  async getAgendaBoardsPage(query: AgendaQuery, cursor: string | null, signal: AbortSignal,
    position?: { anchorBoardId?: number; beforeBoardId?: number; collectionVersion?: string }): Promise<CollectionPage<AgendaBoardSummaryDto>> {
    const capabilities = await this.getPagingCapabilities();
    signal.throwIfAborted();
    if (!capabilities?.collections.includes('agenda-boards')) throw new Error('Paged agenda boards are not available on this server yet.');
    if ((position?.anchorBoardId !== undefined || position?.beforeBoardId !== undefined)
      && !capabilities.collections.includes('agenda-standard-windows')) {
      throw new Error('Reversible agenda board discovery is unavailable.');
    }
    if ([position?.anchorBoardId, position?.beforeBoardId].some(id => id !== undefined && (!Number.isSafeInteger(id) || id <= 0))
      || position?.anchorBoardId !== undefined && position?.beforeBoardId !== undefined) {
      throw new Error('Choose one valid agenda board position.');
    }
    const anchored = position?.anchorBoardId !== undefined || position?.beforeBoardId !== undefined;
    if (anchored && !position?.collectionVersion) throw new Error('A matching agenda board revision is required.');
    const parameters = new URLSearchParams(buildAgendaQuery(query, this.workspaceId).replace(/^\?/, ''));
    parameters.set('pageSize', '50');
    if (cursor) parameters.set('cursor', cursor);
    if (position?.anchorBoardId !== undefined) parameters.set('anchorBoardId', String(position.anchorBoardId));
    if (position?.beforeBoardId !== undefined) parameters.set('beforeBoardId', String(position.beforeBoardId));
    if (anchored) parameters.set('collectionVersion', position!.collectionVersion!);
    return this.get(`/api/v1/agenda/boards?${parameters}`, signal);
  }

  async getMicrosoftTodoStatus(): Promise<MicrosoftTodoStatusDto> {
    return this.get('/api/v1/microsoft-todo/status');
  }

  async disconnectMicrosoftTodo(): Promise<MicrosoftTodoStatusDto> {
    return this.send('/api/v1/microsoft-todo/connection', 'DELETE');
  }

  async startMicrosoftTodoConnect(returnUrl: string): Promise<ProviderAuthorizeUrl> {
    return this.send('/api/v1/microsoft-todo/connect', 'POST', { clientKind: 'web', returnUrl });
  }

  async refreshMicrosoftTodo(): Promise<MicrosoftTodoSnapshotDto> {
    return this.send('/api/v1/microsoft-todo/refresh', 'POST');
  }

  async getMicrosoftTodoLists(): Promise<MicrosoftTodoListDto[]> {
    return this.get('/api/v1/microsoft-todo/lists');
  }

  async getMicrosoftTodoTasks(): Promise<MicrosoftTodoTaskDto[]> {
    return this.get('/api/v1/microsoft-todo/tasks');
  }

  async setMicrosoftTodoCompleted(listId: string, taskId: string, isCompleted: boolean): Promise<MicrosoftTodoTaskDto> {
    return this.send(`/api/v1/microsoft-todo/tasks/${encodeURIComponent(listId)}/${encodeURIComponent(taskId)}/completion`, 'PATCH', { isCompleted });
  }

  async importMicrosoftTodoTask(listId: string, taskId: string, options: MicrosoftTodoAddOptions): Promise<TaskDto> {
    return this.send(`/api/v1/microsoft-todo/tasks/${encodeURIComponent(listId)}/${encodeURIComponent(taskId)}/import`, 'POST', options);
  }

  async importMicrosoftTodoTasks(request: MicrosoftTodoBulkImportRequestDto): Promise<MicrosoftTodoBulkResultDto> {
    return this.send('/api/v1/microsoft-todo/import', 'POST', request);
  }

  async getBillingPlans(): Promise<BillingPlan[]> {
    return this.get('/api/v1/billing/plans');
  }

  async getNotificationPushConfig(): Promise<NotificationPushConfigDto> {
    return this.get('/api/v1/notifications/push/config');
  }

  async getNotificationPushEndpoints(): Promise<NotificationPushEndpointDto[]> {
    return this.get('/api/v1/notifications/push/endpoints');
  }

  async registerNotificationPushEndpoint(request: {
    provider: string;
    deviceType: string;
    deviceId: string;
    token?: string;
    subscriptionJson?: string;
    userAgent?: string;
    metadata?: Record<string, string>;
  }): Promise<NotificationPushEndpointDto> {
    return this.send('/api/v1/notifications/push/endpoints', 'POST', request);
  }

  async unregisterNotificationPushEndpoint(provider: string, deviceId: string): Promise<void> {
    await this.send('/api/v1/notifications/push/endpoints/unregister', 'POST', { provider, deviceId });
  }

  async deleteNotificationPushEndpoint(endpointId: number): Promise<void> {
    await this.send(`/api/v1/notifications/push/endpoints/${endpointId}`, 'DELETE');
  }

  async getNotificationPreferences(): Promise<NotificationPreferencesDto> {
    return this.get('/api/v1/notifications/preferences');
  }

  async updateNotificationPreferences(request: { dueRemindersPushEnabled?: boolean }): Promise<NotificationPreferencesDto> {
    return this.send('/api/v1/notifications/preferences', 'PATCH', request);
  }

  async getActiveAnnouncements(): Promise<AppAnnouncementDto[]> {
    this.ensureCurrentOwner();
    if (!this.announcements || this.announcements.expiresAt < Date.now()) {
      const promise = this.get<AppAnnouncementDto[]>('/api/v1/announcements/active');
      const entry = { promise, expiresAt: Date.now() + 30_000 };
      this.announcements = entry;
      void promise.catch(() => { if (this.announcements === entry) this.announcements = undefined; });
    }
    const result = await this.announcements.promise;
    this.ensureCurrentOwner(); return result;
  }

  async dismissAnnouncement(announcementId: number): Promise<void> {
    await this.send(`/api/v1/announcements/${announcementId}/dismiss`, 'POST');
    this.announcements = undefined;
  }

  async submitFeedback(request: SubmitUserFeedbackRequestDto): Promise<UserFeedbackDto> {
    return this.send('/api/v1/feedback', 'POST', request);
  }

  async getFeedbackConfig(): Promise<FeedbackScreenshotConfigDto> {
    return this.get('/api/v1/feedback/config');
  }

  async createFeedbackSubmission(request: CreateFeedbackSubmissionRequestDto): Promise<FeedbackSubmissionDto> {
    return this.send('/api/v1/feedback/submissions', 'POST', request);
  }

  async completeFeedbackSubmission(feedbackId: number): Promise<UserFeedbackDto> {
    return this.send(`/api/v1/feedback/${feedbackId}/complete`, 'POST');
  }

  async cancelFeedbackSubmission(feedbackId: number): Promise<void> {
    await this.send(`/api/v1/feedback/${feedbackId}/cancel`, 'POST');
  }

  async getBillingStatus(refresh = false): Promise<BillingStatus> {
    return this.get(refresh ? '/api/v1/billing/status?refresh=true' : '/api/v1/billing/status');
  }

  async getBillingEntitlements(refresh = false): Promise<BillingEntitlements> {
    return this.get(refresh ? '/api/v1/billing/entitlements?refresh=true' : '/api/v1/billing/entitlements');
  }

  async getBillingUsageSummary(meterCode = 'ai_credits'): Promise<BillingUsageSummary> {
    return this.get(`/api/v1/billing/usage-summary?meterCode=${encodeURIComponent(meterCode)}`);
  }

  async getBillingOverview(refresh = false): Promise<BillingOverview> {
    const path = refresh ? '/api/v1/billing/overview?refresh=true' : '/api/v1/billing/overview';
    return this.readBilling(path, async () => {
      const response = await this.request(path, 'GET');
      try {
        return await this.read<BillingOverview>(response);
      } catch (error) {
        if (!(error instanceof KanbanApiError) || error.status !== 503 || error.code !== 'billing_access_refresh_required')
          throw error;
        const delay = overviewRetryDelay(response.headers.get('Retry-After'));
        if (delay === undefined) throw error;
        // A purchase can supersede an in-flight overview. Keep the single
        // retry inside the shared read so concurrent callers wait together.
        await new Promise(resolve => setTimeout(resolve, delay));
        const retry = await this.request(path, 'GET', undefined, undefined, () => {
          this.billingReads.ensureReady(path);
          return true;
        });
        return this.read<BillingOverview>(retry);
      }
    });
  }

  async getBillingStorageUsage(): Promise<AttachmentStorageUsage> {
    return this.get('/api/v1/billing/storage-usage');
  }

  async getAiAvailability(): Promise<AiAvailability> {
    try {
      const response = await fetch(`${apiBaseUrl}/api/v1/ai/availability`, {
        credentials: 'omit',
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      });
      return response.ok ? parseAiAvailability(await response.json()) : unavailableAiRegion;
    } catch {
      return unavailableAiRegion;
    }
  }

  async createBillingCheckout(planCode: string, successUrl: string, cancelUrl: string): Promise<BillingCheckoutResponse> {
    return this.send('/api/v1/billing/checkout', 'POST', { cancelUrl, planCode, successUrl });
  }

  async finalizeBillingCheckout(provider: string, providerSessionId: string): Promise<BillingCheckoutFinalizeResponse> {
    return this.billingConfirmation.confirm(provider, providerSessionId,
      () => this.send('/api/v1/billing/checkout/finalize', 'POST', { provider, providerSessionId }));
  }

  async createBillingPortal(returnUrl: string): Promise<BillingPortalResponse> {
    return this.send('/api/v1/billing/portal', 'POST', { returnUrl });
  }

  async syncBillingLifecycle(): Promise<BillingLifecycleSyncResponse> {
    return this.send('/api/v1/billing/lifecycle/sync', 'POST');
  }

  private async get<T>(path: string, signal?: AbortSignal): Promise<T> {
    const load = async () => this.read<T>(await this.request(path, 'GET', undefined, signal));
    if (!path.startsWith('/api/v1/billing/')) return load();
    return this.readBilling(path, load);
  }

  private async readBilling<T>(path: string, load: () => Promise<T>): Promise<T> {
    this.ensureCurrentOwner();
    try {
      const value = await this.billingReads.read(path, load);
      this.ensureCurrentOwner();
      return value;
    }
    catch (error) {
      if (error instanceof BillingReadCooldownError)
        throw new KanbanApiError(error.message, 429, 'billing_rate_limited', undefined, 'unavailable', undefined, undefined, error.retryAfterMs);
      throw error;
    }
  }

  private async send<T>(path: string, method: string, body?: unknown, signal?: AbortSignal, admission?: () => boolean): Promise<T> {
    const response = await this.request(path, method, body, signal, admission);
    return this.read<T>(response);
  }

  private async headers(path: string, method: string): Promise<Record<string, string>> {
    try {
      return await this.authProvider.getHeaders(method);
    } catch (exception) {
      if (exception instanceof KanbanApiAuthError && import.meta.env.DEV) {
        console.info(`Kanban API request blocked before fetch: ${path.split('?')[0]}`, { code: exception.code });
      }

      throw exception;
    }
  }

  private async request(path: string, method: string, body?: unknown, signal?: AbortSignal, admission?: () => boolean): Promise<Response> {
    const execute = async () => {
      this.ensureCurrentOwner();
      signal?.throwIfAborted();
      if (admission && !admission()) throw new DOMException('Tag editor changed', 'AbortError');
      this.ensureReadCooldownElapsed(path, method);
      const headers = await this.headers(path, method);
      signal?.throwIfAborted();
      this.ensureCurrentOwner();
      if (admission && !admission()) throw new DOMException('Tag editor changed', 'AbortError');
      this.ensureReadCooldownElapsed(path, method);
      const admittedAt = this.tagDisplaySnapshots.capture();
      const response = await fetch(`${apiBaseUrl}${path}`, {
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: 'include',
        headers: {
          ...headers,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        method,
        signal,
      });
      this.tagDisplayResponses.set(response, admittedAt);
      return response;
    };

    let response = await execute();
    this.ensureCurrentOwner();
    const uncertainMutation = isUnsafeMethod(method) && (path.startsWith('/api/v1/billing/') || path.startsWith('/api/v1/account/deletion'));
    if (!uncertainMutation && this.authProvider.recover && await this.authProvider.recover(response.clone())) {
      response = await execute();
    }
    this.ensureCurrentOwner();
    if (path.startsWith('/api/v1/billing/') && response.status === 429)
      await this.billingReads.throttle(path, parseRetryAfter(response.headers.get('Retry-After')));
    else if (this.isCollectionRead(path, method) && response.status === 429)
      this.readRetryAt = Math.max(this.readRetryAt, Date.now() + parseReadRetryAfter(response.headers.get('Retry-After')));
    return response;
  }

  private ensureReadCooldownElapsed(path: string, method: string): void {
    const delay = this.readRetryAt - Date.now();
    if (this.isCollectionRead(path, method) && !path.startsWith('/api/v1/billing/') && delay > 0)
      throw new KanbanApiError(`Too many requests. Try again in ${Math.ceil(delay / 1000)} seconds.`, 429,
        'read_rate_limited', undefined, undefined, undefined, undefined, delay);
  }

  private isCollectionRead(path: string, method: string): boolean {
    return method === 'GET' || (method === 'POST' && /^\/api\/v1\/workspaces\/\d+\/tags\/selection$/.test(path));
  }

  private workspacePath(resource: string, workspaceIdOverride?: number): string {
    const targetWorkspaceId = workspaceIdOverride || this.workspaceId;
    return targetWorkspaceId ? `/api/v1/workspaces/${targetWorkspaceId}/${resource}` : `/api/v1/${resource}`;
  }

  private async read<T>(response: Response): Promise<T> {
    this.ensureCurrentOwner();
    if (!response.ok) {
      const detail = await response.text();
      this.ensureCurrentOwner();
      const parsed = readErrorDetail(detail);
      if (parsed.code === 'account_deletion_in_progress' && this.recoveryAccountKey) {
        window.dispatchEvent(new CustomEvent('kanban:account-deletion-pending', { detail: this.recoveryAccountKey }));
      }
      throw new KanbanApiError(
        parsed.message || `${response.status} ${response.statusText}`,
        response.status,
        parsed.code,
        parsed.feature,
        parsed.billingState,
        parsed.provider,
        parsed.managementMode,
        response.status === 429 ? response.url.includes('/api/v1/billing/')
          ? parseRetryAfter(response.headers.get('Retry-After')) : parseReadRetryAfter(response.headers.get('Retry-After'))
          : response.status === 503 && parsed.code === 'paging_catalog_preparing'
            ? parseReadRetryAfter(response.headers.get('Retry-After')) : undefined,
      );
    }

    if (response.status === 204) {
      return undefined as T;
    }

    const value = await response.json() as T;
    this.ensureCurrentOwner();
    const hydrated = hydrateTagDisplay(value);
    this.tagDisplaySnapshots.remember(hydrated, this.tagDisplayResponses.get(response) ?? 0);
    return hydrated;
  }

  private ensureCurrentOwner(): void {
    if (!this.isCurrentOwner()) throw new DOMException('Account changed', 'AbortError');
  }
}

async function readAuthResponse(response: Response): Promise<KanbanAuthSession> {
  if (!response.ok) {
    const detail = await response.text();
    const parsed = readErrorDetail(detail);
    throw new KanbanApiError(parsed.message || `${response.status} ${response.statusText}`, response.status, parsed.code);
  }

  return response.json() as Promise<KanbanAuthSession>;
}

async function readBrowserAuthResponse(response: Response): Promise<BrowserAuthSession> {
  if (!response.ok) {
    const detail = await response.text();
    const parsed = readErrorDetail(detail);
    throw new KanbanApiError(parsed.message || `${response.status} ${response.statusText}`, response.status, parsed.code);
  }
  return response.json() as Promise<BrowserAuthSession>;
}

async function readJsonResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const detail = await response.text();
    const parsed = readErrorDetail(detail);
    throw new KanbanApiError(parsed.message || `${response.status} ${response.statusText}`, response.status, parsed.code);
  }
  return response.json() as Promise<T>;
}

export function isUnsafeMethod(method: string): boolean {
  return !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
}

function browserDeviceName() {
  return navigator.userAgent ? `Browser (${navigator.userAgent.slice(0, 80)})` : 'Browser';
}

export class KanbanApiError extends Error {
  readonly retryAfterMs?: number;
  readonly billingState?: string;

  readonly code?: string;

  readonly feature?: string;

  readonly managementMode?: string;

  readonly provider?: string;

  readonly status: number;

  constructor(
    message: string,
    status: number,
    code?: string,
    feature?: string,
    billingState?: string,
    provider?: string,
    managementMode?: string,
    retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'KanbanApiError';
    this.retryAfterMs = retryAfterMs;
    this.billingState = billingState;
    this.code = code;
    this.feature = feature;
    this.provider = provider;
    this.managementMode = managementMode;
    this.status = status;
  }
}

export class KanbanApiAuthError extends Error {
  readonly code: string;

  readonly requiresInteraction: boolean;

  constructor(message: string, code: string, requiresInteraction = true) {
    super(message);
    this.name = 'KanbanApiAuthError';
    this.code = code;
    this.requiresInteraction = requiresInteraction;
  }

  static fromMsal(exception: unknown): KanbanApiAuthError {
    const code = readMsalCode(exception);
    const message = readMsalMessage(exception);
    const isTimedOut = code === 'timed_out' || message.toLowerCase().includes('timed_out');
    const needsInteraction =
      isTimedOut ||
      code.includes('interaction_required') ||
      code.includes('login_required') ||
      code.includes('consent_required') ||
      code.includes('account_selection_required') ||
      code.includes('no_account');

    if (isTimedOut) {
      return new KanbanApiAuthError(
        'Microsoft sign-in timed out before Kanban could be contacted. Sign in again, then refresh access.',
        'timed_out',
        true,
      );
    }

    if (needsInteraction) {
      return new KanbanApiAuthError('Sign in again to refresh your Microsoft session.', code || 'interaction_required', true);
    }

    return new KanbanApiAuthError(
      'Microsoft sign-in was unavailable before Kanban could be contacted. Sign in again, then refresh access.',
      code || 'auth_unavailable',
      true,
    );
  }
}

function readMsalCode(exception: unknown) {
  if (exception && typeof exception === 'object' && 'errorCode' in exception && typeof exception.errorCode === 'string') {
    return exception.errorCode;
  }

  if (exception && typeof exception === 'object' && 'code' in exception && typeof exception.code === 'string') {
    return exception.code;
  }

  return '';
}

function readMsalMessage(exception: unknown) {
  return exception instanceof Error ? exception.message : String(exception ?? '');
}

function readErrorDetail(detail: string) {
  if (!detail) {
    return { message: '' };
  }

  try {
    const parsed = JSON.parse(detail) as {
      billingState?: string;
      code?: string;
      error?: string;
      detail?: string;
      errors?: Record<string, string[]>;
      feature?: string;
      managementMode?: string;
      message?: string;
      provider?: string;
      title?: string;
    };
    const validationError = parsed.errors
      ? Object.values(parsed.errors).flat().find((message) => message?.trim())
      : '';
    const safeDomainMessage = (() => {
      switch (parsed.code) {
        case 'environment_access_denied':
          return 'This environment is restricted to approved testers.';
        case 'test_purchase_not_authorized':
          return 'This test purchase is not enabled for this review account. Use the supplied review account or contact support.';
        case 'last_identity':
          return 'Link another sign-in method before removing this one.';
        case 'identity_reauthentication_required':
          return 'Verify with another linked sign-in method before removing this one.';
        case 'identity_reauthentication_expired':
          return 'Identity verification expired. Verify again before removing this sign-in method.';
        case 'identity_reauthentication_wrong_identity':
          return 'Use a different linked sign-in method to verify this removal.';
        case 'identity_reauthentication_invalid':
        case 'identity_unlink_conflict':
          return 'Identity verification could not be accepted. Refresh the account and try again.';
        default:
          return undefined;
      }
    })();
    return {
      billingState: parsed.billingState,
      code: parsed.code,
      feature: parsed.feature,
      managementMode: parsed.managementMode,
      message: safeDomainMessage || parsed.message || parsed.detail || validationError || parsed.error || parsed.title || 'The request could not be completed.',
      provider: parsed.provider,
    };
  } catch {
    return { message: detail };
  }
}

function buildQuery(values: Record<string, boolean | number | string | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === '' || (typeof value === 'string' && !value.trim())) {
      continue;
    }

    params.set(key, String(value));
  }

  const query = params.toString();
  return query ? `?${query}` : '';
}

function buildAgendaQuery(query: AgendaQuery, currentWorkspaceId?: number) {
  return buildQuery({
    boardId: query.boardId,
    columnName: query.columnName,
    date: query.date,
    displayMode: query.displayMode,
    excludeCompleted: query.excludeCompleted,
    from: query.from,
    includeArchived: query.includeArchived,
    priority: query.priority,
    query: query.query,
    scope: query.scope,
    tag: query.tag,
    to: query.to,
    workspaceId: query.workspaceId ?? (query.scope === 'current' ? currentWorkspaceId : undefined),
  });
}

function scheduleRetryAfter(response: Response): number {
  const raw = response.headers.get('Retry-After');
  const milliseconds = raw && /^\d+$/.test(raw) ? Number(raw) * 1000 : raw ? Date.parse(raw) - Date.now() : 2000;
  return Number.isFinite(milliseconds) ? Math.max(2000, milliseconds) : 2000;
}

function overviewRetryDelay(header: string | null): number | undefined {
  if (header === null) return 1000;
  let delay: number;
  if (/^\d+$/.test(header)) {
    delay = Number(header) * 1000;
  } else {
    const deadline = Date.parse(header);
    // Date.parse also accepts malformed values such as "-1" as calendar dates.
    if (!Number.isFinite(deadline) || new Date(deadline).toUTCString() !== header) return;
    delay = deadline - Date.now();
  }
  if (delay > 5000) return;
  return Math.max(1000, delay);
}

function parseReadRetryAfter(value: string | null): number {
  const delay = value && /^\d+$/.test(value) ? Number(value) * 1000 : value ? Date.parse(value) - Date.now() : Number.NaN;
  return Number.isFinite(delay) ? Math.min(8_640_000_000_000_000 - Date.now(), Math.max(1000, delay)) : 60_000;
}

function calendarParameters(query: CalendarDaysQuery): URLSearchParams {
  const parameters = new URLSearchParams({ scope: query.scope, fromDate: query.fromDate, toDate: query.toDate, timeZoneId: query.timeZoneId });
  if (query.scope === 'current') parameters.set('workspaceId', String(query.workspaceId));
  if (query.collectionVersion) parameters.set('collectionVersion', query.collectionVersion);
  if (query.anchorTaskId !== undefined) parameters.set('anchorTaskId', String(query.anchorTaskId));
  if (query.beforeTaskId !== undefined) parameters.set('beforeTaskId', String(query.beforeTaskId));
  if (query.sort) parameters.set('sort', query.sort);
  return parameters;
}

function normalizeScheduleOccurrenceKind(kind: unknown): ScheduleOccurrenceKind {
  if (kind === 'Due' || kind === 0) {
    return 'Due';
  }

  if (kind === 'Start' || kind === 1) {
    return 'Start';
  }

  if (kind === 'WorkBlock' || kind === 2) {
    return 'WorkBlock';
  }

  return 'Due';
}
