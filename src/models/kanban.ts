export type Priority = 'None' | 'Low' | 'Medium' | 'High' | 'Critical';

export interface WorkspaceDto {
  id: number;
  name: string;
  description?: string;
  slug: string;
  role: string;
  createdAt: string;
  archivedAt?: string;
  boardCount?: number;
  listCount?: number;
}

export interface UpdateWorkspaceRequestDto {
  name: string;
  description?: string;
}

export interface WorkspaceDeletionImpactDto {
  workspaceId: number;
  memberCount: number;
  boardCount: number;
  taskCount: number;
  listCount: number;
  listItemCount: number;
  attachmentCount: number;
  attachmentBytes: number;
  aiConversationCount: number;
  reminderCount: number;
}

export interface WorkspaceExportJobDto {
  id: string;
  workspaceId?: number | null;
  status: 'queued' | 'processing' | 'completed' | 'failed' | 'canceled' | 'expired';
  sizeBytes: number;
  errorCode?: string | null;
  errorMessage?: string | null;
  createdAt: string;
  completedAt?: string | null;
  expiresAt?: string | null;
}

export interface WorkspaceExportDownloadLinkDto {
  url: string;
  fileName: string;
  expiresAt: string;
}

export interface NotificationPushConfigDto {
  webPushEnabled: boolean;
  webPushReady: boolean;
  webPushPublicKey: string;
  serviceWorkerPath: string;
  apnsEnabled: boolean;
}

export interface NotificationPushEndpointDto {
  id: number;
  provider: string;
  deviceType: string;
  deviceId: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  lastDeliveryAt?: string | null;
  lastFailureAt?: string | null;
}

export interface NotificationPreferencesDto {
  dueRemindersPushEnabled: boolean;
  updatedAt: string;
}

export interface BoardDto {
  id: number;
  workspaceId?: number;
  name: string;
  notes?: string;
  description?: string;
  archivedAt?: string;
}

export interface ColumnDto {
  id: number;
  boardId: number;
  columnName: string;
  position: number;
  maxTaskLimit: number;
  width?: number;
  colorHex?: string;
  isArchive?: boolean;
  isCompleted: boolean;
  isFuture?: boolean;
}

export interface TaskDto {
  tagDisplay?: import('./tagDisplay').TagDisplayDto[] | null;
  id: number;
  updatedAt?: string | null;
  boardId: number;
  title: string;
  description?: string;
  category: string;
  positionKey: number;
  priority?: string;
  colorKey?: string;
  tags?: string;
  dueAt?: string;
  startAt?: string;
  endAt?: string;
  finishedAt?: string;
  reminderTime?: string;
  reminderOffsetMinutes?: number;
  recurrenceKind?: string;
  recurrenceInterval?: number;
  isArchived?: boolean;
  archivedAt?: string | null;
  steps?: TaskStepDto[];
  activityEntries?: TaskActivityEntryDto[];
}

export type AgendaScope = 'current' | 'all';

/** Complete editable task scalars; children are read through their own contracts. */
export type TaskMetadataDto = Omit<TaskDto, 'steps' | 'activityEntries'>;

export interface AgendaQuery {
  scope: AgendaScope;
  timeZoneId?: string;
  workspaceId?: number;
  boardId?: number;
  date?: string;
  from?: string;
  to?: string;
  query?: string;
  priority?: string;
  columnName?: string;
  tag?: string;
  displayMode?: ScheduleDisplayMode;
  includeArchived?: boolean;
  excludeCompleted?: boolean;
}

export interface AgendaTaskDto extends TaskDto {
  checklistCount?: number;
  completedChecklistCount?: number;
  workspaceId: number;
  workspaceName: string;
  boardName: string;
  columnName: string;
}

export interface TaskStepDto {
  id: number;
  taskId: number;
  title: string;
  isComplete: boolean;
  position: number;
  completedAt?: string;
}

export interface TaskActivityEntryDto {
  id: number;
  taskId: number;
  authorUserProfileId?: number;
  authorDisplayName: string;
  body: string;
  createdAt: string;
  updatedAt?: string;
  deletedAt?: string;
}

export interface TaskAttachmentDto {
  id: number;
  workspaceId: number;
  taskId: number;
  uploadedByUserProfileId?: number;
  fileName: string;
  originalFileName: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  storageProvider: string;
  blobContainer?: string;
  blobName?: string;
  storagePath?: string;
  uploadStatus: string;
  clientUploadId?: string;
  uploadExpiresAt?: string;
  completedAt?: string;
  storageETag?: string;
  uploadFailureReasonCode?: string;
  createdAt: string;
  deletedAt?: string;
}

export interface CreateAttachmentUploadRequestDto {
  fileName: string;
  contentType: string;
  sizeBytes: number;
  sha256?: string;
  clientUploadId?: string;
}

export interface AttachmentUploadSessionDto {
  attachment: TaskAttachmentDto;
  uploadUrl: string;
  expiresAt: string;
  requiredHeaders: Record<string, string>;
  transferMode: 'single' | 'block';
  singleUploadThresholdBytes: number;
  blockSizeBytes: number;
  blockUploadConcurrency: number;
  maxFileSizeBytes: number;
}

export interface CompleteAttachmentUploadRequestDto {
  sha256?: string;
  eTag?: string;
  sizeBytes?: number;
}

export interface AttachmentDownloadLinkDto {
  downloadUrl: string;
  expiresAt: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
}

export interface TaskTagDto {
  id: number;
  workspaceId?: number;
  name: string;
  normalizedName?: string;
  colorHex: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface TaskListDto {
  id: number;
  workspaceId?: number;
  name: string;
  notes?: string;
  colorHex: string;
  iconKey: string;
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
  archivedAt?: string;
  items?: TaskListItemDto[];
}

export interface TaskListItemDto {
  tagDisplay?: import('./tagDisplay').TagDisplayDto[] | null;
  id: number;
  listId: number;
  title: string;
  notes?: string;
  tags?: string;
  isCompleted: boolean;
  sortOrder: number;
  dueAt?: string;
  completedAt?: string;
  createdAt?: string;
  updatedAt?: string;
  archivedAt?: string;
  recurrenceKind: string;
  recurrenceInterval: number;
  recurrenceSourceItemId?: number;
}

export interface AgendaListItemDto extends TaskListItemDto {
  workspaceId: number;
  workspaceName: string;
  listName: string;
  list?: TaskListDto;
}

export interface TodayAgendaDto {
  dueToday: AgendaTaskDto[];
  overdue: AgendaTaskDto[];
  upcoming: AgendaTaskDto[];
  highPriority: AgendaTaskDto[];
  listItemsDueToday: AgendaListItemDto[];
}

export interface CalendarAgendaDto {
  tasks: AgendaTaskDto[];
}

export type ScheduleDisplayMode = 'DueTasks' | 'Starts' | 'WorkBlocks' | 'All';
export type ScheduleViewMode = 'Day' | 'Week' | 'WorkWeek' | 'Month';
export type ScheduleOccurrenceKind = 'Due' | 'Start' | 'WorkBlock';

export interface ScheduleAgendaDto {
  from: string;
  to: string;
  occurrences: ScheduleOccurrenceDto[];
}

export interface ScheduleOccurrenceDto {
  id: string;
  projectionOrdinal?: number;
  sourceType: string;
  tagDisplay?: import('./tagDisplay').TagDisplayDto[] | null;
  taskId: number;
  boardId: number;
  workspaceId: number;
  title: string;
  descriptionPreview: string;
  workspaceName: string;
  boardName: string;
  columnName: string;
  tags: string;
  priority: Priority;
  colorKey: string;
  kind: ScheduleOccurrenceKind;
  startsAt: string;
  endsAt: string;
  taskStartAt?: string | null;
  taskDueAt?: string | null;
  taskEndAt?: string | null;
  isAllDay: boolean;
  isCompleted: boolean;
  isArchived: boolean;
  isOverdue: boolean;
  isRecurring: boolean;
  recurrenceKind: string;
  recurrenceInterval: number;
  sourceTaskId?: number;
}

export interface MyPlateAgendaDto {
  tasks: AgendaTaskDto[];
  boards: BoardDto[];
}

export interface TaskListItemSearchOptions {
  query?: string;
  includeCompleted?: boolean;
  includeArchived?: boolean;
  from?: string;
  to?: string;
}

export interface KanbanCard extends TaskDto {
  status: string;
  summary: string;
}

export interface TaskSearchOptions {
  query?: string;
  boardId?: number;
  column?: string;
  priority?: string;
  includeArchived?: boolean;
  from?: string;
  to?: string;
}

export interface MoveTaskRequestDto {
  category: string;
  effectiveColumnId?: number;
  collectionVersion?: string;
  beforeTaskId?: number | null;
  afterTaskId?: number | null;
  clientMoveId?: string;
}

export interface TaskOrderDto {
  id: number;
  category: string;
  positionKey: number;
}

export interface MoveTaskResultDto {
  task: TaskDto;
  affectedTasks: TaskOrderDto[];
  clientMoveId?: string;
  requiresColumnRefresh?: boolean;
}

export interface MicrosoftTodoListDto {
  id?: number;
  accountName?: string;
  externalListId: string;
  displayName: string;
  lastRefreshedAt?: string;
}

export interface MicrosoftTodoTaskDto {
  id?: number;
  accountName?: string;
  externalListId: string;
  externalListName: string;
  externalTaskId: string;
  eTag?: string;
  title: string;
  body?: string;
  importance: string;
  status: string;
  categories?: string;
  createdAt?: string;
  lastModifiedAt?: string;
  startAt?: string;
  dueAt?: string;
  reminderAt?: string;
  isReminderOn: boolean;
  checklistCount: number;
  completedChecklistCount: number;
  lastRefreshedAt?: string;
}

export interface MicrosoftTodoSyncSummaryDto {
  accountName: string;
  lastRefreshAt?: string;
  cachedTaskCount: number;
}

export interface MicrosoftTodoSnapshotDto {
  accountName: string;
  lists: MicrosoftTodoListDto[];
  tasks: MicrosoftTodoTaskDto[];
  summary: MicrosoftTodoSyncSummaryDto;
}

export interface MicrosoftTodoStatusDto {
  canDisconnect?: boolean;
  isAvailable: boolean;
  requiresMicrosoftSignIn: boolean;
  isConnected: boolean;
  accountName: string;
  message: string;
  code?: string;
  connectedAt?: string;
  lastRefreshAt?: string;
}

export interface MicrosoftTodoAddOptions {
  workspaceId: number;
  boardId: number;
  columnName: string;
  priority: string;
  mapImportantToHigh: boolean;
  preserveDates: boolean;
}

export interface MicrosoftTodoTaskReferenceDto {
  listId: string;
  taskId: string;
}

export interface MicrosoftTodoBulkImportRequestDto {
  tasks: MicrosoftTodoTaskReferenceDto[];
  options: MicrosoftTodoAddOptions;
}

export interface MicrosoftTodoBulkResultDto {
  succeeded: number;
  failed: number;
  messages: string[];
}

export interface AiChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface AiPendingAction {
  name: string;
  description?: string;
  arguments?: Record<string, unknown>;
}

export interface AiToolResult {
  name: string;
  success: boolean;
  content: string;
  data?: unknown;
}

export interface AiChatResponse {
  assistantMessage: string;
  pendingActions?: AiPendingAction[];
  toolResults?: AiToolResult[];
  usage?: AiUsageMetadata | null;
}

export interface AiUsageMetadata {
  inputTokens?: number | null;
  outputTokens?: number | null;
  totalTokens?: number | null;
  model?: string | null;
}

export interface AiConversationSummaryDto {
  id: number;
  workspaceId: number;
  userProfileId?: number | null;
  title: string;
  boardId?: number | null;
  createdAt: string;
  updatedAt: string;
  lastMessageAt: string;
}

export interface AiConversationDetailDto extends AiConversationSummaryDto {
  messages: AiConversationMessageDto[];
}

export interface AiConversationMessageDto {
  id: number;
  conversationId: number;
  role: AiChatMessage['role'] | string;
  content: string;
  createdAt: string;
  provider?: string | null;
  model?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  totalTokens?: number | null;
  estimatedCredits?: number | null;
  chargedCredits?: number | null;
  billingReservationId?: string | null;
  billingUsageEventId?: string | null;
  clientMessageId?: string | null;
  actions: AiConversationActionDto[];
}

export interface AiConversationActionDto {
  id: number;
  conversationMessageId: number;
  name: string;
  description?: string | null;
  arguments: Record<string, unknown>;
  status: string;
  resultContent?: string | null;
  success?: boolean | null;
  isAutoApplied: boolean;
  createdAt: string;
  appliedAt?: string | null;
}

export interface CreateAiConversationRequestDto {
  boardId?: number | null;
  title?: string | null;
}

export interface AiConversationContextMessageDto {
  role: AiChatMessage['role'] | string;
  content: string;
}

export interface SendAiConversationMessageRequestDto {
  content: string;
  clientMessageId: string;
  boardId?: number | null;
  contextMessages: AiConversationContextMessageDto[];
}

export interface SendAiConversationMessageResponseDto {
  conversation: AiConversationDetailDto;
  userMessage: AiConversationMessageDto;
  assistantMessage: AiConversationMessageDto;
}

export interface AiConversationExchangeResult {
  conversation: AiConversationSummaryDto;
  userMessage: AiConversationMessageDto;
  assistantMessage: AiConversationMessageDto;
}

export interface AiConversationExchangeStatus {
  state: string;
  failureCode: string;
  retryAfterSeconds: number | null;
  result: AiConversationExchangeResult | null;
}

export interface AiConversationActionResultDto {
  name: string;
  success: boolean;
  content: string;
}

export interface ExecuteAiConversationActionResponseDto {
  action: AiConversationActionDto;
  result: AiConversationActionResultDto;
}

export interface BillingPlan {
  planCode: string;
  displayName: string;
  description?: string;
  billingInterval: string;
  currency?: string;
  unitAmount?: number;
  checkoutAvailable?: boolean;
  checkoutUnavailableReason?: string | null;
  features?: Record<string, unknown>;
  entitlements?: Record<string, unknown>;
}

export interface BillingStatus {
  productCode: string;
  accountId: string;
  planCode?: string;
  subscriptionStatus: string;
  currentPeriodEnd?: string;
  cancelAtPeriodEnd: boolean;
  provider?: string;
  accessSource?: 'free' | 'provider_subscription' | 'complimentary' | string;
  accessGrantType?: 'store_review' | 'support' | 'promotion' | 'employee' | string | null;
  accessExpiresAt?: string | null;
  managementMode?: 'app_store' | 'checkout' | 'complimentary' | 'disabled' | 'play_store' | 'portal' | string;
  managementMessage?: string;
}

export interface BillingEntitlements {
  productCode: string;
  accountId: string;
  planCode?: string;
  subscriptionStatus: string;
  features: Record<string, unknown>;
}

export interface BillingCheckoutResponse {
  checkoutUrl: string;
}

export interface BillingCheckoutFinalizeResponse {
  provider: string;
  providerSessionId: string;
  status: string;
  checkoutMode?: string | null;
  fulfilled: boolean;
  purchaseId?: number;
  subscriptionId?: string;
  message?: string;
  creditGrant?: BillingCreditGrantSummary | null;
}

export interface BillingCreditGrantSummary {
  id: number;
  productCode: string;
  planCode: string;
  meterCode: string;
  grantType: string;
  creditsGranted: number;
  creditsRemaining: number;
  sourceProvider?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  createdAt?: string | null;
}

export interface BillingPortalResponse {
  portalUrl?: string | null;
  provider?: string;
  managementMode?: 'app_store' | 'checkout' | 'disabled' | 'play_store' | 'portal' | string;
  message?: string;
}

export interface BillingLifecycleSyncResponse {
  status: BillingStatus;
}

export interface BillingUsageSummary {
  productCode: string;
  accountId: string;
  meterCode: string;
  periodStart?: string | null;
  periodEnd?: string | null;
  granted: number;
  used: number;
  reserved: number;
  remaining: number;
  breakdown?: BillingUsageGrantBreakdown | null;
}

export interface BillingOverview {
  billingEnabled?: boolean;
  plans: BillingPlan[];
  status: BillingStatus;
  entitlements: BillingEntitlements;
  usageSummary?: BillingUsageSummary | null;
  storageUsage?: AttachmentStorageUsage | null;
  aiCredits?: BillingAiCredits | null;
}

export interface AttachmentStorageUsage {
  usedBytes: number;
  reservedBytes: number;
  limitBytes: number;
  availableBytes: number;
  attachmentsEnabled: boolean;
  percentUsed: number;
}

export interface BillingAiCredits {
  aiEnabled: boolean;
  monthlyIncludedAmount: number;
  monthlyIncludedRemaining: number;
  currentPeriodIncludedGranted?: number;
  rolledOverIncludedRemaining?: number;
  totalIncludedRemaining?: number;
  nextIncludedGrantAt?: string | null;
  rolloverEnabled?: boolean;
  purchasedRemaining: number;
  bonusRemaining: number;
  otherRemaining: number;
  used: number;
  reserved: number;
  totalRemaining: number;
  refreshesAt?: string | null;
}

export interface BillingUsageGrantBucket {
  originalAmount: number;
  remainingAmount: number;
  grantCount: number;
}

export interface BillingUsageGrantBreakdown {
  monthlyIncluded: BillingUsageGrantBucket;
  currentPeriodIncluded?: BillingUsageGrantBucket;
  rolledOverIncluded?: BillingUsageGrantBucket;
  purchasedTopUp: BillingUsageGrantBucket;
  promo: BillingUsageGrantBucket;
  adminGrant: BillingUsageGrantBucket;
  other: BillingUsageGrantBucket;
  totalActive: BillingUsageGrantBucket;
}

export interface BillingUsageQuoteResponse {
  productCode: string;
  accountId: string;
  meterCode: string;
  featureKey: string;
  estimatedQuantity: number;
  availableQuantity: number;
  allowed: boolean;
  insufficientQuantity: number;
  breakdown?: BillingUsageQuoteBreakdown | null;
}

export interface BillingUsageQuoteBreakdown {
  baseCredits: number;
  freshInputTokens: number;
  cachedInputTokens: number;
  estimatedOutputTokens: number;
  cachedInputWeight: number;
  outputTokenWeight: number;
  weightedTokens: number;
  weightedTokenUnit: number;
  variableCredits: number;
}

export interface AppAnnouncementDto {
  id: number;
  title: string;
  body: string;
  severity: 'info' | 'warning' | 'critical' | string;
  placement: 'banner' | string;
  audience: 'all' | 'free' | 'personal' | string;
  startsAt: string;
  endsAt?: string | null;
  dismissible: boolean;
  actionText?: string | null;
  actionUrl?: string | null;
  createdAt: string;
  updatedAt?: string | null;
}

export interface SubmitUserFeedbackRequestDto {
  category: string;
  message: string;
  canContact: boolean;
  workspaceId?: number | null;
  clientKind?: string | null;
  appVersion?: string | null;
  pageOrView?: string | null;
  osOrBrowser?: string | null;
}

export interface FeedbackScreenshotConfigDto {
  enabled: boolean;
  available: boolean;
  maxImages: number;
  maxImageSizeBytes: number;
  maxTotalSizeBytes: number;
  acceptedContentTypes: string[];
}

export interface FeedbackScreenshotDescriptorDto {
  clientAttachmentId: string;
  displayOrder: number;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
}

export interface CreateFeedbackSubmissionRequestDto extends SubmitUserFeedbackRequestDto {
  clientSubmissionId: string;
  screenshots: FeedbackScreenshotDescriptorDto[];
}

export interface FeedbackScreenshotUploadSessionDto {
  attachmentId: number;
  clientAttachmentId: string;
  displayOrder: number;
  fileName: string;
  uploadUrl: string;
  expiresAt: string;
  requiredHeaders: Record<string, string>;
}

export interface FeedbackSubmissionDto {
  feedbackId: number;
  clientSubmissionId: string;
  submissionState: string;
  uploads: FeedbackScreenshotUploadSessionDto[];
}

export interface UserFeedbackAttachmentDto {
  id: number;
  clientAttachmentId: string;
  displayOrder: number;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  width: number;
  height: number;
  uploadState: string;
  retentionExpiresAt: string;
  expiredAt?: string | null;
}

export interface UserFeedbackDto {
  id: number;
  userProfileId: number;
  workspaceId?: number | null;
  category: string;
  message: string;
  canContact: boolean;
  contactEmail: string;
  displayName: string;
  clientKind: string;
  appVersion: string;
  pageOrView: string;
  osOrBrowser: string;
  planCode: string;
  status: string;
  submissionState: string;
  metadataJson: string;
  attachments: UserFeedbackAttachmentDto[];
  createdAt: string;
  updatedAt: string;
}
