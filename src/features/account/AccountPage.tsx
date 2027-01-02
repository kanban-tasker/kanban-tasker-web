import { canUseProvider, env, independent } from '../../config/env';
import { useAiAvailability } from '../assistant/useAiAvailability';
import { aiRegionMessage } from '../../models/aiAvailability';
import { AgendaDisplaySelect } from '../agenda/AgendaDisplaySelect';
import { DescriptionPreviewSettings } from '../shared/DescriptionPreviewSettings';
import { checkoutFulfillmentConfirmed } from '../billing/BillingCheckoutConfirmation';
import { AccountSectionNavigation } from './AccountSectionNavigation';
import { ConnectedAppsSection } from './ConnectedAppsSection';
import { AccountImportSection } from './AccountImportSection';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Apple, Bell, CalendarDays, Check, ChevronDown, CreditCard, ExternalLink, LayoutGrid, Link2, LogOut, Megaphone, Minus, Trash2, TriangleAlert, Unlink, UserRound } from 'lucide-react';
import { Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, FormControlLabel, Link, Paper, Radio, RadioGroup, Snackbar, Stack, Switch, TextField, Tooltip, Typography } from '@mui/material';
import { KanbanApi, KanbanApiAuthError, KanbanApiError } from '../../services/kanbanApi';
import type { AccountDeletionSummary, GoogleChallenge, IdentityLinkResponse, KanbanAuthUser } from '../../services/kanbanApi';
import type { AttachmentStorageUsage, BillingAiCredits, BillingEntitlements, BillingPlan, BillingStatus, BillingUsageSummary, NotificationPreferencesDto, NotificationPushConfigDto, NotificationPushEndpointDto } from '../../models/kanban';
import { eligibleServerSubscriptions, isServerCreditPack, mayStartServerSubscription, serverTiers } from '../billing/independentCatalog';
import { freeCloudPlanBenefits } from './freeCloudPlanBenefits';
import {
  buildCheckoutReturnUrls,
  billingCatalogIncompleteMessage,
  creditAmount,
  hasWorkspaceAccess,
  isUnmeteredServer,
  isSubscriptionPlan,
  planAttachmentStorageBytes,
  sortedCreditTopUpPlans,
} from '../billing/billingUi';
import {
  accountCheckoutPending,
  clearPendingStripeCheckout,
  hasHandledStripeCheckoutSession,
  markStripeCheckoutSessionHandled,
  readPendingStripeCheckout,
} from '../billing/billingCheckoutReturn';
import type { BillingSnapshot } from '../billing/billingUi';
import { getBrowserPushDeviceId, getBrowserPushState, refreshBrowserPushServiceWorker, registerBrowserPush, unregisterBrowserPush } from '../../utils/browserPush';
import { SendFeedbackDialog } from './SendFeedbackDialog';
import './accountPage.css';
import { GoogleIdentityButton, GoogleMark } from '../auth/GoogleIdentityButton';
import { googleIdentityErrorMessage } from '../auth/googleIdentityErrors';

const STRIPE_CHECKOUT_CONFIRMING_MESSAGE = 'Confirming your Stripe checkout...';
const CREDIT_CHECKOUT_BASELINE_KEY = 'kanban.creditCheckoutBaseline';
const GOOGLE_PLAY_SUBSCRIPTIONS_URL = 'https://play.google.com/store/account/subscriptions';

const oidcOnly = env.AUTH_MODE === 'oidc';
const checkoutUnavailable = independent ? 'Checkout is not configured on this server.' : 'Personal checkout is not configured yet.';
const creditUpgrade = independent ? 'Your current plan does not include additional credits.' : 'Upgrade to Personal before buying additional AI credits.';

export function AccountPage({
  accountName,
  api,
  agendaAllWorkspaces,
  authError,
  checkoutSearch,
  initialSnapshot,
  kanbanUser,
  onAgendaAllWorkspacesChanged,
  onBillingChanged,
  onBillingContactChanged,
  onDeleteAccount,
  onAuthorizeDeletion,
  deletionAppleReady,
  onLinkApple,
  getGoogleLinkChallenge,
  onLinkGoogleCredential,
  onGoogleReauthorizeAndUnlink,
  onLinkMicrosoft,
  onUnlinkIdentity,
  onSignInAgain,
  onSignOut,
  selectedWorkspaceId,
}: {
  accountName: string;
  api: KanbanApi;
  agendaAllWorkspaces: boolean;
  authError: string;
  checkoutSearch: string;
  initialSnapshot: BillingSnapshot;
  kanbanUser: KanbanAuthUser | null;
  onAgendaAllWorkspacesChanged: (value: boolean) => void;
  onBillingChanged: (snapshot: BillingSnapshot) => void;
  onBillingContactChanged: (user: KanbanAuthUser) => void;
  onDeleteAccount: (confirmation: string, appleLinked: boolean) => Promise<void>;
  onAuthorizeDeletion: () => Promise<void>;
  deletionAppleReady: boolean;
  onLinkApple: () => Promise<void>;
  getGoogleLinkChallenge: () => Promise<GoogleChallenge>;
  onLinkGoogleCredential: (challengeHandle: string, idToken: string) => Promise<void>;
  onGoogleReauthorizeAndUnlink: (identityId: number, challengeHandle: string, idToken: string) => Promise<void>;
  onLinkMicrosoft: () => Promise<IdentityLinkResponse | null>;
  onUnlinkIdentity: (identityId: number, verifierIdentityId: number) => Promise<void>;
  onSignInAgain: () => void;
  onSignOut: () => void;
  selectedWorkspaceId?: number;
}) {
  const initialBillingSnapshotWasAvailable = useRef(
    initialSnapshot.entitlements !== null ||
    initialSnapshot.status !== null ||
    initialSnapshot.plans.length > 0,
  ).current;
  const billingReadId = useRef(0);
  const region = useAiAvailability(api);
  // Independent hosts can turn Billing off between visits. A cached plan
  // cannot authorize payment controls or a return for this account.
  const [verifiedApi, setVerifiedApi] = useState<KanbanApi | null>(null);
  const [billingEnabled, setBillingEnabled] = useState(initialSnapshot.billingEnabled);
  const [plans, setPlans] = useState<BillingPlan[]>(initialSnapshot.plans);
  const [status, setStatus] = useState<BillingStatus | null>(initialSnapshot.status);
  const [entitlements, setEntitlements] = useState<BillingEntitlements | null>(initialSnapshot.entitlements);
  const [usageSummary, setUsageSummary] = useState<BillingUsageSummary | null>(initialSnapshot.usageSummary);
  const [aiCredits, setAiCredits] = useState<BillingAiCredits | null>(initialSnapshot.aiCredits);
  const [storageUsage, setStorageUsage] = useState<AttachmentStorageUsage | null>(initialSnapshot.storageUsage);
  const [isLoadingBilling, setIsLoadingBilling] = useState(!initialBillingSnapshotWasAvailable);
  const [billingError, setBillingError] = useState('');
  const [accountAuthError, setAccountAuthError] = useState(authError);
  const [checkoutReturnMessage, setCheckoutReturnMessage] = useState<{ severity: 'error' | 'info' | 'success' | 'warning'; text: string } | null>(null);
  const [identityMessage, setIdentityMessage] = useState<{ severity: 'error' | 'info' | 'success' | 'warning'; text: string } | null>(null);
  const [billingContactMessage, setBillingContactMessage] = useState<{ severity: 'error' | 'info' | 'success' | 'warning'; text: string } | null>(null);
  const [isIdentityBusy, setIsIdentityBusy] = useState(false);
  const [isGoogleLinkDialogOpen, setIsGoogleLinkDialogOpen] = useState(false);
  const [googleLinkError, setGoogleLinkError] = useState('');
  const [pendingUnlinkIdentityId, setPendingUnlinkIdentityId] = useState<number | null>(null);
  const [showCreditDetails, setShowCreditDetails] = useState(false);
  const [selectedReauthorizationIdentityId, setSelectedReauthorizationIdentityId] = useState<number | null>(null);
  const selectedReauthorizationIdentity = kanbanUser?.identities.find(
    (identity) => identity.id === selectedReauthorizationIdentityId,
  );
  const [isBillingContactBusy, setIsBillingContactBusy] = useState(false);
  const [isBillingEmailDialogOpen, setIsBillingEmailDialogOpen] = useState(false);
  const [selectedBillingEmail, setSelectedBillingEmail] = useState('');
  const [isDeletionDialogOpen, setIsDeletionDialogOpen] = useState(false);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [deletionSummary, setDeletionSummary] = useState<AccountDeletionSummary | null>(null);
  const [deletionConfirmation, setDeletionConfirmation] = useState('');
  const [deletionError, setDeletionError] = useState('');
  const [isRedirecting, setIsRedirecting] = useState(false);
  const [showAgendaAcrossWorkspaces, setShowAgendaAcrossWorkspaces] = useState(agendaAllWorkspaces);
  const [notificationConfig, setNotificationConfig] = useState<NotificationPushConfigDto | null>(null);
  const [notificationPreferences, setNotificationPreferences] = useState<NotificationPreferencesDto | null>(null);
  const [notificationEndpoints, setNotificationEndpoints] = useState<NotificationPushEndpointDto[]>([]);
  const [notificationMessage, setNotificationMessage] = useState<{ severity: 'error' | 'info' | 'success' | 'warning'; text: string } | null>(null);
  const [creditPurchaseToast, setCreditPurchaseToast] = useState('');
  const [isFeedbackDialogOpen, setIsFeedbackDialogOpen] = useState(false);
  const [feedbackToast, setFeedbackToast] = useState('');
  const [isNotificationBusy, setIsNotificationBusy] = useState(false);

  const loadNotifications = useCallback(async () => {
    setNotificationMessage(null);
    try {
      const [config, preferences, endpoints] = await Promise.all([
        api.getNotificationPushConfig(),
        api.getNotificationPreferences(),
        api.getNotificationPushEndpoints(),
      ]);
      setNotificationConfig(config);
      setNotificationPreferences(preferences);
      setNotificationEndpoints(endpoints);
      if (endpoints.some((endpoint) =>
        endpoint.provider === 'web_push' &&
        endpoint.deviceId === getBrowserPushDeviceId() &&
        endpoint.status === 'active')) {
        await refreshBrowserPushServiceWorker(config);
      }
    } catch (exception) {
      setNotificationMessage({ severity: 'warning', text: exception instanceof Error ? exception.message : 'Unable to load notification settings.' });
    }
  }, [api]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  const enableBrowserNotifications = async () => {
    if (!notificationConfig) {
      return;
    }

    setIsNotificationBusy(true);
    setNotificationMessage(null);
    try {
      await registerBrowserPush(api, notificationConfig);
      const [preferences, endpoints] = await Promise.all([
        api.updateNotificationPreferences({ dueRemindersPushEnabled: true }),
        api.getNotificationPushEndpoints(),
      ]);
      setNotificationPreferences(preferences);
      setNotificationEndpoints(endpoints);
      setNotificationMessage({ severity: 'success', text: 'Browser reminders are enabled.' });
    } catch (exception) {
      setNotificationMessage({ severity: 'warning', text: exception instanceof Error ? exception.message : 'Browser reminders could not be enabled.' });
    } finally {
      setIsNotificationBusy(false);
    }
  };

  const disableThisBrowserNotifications = async () => {
    setIsNotificationBusy(true);
    setNotificationMessage(null);
    try {
      await unregisterBrowserPush(api, notificationConfig);
      const [preferences, endpoints] = await Promise.all([
        api.getNotificationPreferences(),
        api.getNotificationPushEndpoints(),
      ]);
      setNotificationPreferences(preferences);
      setNotificationEndpoints(endpoints);
      setNotificationMessage({ severity: 'success', text: 'This browser is unregistered for reminders.' });
    } catch (exception) {
      setNotificationMessage({ severity: 'warning', text: exception instanceof Error ? exception.message : 'This browser could not be unregistered.' });
    } finally {
      setIsNotificationBusy(false);
    }
  };

  const updateDueReminderPreference = async (enabled: boolean) => {
    setIsNotificationBusy(true);
    setNotificationMessage(null);
    try {
      setNotificationPreferences(await api.updateNotificationPreferences({ dueRemindersPushEnabled: enabled }));
    } catch (exception) {
      setNotificationMessage({ severity: 'warning', text: exception instanceof Error ? exception.message : 'Notification preference could not be updated.' });
    } finally {
      setIsNotificationBusy(false);
    }
  };

  const loadBilling = useCallback(async (showLoading = true, forceRefresh = false): Promise<BillingSnapshot | null> => {
      const readId = ++billingReadId.current;
      if (showLoading) {
        setIsLoadingBilling(true);
      }
      setBillingError('');
      setAccountAuthError('');
      try {
        const overview = await api.getBillingOverview(forceRefresh);

        const snapshot = {
          entitlements: overview.entitlements,
          plans: overview.plans,
          billingEnabled: overview.billingEnabled,
          status: overview.status,
          usageSummary: overview.usageSummary ?? null,
          aiCredits: overview.aiCredits ?? null,
          storageUsage: overview.storageUsage ?? null,
        };

        if (billingReadId.current !== readId) return null;

        setAccountAuthError('');
        setVerifiedApi(api);
        setBillingEnabled(overview.billingEnabled);
        setPlans(overview.plans);
        setStatus(overview.status);
        setEntitlements(overview.entitlements);
        setUsageSummary(overview.usageSummary ?? null);
        setAiCredits(overview.aiCredits ?? null);
        setStorageUsage(overview.storageUsage ?? null);
        onBillingChanged(snapshot);
        return snapshot;
      } catch (exception) {
        if (billingReadId.current === readId) {
          if (exception instanceof KanbanApiAuthError) {
            setAccountAuthError(exception.message);
            setBillingError('');
            setPlans([]);
            setStatus(null);
            setEntitlements(null);
            setUsageSummary(null);
            setAiCredits(null);
            setStorageUsage(null);
            return null;
          }

          setBillingError(exception instanceof KanbanApiError && exception.code === 'billing_catalog_incomplete'
            ? billingCatalogIncompleteMessage
            : exception instanceof Error
              ? exception.message
              : 'Unable to load billing details.');
          setPlans([]);
          setStatus(null);
          setEntitlements(null);
          setUsageSummary(null);
          setAiCredits(null);
          setStorageUsage(null);
        }
        return null;
      } finally {
        if (billingReadId.current === readId) {
          setIsLoadingBilling(false);
        }
      }
    }, [api, onBillingChanged]);

  useEffect(() => {
    setAccountAuthError(authError);
  }, [authError]);

  useEffect(() => {
    setShowAgendaAcrossWorkspaces(agendaAllWorkspaces);
  }, [agendaAllWorkspaces]);

  useEffect(() => {
    let isActive = true;
    const params = new URLSearchParams(window.location.search);
    const appleLinkError = params.get('appleLinkError');
    const linked = params.get('linked');
    const linkResult = params.get('result');
    if (appleLinkError) {
      setIdentityMessage({ severity: 'warning', text: formatAppleLinkError(appleLinkError, params.get('message') || '') });
      clearAppleLinkReturnParams();
      return;
    }

    if (linked === 'apple') {
      clearAppleLinkReturnParams();
      setIdentityMessage({ severity: 'info', text: 'Refreshing linked sign-in methods...' });
      void api.getAuthUser()
        .then((user) => {
          if (!isActive) return;
          onBillingContactChanged(user);
          const wasAppleAlreadyLinked = linkResult === 'already_linked';
          setIdentityMessage({
            severity: wasAppleAlreadyLinked ? 'info' : 'success',
            text: wasAppleAlreadyLinked ? 'Apple sign-in is already linked.' : 'Apple sign-in linked.',
          });
        })
        .catch((exception) => {
          if (!isActive) return;
          setIdentityMessage({
            severity: 'warning',
            text: exception instanceof Error ? exception.message : 'Apple linked, but the account details could not be refreshed.',
          });
        });
    }

    return () => {
      isActive = false;
    };
  }, [api, onBillingContactChanged]);

  useEffect(() => {
    // App already loads the authoritative overview before enabling cloud
    // workspace access. Render that verified snapshot immediately and perform
    // a normal cached revalidation in the background. Explicit user refreshes
    // and provider-return flows still request a forced Billing refresh.
    if (independent || !accountCheckoutPending(window.location.search, api.checkoutOwner)) {
      void loadBilling(!initialBillingSnapshotWasAvailable);
    }
    return () => {
      billingReadId.current += 1;
    };
  }, [api, initialBillingSnapshotWasAvailable, loadBilling]);

  const billingDisabled = isUnmeteredServer({ billingEnabled, status }) ||
    (!status && isUnmeteredServer(initialSnapshot));
  // Missing or contradictory entitlement data never grants access. Withhold
  // payment actions until the server actually confirms billing is available.
  const hideBilling = billingDisabled || (independent &&
    (verifiedApi !== api || !status || billingEnabled === false || status.subscriptionStatus === 'disabled'));
  useEffect(() => {
    if (hideBilling) return;
    const portalParams = new URLSearchParams(window.location.search);
    const portalReturn = portalParams.get('billing_portal');
    if (portalReturn === 'return') {
      clearBillingPortalReturnParams();
      setCheckoutReturnMessage({ severity: 'info', text: 'Refreshing billing changes...' });
      void (async () => {
        try {
          try {
            await withTimeout(
              api.syncBillingLifecycle(),
              12_000,
              'Billing refresh is taking longer than expected.'
            );
          } catch {
            // Lifecycle sync is best-effort; the visible billing refresh should still complete.
          }

          const snapshot = await withTimeout(
            loadBilling(true, true),
            12_000,
            'Billing refresh is taking longer than expected.'
          );

          if (snapshot) {
            setCheckoutReturnMessage(null);
          } else {
            setCheckoutReturnMessage({
              severity: 'warning',
              text: 'Billing changes may take a moment to appear.',
            });
          }
        } catch (exception) {
          setCheckoutReturnMessage({
            severity: 'warning',
            text: exception instanceof Error ? exception.message : 'Billing changes may take a moment to appear.',
          });
        } finally {
          setIsRedirecting(false);
        }
      })();
      return;
    }

    const checkoutParams = new URLSearchParams(checkoutSearch);
    const checkoutState = checkoutParams.get('checkout');
    if (checkoutState === 'cancel') {
      setCheckoutReturnMessage({ severity: 'info', text: 'Checkout was canceled. You can restart it whenever you are ready.' });
      clearCreditCheckoutBaseline();
      clearPendingStripeCheckout();
      return;
    }

    const pendingCheckout = readPendingStripeCheckout(api.checkoutOwner);

    if (!pendingCheckout) {
      if (checkoutState === 'success') {
        return;
      }
      return;
    }

    const { checkoutKind, provider, providerSessionId, requestKey } = pendingCheckout;
    if (hasHandledStripeCheckoutSession(requestKey)) {
      clearPendingStripeCheckout(pendingCheckout);
      return;
    }
    const finalization = api.finalizeBillingCheckout(provider, providerSessionId);

    let isActive = true;
    const creditBaseline = checkoutKind === 'topup' ? readCreditCheckoutBaseline() : null;
    const isTopUpCheckout = checkoutKind === 'topup';
    setCheckoutReturnMessage({ severity: 'info', text: STRIPE_CHECKOUT_CONFIRMING_MESSAGE });
    setIsLoadingBilling(false);
    void (async () => {
      let finalResult = null as Awaited<ReturnType<typeof api.finalizeBillingCheckout>> | null;
      try {
        finalResult = await withTimeout(
          finalization,
          12_000,
          'Stripe checkout finalization is taking longer than expected.'
        );
        if (!isActive) return;
        let snapshot: BillingSnapshot | null = null;
        try {
          snapshot = await withTimeout(loadBilling(true, true), 12_000, 'Billing refresh is taking longer than expected.');
        } catch {
          // A delayed access refresh does not reverse a confirmed purchase.
        }
        if (!isActive) return;

        if (checkoutFulfillmentConfirmed(finalResult, checkoutKind)) {
          const successText = (finalResult.checkoutMode ?? checkoutKind) === 'subscription'
            ? snapshot && hasWorkspaceAccess(snapshot)
              ? 'Subscription confirmed. Your workspace access is ready.'
              : 'Subscription confirmed. Refresh billing status if access is still updating.'
            : creditCheckoutSuccessText(finalResult.creditGrant);
          markStripeCheckoutSessionHandled(requestKey);
          clearPendingStripeCheckout(pendingCheckout);
          clearCreditCheckoutBaseline();
          setCheckoutReturnMessage({ severity: 'success', text: successText });
          if (isTopUpCheckout && isPurchasedCreditGrant(finalResult.creditGrant)) setCreditPurchaseToast(successText);
          return;
        }

        setCheckoutReturnMessage({
          severity: 'warning',
          text: finalResult.message || 'Purchase confirmation is pending. Refresh billing status to check access, or reload this page to check the purchase again.',
        });
      } catch (exception) {
        if (isActive) {
          try {
            const snapshot = await withTimeout(
              loadBilling(false, true),
              12_000,
              'Billing refresh is taking longer than expected.'
            );
            if (finalResult && checkoutFulfillmentConfirmed(finalResult, checkoutKind) && !isTopUpCheckout && snapshot && checkoutAccessIsReady(snapshot, finalResult?.checkoutMode, checkoutKind, creditBaseline)) {
              markStripeCheckoutSessionHandled(requestKey);
              clearPendingStripeCheckout(pendingCheckout);
              clearCreditCheckoutBaseline();
              setCheckoutReturnMessage({
                severity: 'success',
                text: (finalResult?.checkoutMode ?? checkoutKind) === 'subscription'
                  ? 'Subscription active. Your workspace access is ready.'
                  : creditCheckoutSuccessText(finalResult?.creditGrant),
              });
              return;
            }
          } catch {
            // Keep the checkout return state bounded even when the follow-up billing refresh is unavailable.
          }

          setCheckoutReturnMessage({
            severity: 'warning',
            text: exception instanceof Error ? exception.message : 'Still waiting for Stripe. Refresh billing status in a moment.',
          });
        }
      } finally {
        if (isActive) {
          setIsLoadingBilling(false);
          setIsRedirecting(false);
        }
      }
    })();

    return () => {
      isActive = false;
    };
  }, [api, hideBilling, checkoutSearch, loadBilling]);

  const authRequired = Boolean(accountAuthError) && !status;
  const billingUnavailable = Boolean(billingError) && !status && !authRequired;
  const hasBilling = !billingUnavailable && !billingDisabled && Boolean(status);
  const billingCatalogUnavailable = hasBilling && plans.length === 0;
  const workspaceAccessAvailable = billingDisabled || entitlements?.features.workspace_access === true;
  const effectivePlanCode = entitlements?.planCode || status?.planCode || '';
  const displayPlanCode = independent || effectivePlanCode === 'free' ? effectivePlanCode : status?.planCode;
  const currentPlanName = displayPlanCode ? billingPlanDisplayName(displayPlanCode, plans) : '';
  const freePlanLimitSummary = independent
    ? serverFreeLimitSummary(entitlements?.features)
    : typeof entitlements?.features.max_boards === 'number' && typeof entitlements?.features.max_tasks === 'number'
    ? `Includes ${formatCount(entitlements.features.max_boards, 'board')} · ${formatCount(entitlements.features.max_tasks, 'task')}`
    : 'Starter tier';
  const currentPlanStatusLabel = effectivePlanCode === 'free'
    ? freePlanLimitSummary
    : status?.subscriptionStatus
    ? `Status: ${status.subscriptionStatus}`
    : 'Status unavailable';
  const currentPlan = authRequired
    ? 'Sign in required'
    : billingUnavailable || billingCatalogUnavailable
    ? 'Billing unavailable'
    : currentPlanName || (hasBilling ? 'Subscription required' : 'Open workspace');
  const aiEnabled = entitlements?.features.ai_assistant === true;
  const maxBoards = typeof entitlements?.features.max_boards === 'number' ? entitlements.features.max_boards : null;
  const maxTasks = typeof entitlements?.features.max_tasks === 'number' ? entitlements.features.max_tasks : null;
  const attachmentsEnabled = entitlements?.features['attachments.enabled'] !== false;
  const hasManagedPaidSubscription = Boolean(
    status?.provider &&
    status.planCode &&
    status.planCode !== 'free' &&
    (['active', 'trialing', 'past_due', 'unpaid'].includes(status.subscriptionStatus) ||
      (independent && status.subscriptionStatus === 'paused')),
  );
  const hasComplimentaryAccess = status?.accessSource === 'complimentary' || status?.managementMode === 'complimentary';
  // A provider period can outlive a downgrade to Free. Keep the duplicate-checkout
  // guard until a fresh read settles the discrepancy. Delinquent plans still need
  // their payment recovery link, and native subscriptions stay store-managed.
  const paidPeriodConflictsWithAccess = hasManagedPaidSubscription && !hasComplimentaryAccess &&
    (entitlements?.planCode === 'free' || status?.accessSource === 'free');
  const needsSubscriptionRefresh = paidPeriodConflictsWithAccess &&
    (status?.subscriptionStatus === 'active' || status?.subscriptionStatus === 'trialing');
  const authoritativeManagementMode = normalizedBillingManagementMode(status);
  const managementMode = status?.managementMode === 'disabled'
    ? 'disabled'
    : hasComplimentaryAccess
    ? 'complimentary'
    : isNativeManagementMode(authoritativeManagementMode) || hasManagedPaidSubscription
    ? authoritativeManagementMode
    : 'checkout';
  const managementLabel = billingManagementLabel(
    status?.managementMode === 'disabled' || hasManagedPaidSubscription || hasComplimentaryAccess
      ? status
      : { managementMode: 'checkout' },
  );
  const canOpenPortal = managementMode === 'portal' && !needsSubscriptionRefresh;
  const canOpenGooglePlay = managementMode === 'play_store';
  const hasGooglePlaySubscription = canOpenGooglePlay;
  const availableSubscriptions = independent ? eligibleServerSubscriptions(plans, status, entitlements) : [];
  const preferredSubscriptionPlan = independent
    ? availableSubscriptions[0]
    : plans.find((plan) => plan.planCode === 'personal_monthly') ?? plans.find(isSubscriptionPlan);
  const planComparisonPlans = independent ? serverTiers(plans) : [
    plans.find((plan) => plan.planCode === 'free'),
    preferredSubscriptionPlan,
  ].filter((plan): plan is BillingPlan => Boolean(plan));
  const primaryCheckoutPlan = preferredSubscriptionPlan && !hasManagedPaidSubscription && !hasComplimentaryAccess && !isNativeManagementMode(managementMode)
    ? preferredSubscriptionPlan
    : null;
  const primaryCheckoutAvailable = Boolean(primaryCheckoutPlan && isCheckoutAvailable(primaryCheckoutPlan));
  const primaryCheckoutUnavailableReason = primaryCheckoutPlan && !primaryCheckoutAvailable
    ? primaryCheckoutPlan.checkoutUnavailableReason || checkoutUnavailable
    : '';
  const canStartCheckout = hasBilling && Boolean(primaryCheckoutPlan) && primaryCheckoutAvailable;
  const creditPackPlans = sortedCreditTopUpPlans(independent ? plans.filter(isServerCreditPack) : plans);
  const canBuyCredits = hasBilling && aiEnabled;
  const usageBreakdown = usageSummary?.breakdown;
  const visibleCreditBalance = aiCredits?.totalRemaining ?? usageSummary?.remaining ?? null;
  const visibleUsedCredits = aiCredits?.used ?? usageSummary?.used ?? 0;
  const visibleReservedCredits = aiCredits?.reserved ?? usageSummary?.reserved ?? 0;
  const visibleBonusCredits = aiCredits?.bonusRemaining ?? usageBreakdown?.promo.remainingAmount ?? 0;
  const visibleOtherCredits = aiCredits?.otherRemaining
    ?? ((usageBreakdown?.adminGrant.remainingAmount ?? 0) + (usageBreakdown?.other.remainingAmount ?? 0));
  const visibleNextIncludedGrantDate = aiCredits?.nextIncludedGrantAt ?? aiCredits?.refreshesAt ?? usageSummary?.periodEnd ?? null;
  const rolloverEnabled = aiCredits?.rolloverEnabled === true;
  const currentPeriodIncludedGranted = aiCredits?.currentPeriodIncludedGranted
    ?? usageBreakdown?.currentPeriodIncluded?.originalAmount
    ?? (rolloverEnabled ? 0 : aiCredits?.monthlyIncludedAmount ?? usageBreakdown?.monthlyIncluded?.originalAmount ?? 0);
  const currentPeriodIncludedRemaining = aiCredits?.monthlyIncludedRemaining
    ?? usageBreakdown?.currentPeriodIncluded?.remainingAmount
    ?? (rolloverEnabled ? 0 : usageBreakdown?.monthlyIncluded?.remainingAmount ?? 0);
  const totalIncludedRemaining = aiCredits?.totalIncludedRemaining ?? usageBreakdown?.monthlyIncluded?.remainingAmount ?? currentPeriodIncludedRemaining;
  const rolledOverIncludedRemaining = aiCredits?.rolledOverIncludedRemaining ?? usageBreakdown?.rolledOverIncluded?.remainingAmount ?? Math.max(0, totalIncludedRemaining - currentPeriodIncludedRemaining);
  // Without AI on the plan and nothing to spend, the all-zero breakdown is folded (not removed).
  const areCreditDetailsFoldable = !aiEnabled && (visibleCreditBalance ?? 0) === 0 && totalIncludedRemaining === 0;
  const periodEnd = hasManagedPaidSubscription && !paidPeriodConflictsWithAccess ? status?.currentPeriodEnd ?? null : null;
  // Apple transactions confirm the period, but the cancellation flag also defaults to
  // false when no renewal information was received. Keep management and access separate.
  const applePeriod = authoritativeManagementMode === 'app_store' ||
    ['apple', 'app_store', 'appstore', 'ios'].includes(status?.provider?.trim().toLowerCase() ?? '');
  const appleAccessUnconfirmed = applePeriod && (!workspaceAccessAvailable ||
    (status?.subscriptionStatus !== 'active' && status?.subscriptionStatus !== 'trialing'));
  const isCancellationScheduled = Boolean(status?.cancelAtPeriodEnd && periodEnd && !appleAccessUnconfirmed);
  const periodLabel = appleAccessUnconfirmed ? 'Billing period ends'
    : applePeriod ? (isCancellationScheduled ? 'Access ends' : 'Access through')
    : isCancellationScheduled ? 'Cancels on' : 'Renews';
  const billingPeriodLabel = needsSubscriptionRefresh
    ? 'Refresh billing to confirm your subscription status.'
    : periodEnd
    ? `${periodLabel} ${formatDate(periodEnd)}`
    : !billingError && !accountAuthError && effectivePlanCode === 'free' && status?.accessSource === 'free' &&
      ['none', 'free', 'canceled', 'expired'].includes(status.subscriptionStatus) &&
      !status.provider && status.managementMode === 'checkout' &&
      !hasManagedPaidSubscription && !hasComplimentaryAccess
    ? 'No subscription'
    : 'Renewal date unavailable';
  const verifiedBillingEmailOptions = useMemo(() => {
    const seen = new Set<string>();
    return (kanbanUser?.identities ?? [])
      .filter((identity) => identity.emailVerified && identity.email)
      .flatMap((identity) => {
        const normalized = identity.email.trim().toLowerCase();
        if (!normalized || seen.has(normalized)) return [];
        seen.add(normalized);
        return [{
          email: identity.email.trim(),
          label: `${identity.email.trim()} (${formatIdentityProvider(identity.provider)})`,
        }];
      });
  }, [kanbanUser?.identities]);
  const billingEmail = kanbanUser?.billingEmail || kanbanUser?.email || '';
  const billingEmailMatchesLinkedIdentity = billingEmail
    ? verifiedBillingEmailOptions.some((option) => option.email.toLowerCase() === billingEmail.toLowerCase())
    : true;

  const redirectToCheckout = async (planCode: string) => {
    const plan = plans.find((candidate) => candidate.planCode === planCode);
    if (independent && (!canStartCheckout || !availableSubscriptions.some(plan => plan.planCode === planCode))) {
      setBillingError(checkoutUnavailable);
      return;
    }
    if (plan && !isCheckoutAvailable(plan)) {
      setBillingError(plan.checkoutUnavailableReason || checkoutUnavailable);
      return;
    }

    setIsRedirecting(true);
    setBillingError('');
    try {
      const { cancelUrl, successUrl } = buildCheckoutReturnUrls('stripe');
      const response = await api.createBillingCheckout(planCode, successUrl, cancelUrl);
      window.location.assign(response.checkoutUrl);
    } catch (exception) {
      if (exception instanceof KanbanApiError && exception.code === 'billing_already_active') {
        setBillingError('This account already has an active subscription. Manage billing or refresh access before starting another checkout.');
      } else {
        setBillingError(exception instanceof Error ? exception.message : 'Unable to start checkout.');
      }
      setIsRedirecting(false);
    }
  };

  const redirectToCreditTopUp = async (planCode: string) => {
    if (independent && (!canBuyCredits || !creditPackPlans.some(plan => plan.planCode === planCode && plan.checkoutAvailable === true))) {
      setBillingError(checkoutUnavailable);
      return;
    }
    setIsRedirecting(true);
    setBillingError('');
    try {
      const availability = await region.refresh();
      if (!availability.available) throw new Error(aiRegionMessage(availability.reason));
      writeCreditCheckoutBaseline(usageSummary, aiCredits);
      const { cancelUrl, successUrl } = buildCheckoutReturnUrls('stripe', 'topup');
      const response = await api.createBillingCheckout(planCode, successUrl, cancelUrl);
      window.location.assign(response.checkoutUrl);
    } catch (exception) {
      setBillingError(exception instanceof Error ? exception.message : 'Unable to buy credits.');
      setIsRedirecting(false);
    }
  };

  const redirectToPortal = async () => {
    setIsRedirecting(true);
    setBillingError('');
    try {
      const returnUrl = new URL(window.location.origin + '/account');
      returnUrl.searchParams.set('billing_portal', 'return');
      const response = await api.createBillingPortal(returnUrl.toString());
      if (response.portalUrl) {
        window.location.assign(response.portalUrl);
        return;
      }

      setBillingError(response.message || billingManagementLabel({ ...status, managementMode: response.managementMode, provider: response.provider } as BillingStatus));
      setIsRedirecting(false);
    } catch (exception) {
      setBillingError(exception instanceof Error ? exception.message : 'Unable to open billing portal.');
      setIsRedirecting(false);
    }
  };

  const openBillingEmailDialog = () => {
    setSelectedBillingEmail(
      verifiedBillingEmailOptions.find((option) => option.email.toLowerCase() === billingEmail.toLowerCase())?.email ??
      verifiedBillingEmailOptions[0]?.email ??
      ''
    );
    setBillingContactMessage(null);
    setIsBillingEmailDialogOpen(true);
  };

  const saveBillingEmail = async () => {
    if (!selectedBillingEmail) return;

    setIsBillingContactBusy(true);
    setBillingContactMessage(null);
    try {
      const user = await api.updateBillingContact(selectedBillingEmail);
      onBillingContactChanged(user);
      setIsBillingEmailDialogOpen(false);
      setBillingContactMessage({ severity: 'success', text: 'Billing email updated.' });
    } catch (exception) {
      setBillingContactMessage({
        severity: 'warning',
        text: exception instanceof Error ? exception.message : 'Billing email could not be updated.',
      });
    } finally {
      setIsBillingContactBusy(false);
    }
  };

  const openDeletionDialog = async () => {
    setDeletionError('');
    setDeletionConfirmation('');
    setIsDeletingAccount(true);
    try {
      const summary = await api.getAccountDeletionSummary();
      setDeletionSummary(summary);
      setIsDeletionDialogOpen(true);
    } catch (exception) {
      setBillingContactMessage({
        severity: 'warning',
        text: exception instanceof Error ? exception.message : 'Could not load account deletion details.',
      });
    } finally {
      setIsDeletingAccount(false);
    }
  };

  const deletionConfirmed = Boolean(deletionSummary?.confirmationText)
    && deletionConfirmation.trim() === deletionSummary?.confirmationText;

  const deleteAccount = async () => {
    if (!deletionConfirmed || isDeletingAccount) return;

    setIsDeletingAccount(true);
    setDeletionError('');
    try {
      await onDeleteAccount(deletionConfirmation.trim(), Boolean(kanbanUser?.identities.some(identity => identity.provider.toLowerCase() === 'apple')));
      setIsDeletionDialogOpen(false);
    } catch (exception) {
      setDeletionError(exception instanceof Error ? exception.message : 'Account could not be deleted.');
    } finally {
      setIsDeletingAccount(false);
    }
  };

  const browserPushState = getBrowserPushState();
  const browserPermissionLabel = browserPushState.supported
    ? browserPushState.permission === 'granted'
      ? 'Granted'
      : browserPushState.permission === 'denied'
        ? 'Blocked'
        : 'Not requested'
    : 'Unsupported';
  const browserPermissionDescription = !browserPushState.supported
    ? browserPushState.reason
    : browserPushState.permission === 'granted'
      ? 'This browser allows Kanban Tasker to display notifications.'
      : browserPushState.permission === 'denied'
        ? 'Allow notifications in this site’s browser settings before registering it.'
        : 'Permission will be requested when you enable browser reminders.';
  const thisBrowserEndpoint = notificationEndpoints.find((endpoint) =>
    endpoint.provider === 'web_push' &&
    endpoint.deviceId === getBrowserPushDeviceId() &&
    endpoint.status === 'active');
  const canRegisterThisBrowser = Boolean(
    notificationConfig?.webPushEnabled &&
    notificationConfig?.webPushReady &&
    browserPushState.supported &&
    browserPushState.permission !== 'denied' &&
    !thisBrowserEndpoint,
  );
  const hasLinkedProvider = (provider: string) =>
    (kanbanUser?.identities ?? []).some((identity) => identity.provider.toLowerCase() === provider);

  return (
    <div className="page-frame account-page-frame">
      <Box className="account-page-heading">
        <Typography variant="h1">Account</Typography>
        <Typography color="text.secondary">{hideBilling ? 'Manage sign-in and workspace preferences.' : 'Manage sign-in, billing, imports, and workspace preferences.'}</Typography>
      </Box>
      <AccountSectionNavigation showBilling={!hideBilling} />
      <div className="account-settings-shell">
        <div className="account-top-grid account-jump-target" id="account-profile" tabIndex={-1} role="region" aria-label="Profile and sign-in">
          <Box className="account-card account-profile-card">
            <UserRound aria-hidden="true" size={24} />
            <div className="account-profile-content">
              <Typography variant="h2">Profile</Typography>
              <div className="account-profile-details">
                <strong className="account-primary-identity">{accountName}</strong>
                {kanbanUser?.email && kanbanUser.email !== accountName && (
                  <span className="account-primary-identity">{kanbanUser.email}</span>
                )}
              </div>
            </div>
            <Button className="account-profile-signout" onClick={onSignOut} startIcon={<LogOut size={16} />} variant="outlined">
              Sign out
            </Button>
          </Box>

          {!independent && <ConnectedAppsSection api={api} />}

          <Box className="account-card billing-card">
            <Link2 aria-hidden="true" size={24} />
            <div className="billing-card-content">
              <div className="billing-card-header">
                <div>
                  <Typography variant="h2">Sign-in methods</Typography>
                  <Typography color="text.secondary">
                    {oidcOnly ? 'Your organization manages sign-in and account recovery.' : 'Link another way to sign in to this account. Accounts are never merged by email.'}
                  </Typography>
                </div>
                {isIdentityBusy && <CircularProgress size={24} />}
              </div>
              {identityMessage && <Alert severity={identityMessage.severity}>{identityMessage.text}</Alert>}
              <Stack spacing={1}>
                {(kanbanUser?.identities ?? []).map((identity) => {
                  const canUnlinkIdentity = kanbanUser?.identities.some(candidate => candidate.id !== identity.id && canUseProvider(candidate.provider)) ?? false;
                  const isCurrentSessionIdentity = identity.id === kanbanUser?.currentIdentityId;
                  const identityValue = identity.email || identity.displayName || 'No email shared';
                  return (
                    <Box className="identity-row" key={identity.id}>
                      <IdentityProviderMark provider={identity.provider} />
                      <Box sx={{ minWidth: 0 }}>
                        <div className="identity-heading">
                          <Typography
                            className="identity-provider"
                            sx={{ fontWeight: 650 }}
                            title={formatIdentityProvider(identity.provider)}
                          >
                            {formatIdentityProvider(identity.provider)}
                          </Typography>
                          {isCurrentSessionIdentity && (
                            <Chip
                              aria-label="Current session sign-in method"
                              className="current-session-badge"
                              color="primary"
                              label="Current session"
                              size="small"
                            />
                          )}
                        </div>
                        <Typography
                          className="identity-email"
                          color="text.secondary"
                          title={identityValue}
                          variant="body2"
                        >
                          {identityValue}
                        </Typography>
                      </Box>
                      {!oidcOnly && <Tooltip
                        title={canUnlinkIdentity ? '' : 'Link another sign-in method before removing this one.'}
                      >
                        <span
                          aria-label={canUnlinkIdentity ? undefined : 'Unlink unavailable. Link another sign-in method before removing this one.'}
                          className="identity-unlink-action"
                          tabIndex={canUnlinkIdentity ? undefined : 0}
                        >
                          <Button
                            aria-label={`Unlink ${formatIdentityProvider(identity.provider)} sign-in ${identityValue}`}
                            color="warning"
                            disabled={isIdentityBusy || !canUnlinkIdentity}
                            onClick={() => {
                              const survivingIdentities = (kanbanUser?.identities ?? [])
                                .filter((candidate) => candidate.id !== identity.id && canUseProvider(candidate.provider))
                                .sort((left, right) => Number(right.id === kanbanUser?.currentIdentityId) - Number(left.id === kanbanUser?.currentIdentityId));
                              setPendingUnlinkIdentityId(identity.id);
                              setSelectedReauthorizationIdentityId(survivingIdentities[0]?.id ?? null);
                            }}
                            startIcon={<Unlink size={15} />}
                            variant="outlined"
                          >
                            Unlink
                          </Button>
                        </span>
                      </Tooltip>}
                    </Box>
                  );
                })}
              </Stack>
              {!oidcOnly && (kanbanUser?.identities.length ?? 0) === 1 && (
                <Typography className="identity-unlink-hint" color="text.secondary" variant="body2">
                  Link another sign-in method before removing this one.
                </Typography>
              )}
              {!oidcOnly && <Stack className="identity-link-actions" direction="row" spacing={0} sx={{ flexWrap: 'wrap' }}>
                {canUseProvider('microsoft') && <Button
                  disabled={isIdentityBusy}
                  onClick={async () => {
                    setIsIdentityBusy(true);
                    setIdentityMessage(null);
                    try {
                      const response = await onLinkMicrosoft();
                      if (!response) {
                        throw new Error('Could not link Microsoft sign-in.');
                      }

                      const alreadyLinked = response.result === 'already_linked';
                      setIdentityMessage({
                        severity: alreadyLinked ? 'info' : 'success',
                        text: alreadyLinked ? 'Microsoft sign-in is already linked.' : 'Microsoft sign-in linked.',
                      });
                    } catch (exception) {
                      setIdentityMessage({
                        severity: 'warning',
                        text: exception instanceof Error ? exception.message : 'Could not link Microsoft sign-in.',
                      });
                    } finally {
                      setIsIdentityBusy(false);
                    }
                  }}
                  startIcon={<IdentityProviderMark provider="microsoft" />}
                  variant="outlined"
                >
                  {hasLinkedProvider('microsoft') ? 'Link another Microsoft account' : 'Link Microsoft'}
                </Button>}
                {canUseProvider('apple') && <Button
                  disabled={isIdentityBusy}
                  onClick={async () => {
                    setIsIdentityBusy(true);
                    setIdentityMessage(null);
                    try {
                      await onLinkApple();
                    } catch (exception) {
                      setIdentityMessage({
                        severity: 'warning',
                        text: exception instanceof Error ? exception.message : 'Could not start Apple sign-in linking.',
                      });
                      setIsIdentityBusy(false);
                    }
                  }}
                  startIcon={<IdentityProviderMark provider="apple" />}
                  variant="outlined"
                >
                  {hasLinkedProvider('apple') ? 'Link another Apple account' : 'Link Apple'}
                </Button>}
                {canUseProvider('google') && <Button
                  disabled={isIdentityBusy}
                  onClick={() => {
                    setIdentityMessage(null);
                    setGoogleLinkError('');
                    setIsGoogleLinkDialogOpen(true);
                  }}
                  startIcon={<IdentityProviderMark provider="google" />}
                  variant="outlined"
                >
                  {hasLinkedProvider('google') ? 'Link another Google account' : 'Link Google'}
                </Button>}
              </Stack>}
            </div>
          </Box>
        </div>

      {!hideBilling && <Box className="account-card billing-card account-section-wide account-jump-target" id="account-billing" tabIndex={-1} role="region" aria-label="Billing">
        <CreditCard aria-hidden="true" size={24} />
        <div className="billing-card-content">
          <div className="billing-card-header">
            <div>
              <Typography variant="h2">Billing</Typography>
              <Typography color="text.secondary">
                {isLoadingBilling
                  ? 'Checking current Billing access…'
                  : authRequired
                  ? 'Sign in again to refresh your Microsoft session before loading cloud workspace access.'
                  : billingUnavailable || billingCatalogUnavailable
                  ? 'Billing status is temporarily unavailable. Check backend configuration or refresh access.'
                  : hasBilling
                  ? 'Manage cloud workspace access, billing, and plan limits.'
                  : 'Billing is disabled for this workspace. Local/open mode is fully available.'}
              </Typography>
            </div>
            {isLoadingBilling ? (
              <CircularProgress size={24} />
            ) : (
              <span
                aria-live="polite"
                className={`billing-status-pill ${authRequired || billingUnavailable || !workspaceAccessAvailable ? 'warning' : 'success'}`}
                role="status"
              >
                {currentPlan}
              </span>
            )}
          </div>

          {checkoutReturnMessage && <Alert severity={checkoutReturnMessage.severity}>{checkoutReturnMessage.text}</Alert>}
          {accountAuthError && (
            <Alert
              action={
                <Button color="inherit" onClick={onSignInAgain} size="small">
                  Sign in again
                </Button>
              }
              severity="info"
            >
              {accountAuthError}
            </Alert>
          )}
          {billingError && <Alert severity="warning">{billingError}</Alert>}
          {billingContactMessage && <Alert severity={billingContactMessage.severity}>{billingContactMessage.text}</Alert>}
          {!isLoadingBilling && (
            <>
              {billingCatalogUnavailable && (
                <div className="billing-local-panel">
                  <span>Billing setup</span>
                  <strong>Billing is enabled, but no subscription plans are available.</strong>
                  <p>Seed or restore the Billing catalog, then refresh access.</p>
                </div>
              )}

              {hasBilling && (
                <>
                  <section className="billing-section billing-current-access">
                    <div className="billing-section-heading">
                      <Typography component="h3" variant="subtitle2">Current access</Typography>
                      <Typography color="text.secondary" variant="body2">
                        Your current plan, subscription status, and management details.
                      </Typography>
                    </div>
                    <div className="billing-summary-surface billing-overview-surface">
                      <div className="billing-plan-row">
                        <div>
                          <span className="billing-eyebrow">Current plan</span>
                          <strong>{currentPlanName || (workspaceAccessAvailable ? 'Active workspace' : 'No active subscription')}</strong>
                          <p>{currentPlanStatusLabel}</p>
                        </div>
                        <div>
                          <span className="billing-eyebrow">Subscription</span>
                          <strong>{needsSubscriptionRefresh && !isNativeManagementMode(managementMode)
                            ? 'Status unconfirmed'
                            : managementLabel === 'Checkout available' ? (canStartCheckout ? 'Upgrade available' : 'Not subscribed') : managementLabel}</strong>
                          <p>{billingPeriodLabel}</p>
                        </div>
                        {needsSubscriptionRefresh && (
                          <Button
                            className="billing-overview-action"
                            disabled={isLoadingBilling || isRedirecting}
                            onClick={() => void loadBilling(true, true)}
                            variant="outlined"
                          >
                            Refresh billing
                          </Button>
                        )}
                        {canOpenPortal && (
                          <Button
                            className="billing-overview-action"
                            disabled={isRedirecting}
                            onClick={redirectToPortal}
                            variant="outlined"
                          >
                            Manage billing
                          </Button>
                        )}
                        {canOpenGooglePlay && (
                          <Button
                            className="billing-overview-action"
                            component="a"
                            href={GOOGLE_PLAY_SUBSCRIPTIONS_URL}
                            rel="noreferrer"
                            target="_blank"
                            variant="outlined"
                          >
                            Manage in Google Play
                          </Button>
                        )}
                      </div>
                    </div>
                  </section>

                  <section className="billing-section">
                    <div className="billing-section-heading">
                      <Typography component="h3" variant="subtitle2">Usage</Typography>
                      <Typography color="text.secondary" variant="body2">
                        AI credits and cloud attachment storage for this account.
                      </Typography>
                    </div>
                    <div className="billing-usage-grid">
                      {(aiCredits || usageSummary) && (
                        <section className="billing-credit-panel">
                          <div className="billing-credit-primary">
                            <span>Total available</span>
                            <strong>{formatNumber(visibleCreditBalance ?? 0)}</strong>
                            <p>{creditPoolDescription(aiCredits, usageSummary)}</p>
                            {areCreditDetailsFoldable && (
                              <p className="billing-credit-plan-note">AI Assistant isn&apos;t included on your current plan.</p>
                            )}
                          </div>
                          {areCreditDetailsFoldable && (
                            <Button
                              aria-controls="billing-credit-breakdown"
                              aria-expanded={showCreditDetails}
                              className="billing-credit-details-toggle"
                              endIcon={<ChevronDown className={showCreditDetails ? 'is-open' : ''} size={16} />}
                              onClick={() => setShowCreditDetails((current) => !current)}
                              size="small"
                            >
                              {showCreditDetails ? 'Hide credit details' : 'Show credit details'}
                            </Button>
                          )}
                          <dl className="billing-credit-breakdown" hidden={areCreditDetailsFoldable && !showCreditDetails} id="billing-credit-breakdown">
                            <div>
                              <dt>{aiEnabled ? 'Included balance' : 'Saved included credits'}</dt>
                              <dd>{formatNumber(totalIncludedRemaining)}</dd>
                            </div>
                            {aiEnabled && (
                              <div>
                                <dt>This period</dt>
                                <dd>{formatCurrentPeriodCredits(currentPeriodIncludedRemaining, currentPeriodIncludedGranted)}</dd>
                              </div>
                            )}
                            {aiEnabled && rolloverEnabled && (
                              <div>
                                <dt>Rolled over</dt>
                                <dd>{formatNumber(rolledOverIncludedRemaining)}</dd>
                              </div>
                            )}
                            {!aiEnabled && totalIncludedRemaining > 0 && (
                              <div>
                                <dt>Availability</dt>
                                <dd>{independent ? 'Available on eligible plans' : 'Available again when Personal is active'}</dd>
                              </div>
                            )}
                            <div>
                              <dt>Purchased</dt>
                              <dd>{formatPurchasedCredits(aiCredits, usageBreakdown?.purchasedTopUp)}</dd>
                            </div>
                            <div>
                              <dt>Bonus</dt>
                              <dd>{formatNumber(visibleBonusCredits)}</dd>
                            </div>
                            <div>
                              <dt>Other</dt>
                              <dd>{formatNumber(visibleOtherCredits)}</dd>
                            </div>
                            <div>
                              <dt>Used (all time)</dt>
                              <dd>{formatNumber(visibleUsedCredits)}</dd>
                            </div>
                            <div>
                              <dt>Reserved</dt>
                              <dd>{formatNumber(visibleReservedCredits)}</dd>
                            </div>
                          </dl>
                          {aiEnabled && currentPeriodIncludedGranted > 0 && (
                            <p>
                              {visibleNextIncludedGrantDate
                                ? `Next ${formatNumber(currentPeriodIncludedGranted)} credits on ${formatDate(visibleNextIncludedGrantDate)}.`
                                : `${formatNumber(currentPeriodIncludedGranted)} credits are added each billing period.`}
                              {rolloverEnabled ? ' Unused included credits roll over.' : ''}
                            </p>
                          )}
                        </section>
                      )}

                      {storageUsage && (
                        <section className="billing-storage-panel">
                          <div>
                            <span className="billing-eyebrow">Attachment storage</span>
                            <strong>{storageUsage.attachmentsEnabled ? `${formatBytes(storageUsage.usedBytes + storageUsage.reservedBytes)} / ${formatBytes(storageUsage.limitBytes)}` : independent ? 'Not included on this plan' : 'Not included on Free Cloud'}</strong>
                            <p>
                              {storageUsage.attachmentsEnabled
                                ? `${formatBytes(storageUsage.usedBytes + storageUsage.reservedBytes)} of ${formatBytes(storageUsage.limitBytes)} account attachment storage used${storageUsage.reservedBytes > 0 ? `, including ${formatBytes(storageUsage.reservedBytes)} pending upload` : ''}.`
                                : independent ? 'Attachment uploads are not included on your plan.' : 'Attachment uploads are not included on Free Cloud.'}
                            </p>
                          </div>
                          {storageUsage.attachmentsEnabled && (
                            <div
                              aria-label="Attachment storage usage"
                              aria-valuemax={100}
                              aria-valuemin={0}
                              aria-valuenow={Math.min(100, Math.max(0, storageUsage.percentUsed))}
                              className="billing-storage-meter"
                              role="progressbar"
                            >
                              <span style={{ width: `${getStorageMeterWidth(storageUsage.percentUsed)}%` }} />
                            </div>
                          )}
                        </section>
                      )}
                    </div>
                  </section>

                  <section className="billing-section">
                    <div className="billing-section-heading">
                      <Typography component="h3" variant="subtitle2">Plans</Typography>
                      <Typography color="text.secondary" variant="body2">
                        {independent ? 'Compare the plans available on this server.' : 'Compare the cloud tiers available for your Kanban workspace.'}
                      </Typography>
                    </div>
                    <div className="billing-plan-options">
                      {planComparisonPlans.map((plan) => {
                        const isCurrent = effectivePlanCode === plan.planCode;
                        const isPaid = independent ? isSubscriptionPlan(plan) : plan.planCode !== 'free';
                        const checkoutEnabled = independent ? availableSubscriptions.includes(plan) : isPaid && isCheckoutAvailable(plan);
                        const unavailableReason = plan.checkoutUnavailableReason || checkoutUnavailable;
                        return (
                          <article
                            aria-current={isCurrent ? 'true' : undefined}
                            className={isCurrent ? 'billing-plan-option current' : 'billing-plan-option'}
                            key={plan.planCode}
                          >
                            <div>
                              <span className="billing-eyebrow">{isCurrent ? 'Current tier' : independent ? 'Other plan' : isPaid ? 'Upgrade tier' : 'Starter tier'}</span>
                              <strong>{billingPlanDisplayName(plan.planCode, plans)}</strong>
                              <p>{planPriceLabel(plan)}</p>
                            </div>
                            <ul>
                              {planBenefitItems(plan).map((benefit) => (
                                <li key={benefit}>
                                  {['No attachment uploads', 'No Kora AI', 'No Microsoft To Do import'].includes(benefit)
                                    ? <Minus aria-hidden="true" className="billing-benefit-unavailable" size={16} />
                                    : <Check aria-hidden="true" size={16} />}
                                  <span>{benefit}</span>
                                </li>
                              ))}
                            </ul>
                            <div className="billing-plan-action">
                              {isPaid && !isCurrent && !hasManagedPaidSubscription && !hasComplimentaryAccess && !isNativeManagementMode(managementMode)
                                && (!independent || mayStartServerSubscription(status, entitlements)) && (
                                <>
                                  <Button disabled={isRedirecting || !canStartCheckout || !checkoutEnabled} onClick={() => redirectToCheckout(plan.planCode)} variant="contained">
                                    {independent ? 'Subscribe to ' + billingPlanDisplayName(plan.planCode, plans) : 'Subscribe to Personal'}
                                  </Button>
                                  {!checkoutEnabled && <p className="billing-plan-note">{unavailableReason}</p>}
                                </>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                    {primaryCheckoutPlan && !primaryCheckoutAvailable && (
                      <Alert severity="info">{primaryCheckoutUnavailableReason}</Alert>
                    )}
                    {hasGooglePlaySubscription && (
                      <Alert severity="info">
                        Your subscription is managed by Google Play. Manage or cancel it there before starting a different subscription.
                      </Alert>
                    )}
                    {hasComplimentaryAccess && (
                      <Alert severity="success">
                        {independent ? 'Complimentary access' : 'Personal plan — complimentary review access'}
                        {status?.accessExpiresAt ? ` through ${formatDate(status.accessExpiresAt)}` : ''}.
                        No payment method or provider subscription is attached to this access.
                      </Alert>
                    )}
                    {!independent && <Typography className="billing-support-note" component="p" variant="body2">
                      Built independently. Supported by subscribers.
                      <br />
                      Choosing Personal helps support ongoing development and improvements to Kanban Tasker.
                    </Typography>}
                  </section>

                  <section className="billing-section">
                    <div className="billing-section-heading">
                      <Typography component="h3" variant="subtitle2">Access and limits</Typography>
                      <Typography color="text.secondary" variant="body2">
                        The cloud features and account limits available right now.
                      </Typography>
                    </div>
                    <div className="billing-summary-surface">
                      <div className="billing-metric-grid">
                        <div className="billing-metric">
                          <span>Cloud workspace</span>
                          <strong>{workspaceAccessAvailable ? 'Available' : 'Subscribe required'}</strong>
                        </div>
                        <div className="billing-metric">
                          <span>Kora assistant</span>
                          <strong>{region.available ? (aiEnabled ? 'Available' : 'Upgrade required') : 'Not currently available'}</strong>
                        </div>
                        <div className="billing-metric">
                          <span>Board limit</span>
                          <strong>{independent
                            ? serverLimit(entitlements?.features.max_boards) ?? 'Unavailable'
                            : maxBoards === null ? 'Unlimited' : formatNumber(maxBoards)}</strong>
                        </div>
                        <div className="billing-metric">
                          <span>Task limit</span>
                          <strong>{independent
                            ? serverLimit(entitlements?.features.max_tasks) ?? 'Unavailable'
                            : maxTasks === null ? 'Unlimited' : formatNumber(maxTasks)}</strong>
                        </div>
                        <div className="billing-metric">
                          <span>Attachments</span>
                          <strong>{attachmentsEnabled ? 'Available' : 'Not included'}</strong>
                        </div>
                        <div className="billing-metric">
                          <span>AI credits remaining</span>
                          <strong>{visibleCreditBalance !== null ? formatNumber(visibleCreditBalance) : 'n/a'}</strong>
                        </div>
                      </div>
                    </div>
                  </section>
                </>
              )}

              {status?.managementMessage && effectivePlanCode !== 'free' && !paidPeriodConflictsWithAccess && (
                <Alert severity={isNativeManagementMode(managementMode) ? 'info' : 'success'}>{status.managementMessage}</Alert>
              )}

              {isCancellationScheduled && periodEnd && (
                <Alert severity="info">
                  Cloud access remains active until {formatDate(periodEnd)}.
                </Alert>
              )}

              {hasBilling && (
                <>
                  <section className="billing-section billing-actions-panel">
                    <div className="billing-section-heading">
                      <Typography component="h3" variant="subtitle2">Billing details</Typography>
                      <Typography color="text.secondary" variant="body2">
                        Receipt contact information and optional AI credit packs.
                      </Typography>
                    </div>
                    {kanbanUser && (
                      <div className="billing-contact-panel">
                        <div>
                          <span className="billing-eyebrow">Billing email</span>
                          <strong className="billing-contact-email">{billingEmail || 'Not set'}</strong>
                          <p>Used for receipts and billing notices.</p>
                          {!billingEmailMatchesLinkedIdentity && (
                            <p className="billing-contact-note">
                              This saved billing email is not currently a linked sign-in email. It can still receive receipts, or you can choose a verified linked email.
                            </p>
                          )}
                        </div>
                        <Button
                          disabled={isBillingContactBusy || verifiedBillingEmailOptions.length === 0}
                          onClick={openBillingEmailDialog}
                          variant="outlined"
                        >
                          Change billing email
                        </Button>
                      </div>
                    )}
                    {(!independent || creditPackPlans.length > 0) && <div className="billing-credit-packs">
                      <div className="billing-section-heading compact">
                        <Typography component="h3" variant="subtitle2">AI credit packs</Typography>
                        <Typography color="text.secondary" variant="body2">
                          {independent ? 'Credit availability depends on your plan.' : 'Purchased credits roll over until used. New packs require Kora availability in your current region.'}
                        </Typography>
                      </div>
                      {region.message && <Alert severity="info">{region.message}</Alert>}
                      {region.available && (creditPackPlans.length > 0 ? (
                        <>
                          {!canBuyCredits && (
                            <Alert severity="info">{creditUpgrade}</Alert>
                          )}
                          <div className="billing-credit-pack-grid">
                            {creditPackPlans.map((plan) => (
                              <Button
                                disabled={isRedirecting || !region.available || !canBuyCredits || !isCheckoutAvailable(plan)}
                                key={plan.planCode}
                                onClick={() => redirectToCreditTopUp(plan.planCode)}
                                variant="outlined"
                              >
                                Buy {formatNumber(creditAmount(plan))} credits{formatPlanPrice(plan) ? ` - ${formatPlanPrice(plan)}` : ''}
                              </Button>
                            ))}
                          </div>
                        </>
                      ) : canBuyCredits ? (
                        <Alert severity="info">
                          AI credit packs are not available yet.
                        </Alert>
                      ) : (
                        <Alert severity="info">{creditUpgrade}</Alert>
                      ))}
                    </div>}
                  </section>
                </>
              )}
            </>
          )}
        </div>
      </Box>}
        {!independent && <AccountImportSection />}
        <div className="account-preferences-grid account-jump-target" id="account-preferences" tabIndex={-1} role="region" aria-label="Preferences">
      <Box className="account-card billing-card">
        <Bell aria-hidden="true" size={24} />
        <div className="billing-card-content">
          <div className="billing-card-header">
            <div>
              <Typography variant="h2">Notifications</Typography>
              <Typography color="text.secondary">
                Get reminders for cloud tasks in this browser.
              </Typography>
            </div>
            {isNotificationBusy && <CircularProgress size={24} />}
          </div>
          {notificationMessage && <Alert severity={notificationMessage.severity}>{notificationMessage.text}</Alert>}
          {notificationConfig && !notificationConfig.webPushEnabled && (
            <Alert severity="info">Browser push reminders are disabled on this Kanban backend.</Alert>
          )}
          {notificationConfig?.webPushEnabled && !notificationConfig.webPushReady && (
            <Alert severity="warning">Browser push reminders are unavailable because this Kanban backend is not fully configured.</Alert>
          )}
          <div className="billing-summary-surface">
            <div className="billing-plan-row notification-browser-row">
              <div className="notification-status-list">
                <div className="notification-status-item">
                  <span className="billing-eyebrow">Browser permission</span>
                  <strong>{browserPermissionLabel}</strong>
                  <p>{browserPermissionDescription}</p>
                  <Button
                    disabled={isNotificationBusy || !canRegisterThisBrowser}
                    onClick={() => void enableBrowserNotifications()}
                    variant="outlined"
                  >
                    Enable browser reminders
                  </Button>
                </div>
                <div className="notification-status-item">
                  <span className="billing-eyebrow">Kanban registration</span>
                  <strong>{thisBrowserEndpoint ? 'Registered' : 'Not registered'}</strong>
                  <p>{thisBrowserEndpoint
                    ? 'This browser is registered to receive your Kanban reminders.'
                    : 'Register this browser with Kanban to receive due task reminders.'}</p>
                  <Button
                    disabled={isNotificationBusy || !thisBrowserEndpoint}
                    onClick={() => void disableThisBrowserNotifications()}
                    variant="outlined"
                  >
                    Unregister this browser
                  </Button>
                </div>
              </div>
            </div>
            <FormControlLabel
              className="account-preference-toggle"
              control={(
                <Switch
                  checked={notificationPreferences?.dueRemindersPushEnabled ?? true}
                  disabled={isNotificationBusy || !notificationPreferences}
                  onChange={(_, checked) => void updateDueReminderPreference(checked)}
                />
              )}
              label="Send push reminders when cloud tasks are due"
            />
            <Typography color="text.secondary" variant="body2">
              This account preference applies to every browser currently registered with Kanban Tasker.
            </Typography>
          </div>
        </div>
      </Box>
      <Paper className="account-card agenda-preference-card" elevation={0}>
        <LayoutGrid aria-hidden="true" size={24} />
        <Box sx={{ minWidth: 0 }}>
          <Box className="account-card-header">
            <Typography variant="h2">Task display</Typography>
            <Typography color="text.secondary" variant="body2">Customize task cards and page views. These choices stay in this browser.</Typography>
          </Box>
          <div className="account-display-settings">
            <div>
              <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 600 }}>Page views</Typography>
              <Typography color="text.secondary" variant="body2">Choose Compact or Detailed for each page.</Typography>
              <div className="account-page-views">
                <AgendaDisplaySelect page="overview" label="Overview" />
                <AgendaDisplaySelect page="today" label="Today" />
                <AgendaDisplaySelect page="calendar" label="Calendar" />
              </div>
            </div>
            <DescriptionPreviewSettings />
          </div>
        </Box>
      </Paper>
      <Paper className="account-card agenda-preference-card" elevation={0}>
        <CalendarDays aria-hidden="true" size={24} />
        <div>
          <Box className="account-card-header">
            <Typography variant="h2">Agenda scope</Typography>
            <Typography color="text.secondary">Today, Calendar, and Scheduler can stay focused on the current workspace or include every workspace.</Typography>
          </Box>
          <FormControlLabel
            className="account-preference-toggle"
            control={(
              <Switch
                checked={showAgendaAcrossWorkspaces}
                onChange={(_, checked) => {
                  setShowAgendaAcrossWorkspaces(checked);
                  localStorage.setItem('kanban-tasker:agenda-all-workspaces', String(checked));
                  onAgendaAllWorkspacesChanged(checked);
                }}
              />
            )}
            label="Show agenda across all workspaces"
          />
        </div>
      </Paper>
        </div>
      <Paper className="account-card account-updates-card account-section-wide account-jump-target" id="account-updates" tabIndex={-1} role="region" aria-label="Updates" elevation={0}>
        <Megaphone aria-hidden="true" size={24} />
        <Box>
          <Typography variant="h2">Updates</Typography>
          <Typography color="text.secondary">
            The Kanban Tasker web app is now open source.{' '}
            <Link
              href="https://github.com/kanban-tasker/kanban-tasker-web"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="View source on GitHub (opens in a new tab)"
            >
              View source on GitHub{'\u00a0'}<ExternalLink aria-hidden="true" size="0.9em" />
            </Link>
          </Typography>
          <Typography color="text.secondary">
            Send feedback to the administrator of this installation.
          </Typography>
        </Box>
        <Stack className="account-updates-actions" direction="row" spacing={1}>
          <Button onClick={() => setIsFeedbackDialogOpen(true)} variant="outlined">
            Send feedback
          </Button>
        </Stack>
      </Paper>
      <Box className="account-card billing-card account-danger-card account-jump-target" id="account-deletion" tabIndex={-1} role="region" aria-label="Account deletion">
        <Trash2 aria-hidden="true" size={24} />
        <div className="billing-card-content">
          <div className="billing-card-header">
            <div>
              <span className="account-danger-eyebrow"><TriangleAlert aria-hidden="true" size={13} />Danger zone</span>
              <Typography variant="h2">Delete account</Typography>
              <Typography color="text.secondary">
                Permanently delete your Kanban cloud account and cloud data.
              </Typography>
            </div>
            <Button color="error" disabled={isDeletingAccount || !kanbanUser} onClick={() => void openDeletionDialog()} variant="outlined">
              Delete account
            </Button>
          </div>
          {!hideBilling && <Typography color="text.secondary" variant="body2">
            Billing records required for legal, tax, fraud, and support reasons may be retained with contact details removed.
          </Typography>}
        </div>
      </Box>
      </div>
      <Dialog
        fullWidth
        maxWidth="xs"
        onClose={() => !isIdentityBusy && setIsGoogleLinkDialogOpen(false)}
        open={isGoogleLinkDialogOpen}
      >
        <DialogTitle>Link Google account</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>
            Choose the Google account you want to add as another Kanban Tasker sign-in method.
          </DialogContentText>
          {googleLinkError && <Alert severity="error" sx={{ mb: 2 }}>{googleLinkError}</Alert>}
          <GoogleIdentityButton
            disabled={isIdentityBusy}
            getChallenge={getGoogleLinkChallenge}
            onAttempt={() => setGoogleLinkError('')}
            onCredential={async (challengeHandle, idToken) => {
              setIsIdentityBusy(true);
              try {
                await onLinkGoogleCredential(challengeHandle, idToken);
                setIsGoogleLinkDialogOpen(false);
                setIdentityMessage({ severity: 'success', text: 'Google sign-in linked.' });
              } finally {
                setIsIdentityBusy(false);
              }
            }}
            onError={(exception) => setGoogleLinkError(googleIdentityErrorMessage(exception))}
          />
        </DialogContent>
        <DialogActions>
          <Button disabled={isIdentityBusy} onClick={() => setIsGoogleLinkDialogOpen(false)}>
            Cancel
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog
        fullWidth
        maxWidth="sm"
        onClose={() => !isIdentityBusy && setPendingUnlinkIdentityId(null)}
        open={pendingUnlinkIdentityId !== null}
      >
        <DialogTitle>Remove this sign-in method?</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>
            Devices signed in through this method will be signed out. Verify with a different linked method to continue.
          </DialogContentText>
          <RadioGroup
            aria-label="Sign-in method used to verify removal"
            onChange={(event) => setSelectedReauthorizationIdentityId(Number(event.target.value))}
            value={selectedReauthorizationIdentityId ?? ''}
          >
            {(kanbanUser?.identities ?? [])
              .filter((identity) => identity.id !== pendingUnlinkIdentityId && canUseProvider(identity.provider))
              .map((identity) => (
                <FormControlLabel
                  control={<Radio />}
                  key={identity.id}
                  label={`${formatIdentityProvider(identity.provider)} — ${identity.email || identity.displayName || 'No email shared'}${identity.id === kanbanUser?.currentIdentityId ? ' (current session)' : ''}`}
                  value={identity.id}
                />
              ))}
          </RadioGroup>
        </DialogContent>
        <DialogActions>
          <Button disabled={isIdentityBusy} onClick={() => setPendingUnlinkIdentityId(null)}>Cancel</Button>
          {selectedReauthorizationIdentity?.provider.toLowerCase() === 'google' && pendingUnlinkIdentityId !== null ? (
            <GoogleIdentityButton
              disabled={isIdentityBusy}
              getChallenge={() => api.createGoogleIdentityReauthorizationChallenge(pendingUnlinkIdentityId)}
              onAttempt={() => setIdentityMessage(null)}
              onCredential={async (challengeHandle, idToken) => {
                setIsIdentityBusy(true);
                try {
                  await onGoogleReauthorizeAndUnlink(pendingUnlinkIdentityId, challengeHandle, idToken);
                  setPendingUnlinkIdentityId(null);
                  setIdentityMessage({ severity: 'success', text: 'Sign-in method removed.' });
                } finally {
                  setIsIdentityBusy(false);
                }
              }}
              onError={(exception) => setIdentityMessage({
                severity: 'warning',
                text: googleIdentityErrorMessage(exception),
              })}
            />
          ) : <Button
            color="warning"
            disabled={isIdentityBusy || selectedReauthorizationIdentityId === null}
            onClick={async () => {
              if (pendingUnlinkIdentityId === null || selectedReauthorizationIdentityId === null) return;
              setIsIdentityBusy(true);
              setIdentityMessage(null);
              try {
                await onUnlinkIdentity(pendingUnlinkIdentityId, selectedReauthorizationIdentityId);
                setPendingUnlinkIdentityId(null);
                setIdentityMessage({ severity: 'success', text: 'Sign-in method removed.' });
              } catch (exception) {
                setIdentityMessage({
                  severity: 'warning',
                  text: exception instanceof Error ? exception.message : 'Could not remove this sign-in method.',
                });
              } finally {
                setIsIdentityBusy(false);
              }
            }}
            variant="contained"
          >
            Verify and remove
          </Button>}
        </DialogActions>
      </Dialog>
      <Dialog
        fullWidth
        maxWidth="sm"
        onClose={() => !isDeletingAccount && setIsDeletionDialogOpen(false)}
        open={isDeletionDialogOpen}
      >
        <DialogTitle>Delete Kanban cloud account?</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <DialogContentText>
              This permanently deletes cloud data where this account is the only member. Shared workspaces stay available to remaining members.
            </DialogContentText>
            {deletionSummary && (
              <>
                <Alert severity="warning">
                  Your cloud data includes {formatCount(deletionSummary.workspaceCount, 'workspace')}, {formatCount(deletionSummary.boardCount, 'board')}, {formatCount(deletionSummary.taskCount, 'task')}, and {formatCount(deletionSummary.listCount, 'list')}.
                </Alert>
                {deletionSummary.connectedMicrosoftTodoCount > 0 && (
                  <Alert severity="info">
                    Microsoft To Do connection tokens and cached To Do data for this Kanban account will be removed.
                  </Alert>
                )}
                {deletionSummary.billingRequiresExternalSubscriptionManagement && (
                  <Alert
                    action={isGooglePlayManaged(deletionSummary.billingProvider, deletionSummary.billingManagementMode) ? (
                      <Button
                        color="inherit"
                        component="a"
                        href={GOOGLE_PLAY_SUBSCRIPTIONS_URL}
                        rel="noreferrer"
                        size="small"
                        target="_blank"
                      >
                        Manage in Google Play
                      </Button>
                    ) : undefined}
                    severity="warning"
                  >
                    {deletionSummary.externalSubscriptionManagementMessage
                      || 'Deleting Kanban does not cancel subscriptions managed by an external store. Cancel with the original provider to stop future billing.'}
                  </Alert>
                )}
                {!deletionSummary.billingRequiresExternalSubscriptionManagement && deletionSummary.billingCanCancelSubscription && (
                  <Alert severity="info">Billing will cancel supported active subscriptions as part of deletion.</Alert>
                )}
                {deletionSummary.retainedData.length > 0 && (
                  <Typography color="text.secondary" variant="body2">
                    Retained records: {deletionSummary.retainedData.join(', ')}.
                  </Typography>
                )}
                <TextField
                  autoFocus
                  disabled={isDeletingAccount}
                  error={Boolean(deletionError)}
                  fullWidth
                  helperText={deletionError || `Type ${deletionSummary.confirmationText} to confirm.`}
                  label="Confirmation"
                  onChange={(event) => {
                    setDeletionConfirmation(event.target.value);
                    setDeletionError('');
                  }}
                  value={deletionConfirmation}
                />
              </>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={isDeletingAccount} onClick={() => setIsDeletionDialogOpen(false)}>
            Cancel
          </Button>
          {kanbanUser?.identities.some(identity => identity.provider.toLowerCase() === 'apple') && (
            <Button disabled={isDeletingAccount || deletionAppleReady} onClick={() => void onAuthorizeDeletion().catch(exception => setDeletionError(String(exception)))}>
              {deletionAppleReady ? 'Apple authorized' : 'Continue with Apple'}
            </Button>
          )}
          <Button color="error" disabled={isDeletingAccount || !deletionConfirmed} onClick={() => void deleteAccount()} variant="contained">
            Delete account
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog
        fullWidth
        maxWidth="xs"
        onClose={() => !isBillingContactBusy && setIsBillingEmailDialogOpen(false)}
        open={!hideBilling && isBillingEmailDialogOpen}
      >
        <DialogTitle>Change billing email</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Choose a verified linked sign-in email for receipts and billing notices.
          </DialogContentText>
          <Stack spacing={1.2} sx={{ mt: 2 }}>
            {verifiedBillingEmailOptions.map((option) => (
              <Button
                className={selectedBillingEmail === option.email ? 'billing-email-option selected' : 'billing-email-option'}
                key={option.email}
                onClick={() => setSelectedBillingEmail(option.email)}
                variant={selectedBillingEmail === option.email ? 'contained' : 'outlined'}
              >
                {option.label}
              </Button>
            ))}
          </Stack>
          {verifiedBillingEmailOptions.length === 0 && (
            <Alert severity="info" sx={{ mt: 2 }}>
              Link a verified Microsoft or Apple sign-in method before changing the billing email.
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button disabled={isBillingContactBusy} onClick={() => setIsBillingEmailDialogOpen(false)}>
            Cancel
          </Button>
          <Button disabled={isBillingContactBusy || !selectedBillingEmail} onClick={() => void saveBillingEmail()} variant="contained">
            Save
          </Button>
        </DialogActions>
      </Dialog>
      <SendFeedbackDialog
        billingDisabled={hideBilling}
        accountEmail={kanbanUser?.email || accountName}
        api={api}
        currentPage={window.location.pathname}
        onClose={() => setIsFeedbackDialogOpen(false)}
        onSent={() => {
          setIsFeedbackDialogOpen(false);
          setFeedbackToast('Thanks, feedback sent.');
        }}
        open={isFeedbackDialogOpen}
        selectedWorkspaceId={selectedWorkspaceId}
      />
      <Snackbar
        anchorOrigin={{ horizontal: 'center', vertical: 'bottom' }}
        autoHideDuration={6000}
        onClose={(_, reason) => {
          if (reason !== 'clickaway') {
            setCreditPurchaseToast('');
          }
        }}
        open={Boolean(creditPurchaseToast)}
      >
        <Alert
          elevation={6}
          onClose={() => setCreditPurchaseToast('')}
          severity="success"
          variant="filled"
        >
          {creditPurchaseToast}
        </Alert>
      </Snackbar>
      <Snackbar
        anchorOrigin={{ horizontal: 'center', vertical: 'bottom' }}
        autoHideDuration={5000}
        onClose={(_, reason) => {
          if (reason !== 'clickaway') {
            setFeedbackToast('');
          }
        }}
        open={Boolean(feedbackToast)}
      >
        <Alert
          elevation={6}
          onClose={() => setFeedbackToast('')}
          severity="success"
          variant="filled"
        >
          {feedbackToast}
        </Alert>
      </Snackbar>
    </div>
  );
}
function writeCreditCheckoutBaseline(summary: BillingUsageSummary | null, aiCredits: BillingAiCredits | null) {
  try {
    window.sessionStorage.setItem(CREDIT_CHECKOUT_BASELINE_KEY, JSON.stringify({
      purchasedRemaining: purchasedCreditBalance(summary, aiCredits),
      recordedAt: Date.now(),
      remaining: aiCredits?.totalRemaining ?? summary?.remaining ?? 0,
    }));
  } catch {
    // A missing baseline only makes the return flow fall back to the normal refresh path.
  }
}



function readCreditCheckoutBaseline(): CreditCheckoutBaseline | null {
  try {
    const raw = window.sessionStorage.getItem(CREDIT_CHECKOUT_BASELINE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CreditCheckoutBaseline>;
    return {
      purchasedRemaining: typeof parsed.purchasedRemaining === 'number' ? parsed.purchasedRemaining : 0,
      recordedAt: typeof parsed.recordedAt === 'number' ? parsed.recordedAt : 0,
      remaining: typeof parsed.remaining === 'number' ? parsed.remaining : 0,
    };
  } catch {
    return null;
  }
}



function clearCreditCheckoutBaseline() {
  try {
    window.sessionStorage.removeItem(CREDIT_CHECKOUT_BASELINE_KEY);
  } catch {
    // Checkout finalization should not depend on browser storage cleanup.
  }
}



function clearBillingPortalReturnParams() {
  const url = new URL(window.location.href);
  url.searchParams.delete('billing_portal');
  window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
}



function clearAppleLinkReturnParams() {
  const url = new URL(window.location.href);
  url.searchParams.delete('appleLinkError');
  url.searchParams.delete('message');
  url.searchParams.delete('linked');
  url.searchParams.delete('result');
  window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
}



function formatAppleLinkError(code: string, message: string) {
  if (code === 'identity_link_conflict') {
    return 'That sign-in method is already linked to another Kanban account. Sign in with that account, or unlink it there before linking it here.';
  }

  return message || 'Apple sign-in linking could not be completed.';
}



function billingManagementLabel(status: Pick<BillingStatus, 'managementMode' | 'provider'> | null | undefined) {
  if (!status) return 'Billing management unavailable';
  if (status.managementMode === 'disabled') return 'Local/open mode';
  if (status.managementMode === 'app_store') return 'Managed by Apple App Store';
  if (status.managementMode === 'complimentary') return 'Complimentary access';
  if (normalizedBillingManagementMode(status) === 'play_store') return 'Managed by Google Play';
  if (status.managementMode === 'portal') return status.provider === 'paypal' ? 'Managed on web with PayPal' : 'Managed on web';
  return 'Checkout available';
}



function normalizedBillingManagementMode(status: Pick<BillingStatus, 'managementMode' | 'provider'> | null | undefined) {
  const managementMode = status?.managementMode?.trim().toLowerCase();
  if (managementMode) return managementMode;
  return isGooglePlayManaged(status?.provider, null) ? 'play_store' : 'portal';
}



function isNativeManagementMode(managementMode: string) {
  return managementMode === 'app_store' || managementMode === 'play_store';
}



function isGooglePlayManaged(provider?: string | null, managementMode?: string | null) {
  const normalizedProvider = provider?.trim().toLowerCase();
  const normalizedMode = managementMode?.trim().toLowerCase();
  return normalizedMode === 'play_store'
    || normalizedProvider === 'google_play'
    || normalizedProvider === 'googleplay'
    || normalizedProvider === 'google play'
    || normalizedProvider === 'play_store';
}



function IdentityProviderMark({ provider }: { provider: string }) {
  const normalized = provider.toLowerCase();
  if (normalized === 'apple') return <Apple aria-hidden="true" className="identity-provider-mark" size={18} />;
  if (normalized === 'google') return <span className="identity-provider-mark"><GoogleMark /></span>;
  if (normalized === 'microsoft') {
    return (
      <svg aria-hidden="true" className="identity-provider-mark" height="16" viewBox="0 0 16 16" width="16">
        <rect fill="#F25022" height="7.5" width="7.5" x="0" y="0" />
        <rect fill="#7FBA00" height="7.5" width="7.5" x="8.5" y="0" />
        <rect fill="#00A4EF" height="7.5" width="7.5" x="0" y="8.5" />
        <rect fill="#FFB900" height="7.5" width="7.5" x="8.5" y="8.5" />
      </svg>
    );
  }
  return <UserRound aria-hidden="true" className="identity-provider-mark" size={18} />;
}

function formatIdentityProvider(provider: string) {
  if (provider.toLowerCase() === 'oidc') return 'Single sign-on';
  if (provider.toLowerCase() === 'apple') return 'Apple';
  if (provider.toLowerCase() === 'microsoft') return 'Microsoft';
  if (provider.toLowerCase() === 'google') return 'Google';
  return provider;
}



function isCheckoutAvailable(plan: BillingPlan) {
  return independent ? plan.checkoutAvailable === true : plan.checkoutAvailable !== false;
}



function billingPlanDisplayName(planCode: string, plans: BillingPlan[]) {
  if (independent) {
    const label = plans.find(plan => plan.planCode === planCode)?.displayName?.trim();
    if (label) return label;
  }
  if (planCode === 'free') return independent ? 'Free' : 'Free Cloud';
  if (!independent && planCode === 'personal_monthly') return 'Personal Monthly';

  const displayName = plans.find((plan) => plan.planCode === planCode)?.displayName;
  if (displayName) return displayName;

  const words = planCode
    .replaceAll('-', '_')
    .split('_')
    .filter(Boolean);
  return words.length === 0
    ? planCode
    : words.map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()).join(' ');
}



function planPriceLabel(plan: BillingPlan) {
  if (plan.planCode === 'free' || plan.billingInterval === 'free') {
    return 'Included after sign-in';
  }

  const price = formatPlanPrice(plan);
  if (!price) return plan.description || '';
  if (plan.billingInterval === 'month') return `${price}/month`;
  if (plan.billingInterval === 'year') return `${price}/year`;
  return price;
}



// A missing or malformed operator limit is unknown. An explicit null is unlimited.
function serverLimit(value: unknown): string | undefined {
  if (value === null) return 'Unlimited';
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? formatNumber(value) : undefined;
}

function serverFreeLimitSummary(features?: Record<string, unknown>) {
  const limits = [
    formatServerCount(features?.max_boards, 'board'),
    formatServerCount(features?.max_tasks, 'task'),
  ].filter(Boolean);
  return limits.length ? 'Includes ' + limits.join(' · ') : 'Starter tier';
}

function formatServerCount(value: unknown, noun: string) {
  const limit = serverLimit(value);
  return limit ? limit + ' ' + noun + (value === 1 ? '' : 's') : undefined;
}

function planBenefitItems(plan: BillingPlan) {
  const features = plan.features ?? plan.entitlements ?? {};
  const benefits: string[] = [];
  const maxWorkspaces = typeof features.max_workspaces === 'number' ? features.max_workspaces : null;
  const maxBoards = typeof features.max_boards === 'number' ? features.max_boards : null;
  const maxTasks = typeof features.max_tasks === 'number' ? features.max_tasks : null;
  const maxLists = typeof features.max_lists === 'number' ? features.max_lists : null;
  const maxListItems = typeof features.max_list_items === 'number' ? features.max_list_items : null;
  const monthlyCredits = typeof features['usage.ai_credits.monthly'] === 'number'
    ? features['usage.ai_credits.monthly']
    : 0;

  if (independent) {
    for (const [key, noun] of [['max_workspaces', 'workspace'], ['max_boards', 'board'], ['max_tasks', 'task'],
      ['max_lists', 'list'], ['max_list_items', 'list item']] as const) {
      const count = formatServerCount(features[key], noun);
      if (count) benefits.push(count);
    }
    const storage = features['attachments.storage_bytes'];
    if (features['attachments.enabled'] === false) benefits.push('No attachment uploads');
    else if (typeof storage === 'number' && Number.isFinite(storage) && storage >= 0) benefits.push(formatBytes(storage) + ' attachment storage');
    if (features.ai_assistant === true) benefits.push('AI assistant included');
    if (monthlyCredits > 0) benefits.push(formatNumber(monthlyCredits) + ' AI credits per billing period');
    return benefits;
  }

  const storageBytes = planAttachmentStorageBytes(plan);
  if (plan.planCode === 'free') {
    return freeCloudPlanBenefits(plan);
  }

  benefits.push(maxWorkspaces === null ? 'Unlimited workspaces' : `${formatNumber(maxWorkspaces)} workspaces`);
  benefits.push(maxBoards === null ? 'Unlimited boards' : `${formatNumber(maxBoards)} boards`);
  benefits.push(maxTasks === null ? 'Unlimited tasks' : `${formatNumber(maxTasks)} tasks`);
  benefits.push(maxLists === null ? 'Unlimited lists' : `${formatNumber(maxLists)} lists`);
  benefits.push(maxListItems === null ? 'Unlimited list items' : `${formatNumber(maxListItems)} list items`);
  benefits.push(features['attachments.enabled'] === false ? 'No attachment uploads' : `${formatBytes(storageBytes)} account attachment storage`);
  benefits.push(features.ai_assistant === false ? 'No Kora AI' : 'Kora AI included');
  benefits.push(features['integrations.microsoft_todo'] === false ? 'No Microsoft To Do import' : 'Microsoft To Do import (Beta)');
  benefits.push('Due reminders and notifications');
  if (monthlyCredits > 0) {
    benefits.push(`${formatNumber(monthlyCredits)} AI credits per billing period`);
    if (features['usage.ai_credits.rollover'] === true) {
      benefits.push('Unused AI credits roll over');
    }
    benefits.push('Optional AI credit packs');
  }

  return benefits;
}



function formatPlanPrice(plan: BillingPlan) {
  if (typeof plan.unitAmount !== 'number' || !plan.currency) {
    return '';
  }

  if (independent && (!Number.isFinite(plan.unitAmount) || !/^[A-Za-z]{3}$/.test(plan.currency))) return '';

  return new Intl.NumberFormat(undefined, {
    currency: plan.currency.toUpperCase(),
    style: 'currency',
  }).format(plan.unitAmount / 100);
}



function creditPoolDescription(aiCredits: BillingAiCredits | null | undefined, summary: BillingUsageSummary | null) {
  if (aiCredits) {
    const parts = [
      aiCredits.monthlyIncludedAmount > 0 ? `${formatNumber(aiCredits.monthlyIncludedAmount)} included each billing period` : '',
      aiCredits.purchasedRemaining > 0 ? `${formatNumber(aiCredits.purchasedRemaining)} purchased credits available` : '',
    ].filter(Boolean);

    return parts.length > 0 ? parts.join(' + ') + '.' : `${formatNumber(aiCredits.totalRemaining)} credits available.`;
  }

  if (!summary) {
    return 'No credits loaded.';
  }

  const breakdown = summary.breakdown;
  if (!breakdown) {
    return `${formatNumber(summary.remaining)} credits available. Used and reserved credits are already reflected.`;
  }

  const monthly = breakdown.monthlyIncluded?.originalAmount ?? 0;
  const purchased = breakdown.purchasedTopUp?.remainingAmount ?? 0;
  const parts = [
    monthly > 0 ? `${formatNumber(monthly)} included each billing period` : '',
    purchased > 0 ? `${formatNumber(purchased)} purchased credits available` : '',
  ].filter(Boolean);

  return parts.length > 0 ? parts.join(' + ') + '.' : `${formatNumber(summary.remaining)} credits available.`;
}



function formatCurrentPeriodCredits(remaining: number, granted: number) {
  if (granted <= 0) return 'Not yet available';
  return `${formatNumber(remaining)} of ${formatNumber(granted)}`;
}

function formatPurchasedCredits(aiCredits: BillingAiCredits | null | undefined, bucket: { remainingAmount: number; originalAmount: number } | null | undefined) {
  if (aiCredits) {
    return aiCredits.purchasedRemaining <= 0 ? '0 available' : `${formatNumber(aiCredits.purchasedRemaining)} available`;
  }

  if (!bucket || bucket.remainingAmount <= 0) return '0 available';
  return `${formatNumber(bucket.remainingAmount)} available`;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(value));
}



function formatNumber(value: number) {
  if (value >= Number.MAX_SAFE_INTEGER / 2) {
    return 'Unlimited';
  }

  return new Intl.NumberFormat().format(value);
}

function formatCount(value: number, singular: string) {
  return `${formatNumber(value)} ${value === 1 ? singular : `${singular}s`}`;
}



function formatBytes(value: number) {
  if (!Number.isFinite(value) || value <= 0) {
    return '0 B';
  }

  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let size = value;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }

  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: unitIndex === 0 ? 0 : 1 }).format(size)} ${units[unitIndex]}`;
}



function getStorageMeterWidth(percentUsed: number) {
  if (!Number.isFinite(percentUsed) || percentUsed <= 0) {
    return 0;
  }

  return Math.min(100, Math.max(0.75, percentUsed));
}



function checkoutAccessIsReady(
  snapshot: BillingSnapshot,
  checkoutMode?: string | null,
  checkoutKind = 'subscription',
  creditBaseline: CreditCheckoutBaseline | null = null) {
  if (isCreditCheckoutMode(checkoutMode, checkoutKind)) {
    if (!snapshot.aiCredits && !snapshot.usageSummary) {
      return false;
    }

    if (!creditBaseline) {
      return true;
    }

    const remaining = snapshot.aiCredits?.totalRemaining ?? snapshot.usageSummary?.remaining ?? 0;
    return remaining > creditBaseline.remaining ||
      purchasedCreditBalance(snapshot.usageSummary, snapshot.aiCredits) > creditBaseline.purchasedRemaining;
  }

  return hasWorkspaceAccess(snapshot);
}



function isCreditCheckoutMode(checkoutMode?: string | null, checkoutKind = 'subscription') {
  return (checkoutMode ?? checkoutKind) === 'payment' || checkoutKind === 'topup';
}



function isPurchasedCreditGrant(creditGrant: { creditsGranted?: number; grantType?: string | null } | null | undefined) {
  return Boolean(
    creditGrant &&
    creditGrant.creditsGranted &&
    creditGrant.creditsGranted > 0 &&
    creditGrant.grantType === 'purchased_topup',
  );
}

function creditCheckoutSuccessText(creditGrant: { creditsGranted?: number | null } | null | undefined) {
  const creditsGranted = typeof creditGrant?.creditsGranted === 'number' && creditGrant.creditsGranted > 0
    ? creditGrant.creditsGranted
    : null;

  return creditsGranted
    ? `${formatNumber(creditsGranted)} AI credits added.`
    : 'AI credits added.';
}



function purchasedCreditBalance(summary: BillingUsageSummary | null, aiCredits?: BillingAiCredits | null) {
  return aiCredits?.purchasedRemaining ?? summary?.breakdown?.purchasedTopUp?.remainingAmount ?? 0;
}






function withTimeout<T>(promise: Promise<T>, milliseconds: number, message: string) {
  let timeoutId: number | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = window.setTimeout(() => reject(new Error(message)), milliseconds);
  });

  return Promise.race([promise, timeout]).finally(() => {
    if (timeoutId !== undefined) {
      window.clearTimeout(timeoutId);
    }
  });
}



type CreditCheckoutBaseline = {
  purchasedRemaining: number;
  recordedAt: number;
  remaining: number;
};
