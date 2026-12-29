import { independent } from '../../config/env';
import { useAiAvailability } from './useAiAvailability';
import { aiRegionMessage, isAiRegionRejection } from '../../models/aiAvailability';
import { checkoutFulfillmentConfirmed } from '../billing/BillingCheckoutConfirmation';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { isKoraTaskLink, readResultContent } from './koraReadResults';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Drawer,
  IconButton,
  Paper,
  Popover,
  Stack,
  TextField,
  Snackbar,
  Tooltip,
  Typography,
  useMediaQuery,
} from '@mui/material';
import { Bot, CalendarClock, CheckCircle2, ChevronDown, Coins, Copy, Info, Lightbulb, MessageSquare, MessageSquarePlus, RefreshCw, Send, Sparkles, Trash2, UserRound, X } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import type { Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { KanbanApiError, type KanbanApi } from '../../services/kanbanApi';
import type {
  AiChatMessage,
  AiConversationActionDto,
  AiConversationExchangeResult,
  AiConversationMessageDto,
  AiConversationSummaryDto,
  BillingAiCredits,
  BillingPlan,
  BillingUsageQuoteResponse,
  BillingUsageSummary,
  BoardDto,
  ColumnDto,
  TaskDto,
} from '../../models/kanban';
import { useAsyncAction } from '../../App';
import {
  clearPendingStripeCheckout,
  hasHandledStripeCheckoutSession,
  markStripeCheckoutSessionHandled,
  readPendingStripeCheckout,
} from '../billing/billingCheckoutReturn';
import { createClientId } from '../../utils/clientIds';
import { notifyTaskActivityChanged } from './aiActivityEvents';
import { BoundedBoardWindow, type BoardWindowBookmark, type BoardWindowState } from '../shared/BoundedBoardWindow';
import { readAiHistoryBookmark, restoreAiHistoryBookmark } from './aiHistoryViewport';
import { useAiExchangeRecovery } from './useAiExchangeRecovery';
import type { PendingAiExchange } from './aiExchangeRecovery';
import type { AiWorkspaceContextDto } from '../../models/aiWorkspaceContext';
import { PendingConversationActions } from './PendingConversationActions';
import { DestinationPicker } from '../shared/DestinationPicker';
import { useKoraBoardContext } from './useKoraBoardContext';
import './AiPage.css';

type AiPageProps = {
  accountName: string;
  signInLabel: string;
  api: KanbanApi;
  billingState: 'loading' | 'auth_required' | 'disabled' | 'required' | 'active' | 'past_due' | 'unavailable';
  isAiAllowed: boolean;
  boards: BoardDto[];
  columnsByBoard: Map<number, ColumnDto[]>;
  creditTopUpPlans: BillingPlan[];
  checkoutSearch: string;
  onBillingChanged: () => void | Promise<void>;
  onBuyCredits: (planCode?: string) => void;
  onWorkspaceChanged: () => void | Promise<void>;
  onOpenAccount: () => void;
  selectedWorkspaceId: number;
  tasks: TaskDto[];
  usageSummary: BillingUsageSummary | null;
  aiCredits: BillingAiCredits | null;
};

type UiChatMessage = AiChatMessage & {
  createdAt: string;
  id: string;
  chargedCredits?: number | null;
  conversationMessageId?: number;
  isPending?: boolean;
  model?: string | null;
};

export const aiMarkdownComponents: Components = {
  a: ({ children, href, node: _node, ...props }) =>
    href && isKoraTaskLink(href) ? (
      <Link to={href} rel="noreferrer" {...props}>{children}</Link>
    ) : (
      <a href={href} rel="noopener noreferrer" target="_blank" {...props}>{children}</a>
    ),
  blockquote: ({ children }) => <blockquote>{children}</blockquote>,
  code: ({ children, className, ...props }) => (
    <code className={className} {...props}>
      {children}
    </code>
  ),
  h1: ({ children }) => <h3>{children}</h3>,
  h2: ({ children }) => <h3>{children}</h3>,
  h3: ({ children }) => <h4>{children}</h4>,
  li: ({ children }) => <li>{children}</li>,
  ol: ({ children }) => <ol>{children}</ol>,
  p: ({ children }) => <p>{children}</p>,
  pre: ({ children }) => <pre>{children}</pre>,
  strong: ({ children }) => <strong>{children}</strong>,
  table: ({ children }) => (
    <div className="ai-message-table-wrap">
      <table>{children}</table>
    </div>
  ),
  ul: ({ children }) => <ul>{children}</ul>,
};

const promptSuggestions = [
  { icon: <CalendarClock size={16} />, text: 'What is due today?' },
  { icon: <Sparkles size={16} />, text: 'Summarize this board.' },
  { icon: <Lightbulb size={16} />, text: 'Plan my week from my current tasks.' },
  { icon: <CheckCircle2 size={16} />, text: 'Find high-priority work that needs attention.' },
];

type BillingDenied = {
  billingState?: string;
  feature?: string;
  message: string;
} | null;

type PendingReservation = {
  baseline: BillingUsageSummary | null;
  quantity: number | null;
} | null;

// accountName/signInLabel remain accepted props but are not shown here; session identity lives on the Account page.
const aiPlanMessage = independent
  ? 'Your current server plan does not include Kora AI.'
  : 'Kora AI is included with the Personal plan.';

export function AiPage({
  api,
  billingState,
  isAiAllowed,
  creditTopUpPlans,
  checkoutSearch,
  onBillingChanged,
  onBuyCredits,
  onWorkspaceChanged,
  onOpenAccount,
  selectedWorkspaceId,
  usageSummary,
  aiCredits,
}: AiPageProps) {
  const isMobileChatLayout = useMediaQuery('(max-width:900px)');
  const boardContext = useKoraBoardContext(api, selectedWorkspaceId);
  const [conversations, setConversations] = useState<AiConversationSummaryDto[]>([]);
  const historyController = useRef<BoundedBoardWindow<AiConversationSummaryDto> | null>(null);
  const desktopHistoryRef = useRef<HTMLDivElement | null>(null);
  const mobileHistoryRef = useRef<HTMLDivElement | null>(null);
  const historyBookmark = useRef<BoardWindowBookmark | null>(null);
  const historyBeginning = useRef(false);
  const conversationIntent = useRef(0);
  const acknowledgedExchange = useRef<AiConversationExchangeResult | null>(null);
  const conversationReadGeneration = useRef(0);
  const conversationOwner = useRef({ api, workspaceId: selectedWorkspaceId });
  conversationOwner.current = { api, workspaceId: selectedWorkspaceId };
  const messageController = useRef<BoundedBoardWindow<AiConversationMessageDto> | null>(null);
  const [messagePage, setMessagePage] = useState<BoardWindowState<AiConversationMessageDto> | null>(null);
  const messageBookmark = useRef<BoardWindowBookmark | null>(null);
  const receiptBookmark = useRef<BoardWindowBookmark | null>(null);
  const scrollToLatest = useRef(true);
  const [historyPage, setHistoryPage] = useState<BoardWindowState<AiConversationSummaryDto> | null>(null);
  const [selectedConversation, setSelectedConversation] = useState<AiConversationSummaryDto | null>(null);
  const [conversationPendingDelete, setConversationPendingDelete] = useState<AiConversationSummaryDto | null>(null);
  const pendingDeleteTarget = useRef(conversationPendingDelete);
  pendingDeleteTarget.current = conversationPendingDelete;
  const [isDeleteHistoryDialogOpen, setIsDeleteHistoryDialogOpen] = useState(false);
  const [isMobileChatsOpen, setIsMobileChatsOpen] = useState(false);
  const [capabilitiesAnchor, setCapabilitiesAnchor] = useState<HTMLElement | null>(null);
  const [isConversationLoading, setIsConversationLoading] = useState(false);
  const [isDeletingCloudHistory, setIsDeletingCloudHistory] = useState(false);
  const [messages, setMessages] = useState<UiChatMessage[]>([]);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const showPaidCreditControls = billingState === 'active';
  const region = useAiAvailability(api, showPaidCreditControls);
  const [creditPurchaseToast, setCreditPurchaseToast] = useState('');
  const [input, setInput] = useState('');
  const [billingDenied, setBillingDenied] = useState<BillingDenied>(null);
  const [checkoutReturnMessage, setCheckoutReturnMessage] = useState<{ severity: 'info' | 'success' | 'warning'; text: string } | null>(null);
  const [historyDeleteMessage, setHistoryDeleteMessage] = useState<{ severity: 'success' | 'warning'; text: string } | null>(null);
  const [quote, setQuote] = useState<BillingUsageQuoteResponse | null>(null);
  const [quoteKey, setQuoteKey] = useState('');
  const [isQuoting, setIsQuoting] = useState(false);
  const [pendingReservation, setPendingReservation] = useState<PendingReservation>(null);
  const [quoteError, setQuoteError] = useState('');
  const chatLogRef = useRef<HTMLDivElement | null>(null);
  const { isBusy, error, run } = useAsyncAction((exception) => {
    setBillingDenied({
      billingState: exception.billingState,
      feature: exception.feature,
      message: exception.message || 'Upgrade required to use Kora.',
    });
  });

  const selectedBoard = boardContext.board;
  const boardId = selectedBoard?.id;
  const sortedCreditTopUpPlans = useMemo(
    () => [...creditTopUpPlans].sort((left, right) => creditAmount(left) - creditAmount(right)),
    [creditTopUpPlans],
  );
  const defaultCreditTopUpPlan = sortedCreditTopUpPlans[0];
  const hasUnlimitedLocalCredits = billingState === 'disabled';
  const accessReady = showPaidCreditControls || hasUnlimitedLocalCredits;
  const isAiAccessBlocked = showPaidCreditControls && !isAiAllowed;
  const currentQuoteKey = buildQuoteKey(input.trim(), boardId, messages);
  const hasFreshQuote = Boolean(quote && quoteKey === currentQuoteKey);
  const hasStaleQuote = Boolean(quote && quoteKey !== currentQuoteKey);
  const displayUsageSummary = useMemo(
    () => usageSummary && pendingReservation?.quantity
      ? optimisticUsageSummary(usageSummary, pendingReservation)
      : usageSummary,
    [pendingReservation, usageSummary],
  );
  const displayAiCredits = useMemo(
    () => aiCredits && pendingReservation?.quantity
      ? optimisticAiCredits(aiCredits, pendingReservation)
      : aiCredits,
    [aiCredits, pendingReservation],
  );
  const visibleCreditsRemaining = displayAiCredits?.totalRemaining ?? displayUsageSummary?.remaining ?? null;
  const visibleCreditsUsed = displayAiCredits?.used ?? displayUsageSummary?.used ?? 0;
  const visibleCreditsReserved = displayAiCredits?.reserved ?? displayUsageSummary?.reserved ?? 0;
  const isOutOfAiCredits = Boolean(!isAiAccessBlocked && showPaidCreditControls && billingState === 'active' && visibleCreditsRemaining !== null && visibleCreditsRemaining <= 0);
  const noCreditMessage = defaultCreditTopUpPlan
    ? "You're out of AI credits. Buy a credit pack to keep using hosted AI."
    : "You're out of AI credits. Open Account and billing to refresh billing or add credits.";

  useLayoutEffect(() => {
    const container = chatLogRef.current;
    if (scrollToLatest.current && container) {
      container.scrollTop = container.scrollHeight;
      scrollToLatest.current = false;
    } else {
      restoreAiHistoryBookmark(container, 'data-message-id', messageBookmark.current);
    }
    messageBookmark.current = null;
    receiptBookmark.current = null;
  }, [messages]);

  useLayoutEffect(() => {
    const container = isMobileChatLayout ? mobileHistoryRef.current : desktopHistoryRef.current;
    if (historyBeginning.current && container) container.scrollTop = 0;
    else restoreAiHistoryBookmark(container, 'data-conversation-id', historyBookmark.current);
    historyBookmark.current = null;
    historyBeginning.current = false;
  }, [conversations, isMobileChatLayout]);

  useEffect(() => {
    if (!isMobileChatLayout) {
      setIsMobileChatsOpen(false);
    }
  }, [isMobileChatLayout]);

  useEffect(() => {
    let active = true;

    if (!showPaidCreditControls) return;
    const params = new URLSearchParams(checkoutSearch);
    const checkoutState = params.get('checkout');
    const checkoutKind = params.get('kind') || 'subscription';
    const pendingCheckout = readPendingStripeCheckout(api.checkoutOwner);

    if (checkoutState === 'cancel') {
      clearPendingStripeCheckout();
      setCheckoutReturnMessage({ severity: 'info', text: 'Credit purchase was canceled. You can restart it whenever you are ready.' });
      return;
    }

    if (!pendingCheckout || pendingCheckout.checkoutKind !== 'topup') {
      if (checkoutState === 'success') {
        return;
      }
      setCheckoutReturnMessage(null);
      return;
    }

    if (checkoutKind !== 'topup' && checkoutState) {
      return;
    }

    if (hasHandledStripeCheckoutSession(pendingCheckout.requestKey)) {
      clearPendingStripeCheckout(pendingCheckout);
      setCheckoutReturnMessage(null);
      return;
    }

    const finalization = api.finalizeBillingCheckout(pendingCheckout.provider, pendingCheckout.providerSessionId);
    setCheckoutReturnMessage({ severity: 'info', text: 'Confirming your Stripe checkout...' });
    void (async () => {
      let finalResult = null as Awaited<ReturnType<typeof api.finalizeBillingCheckout>> | null;
      try {
        finalResult = await finalization;
        if (!active) {
          return;
        }

        if (checkoutFulfillmentConfirmed(finalResult, 'topup')) {
          const successText = isPurchasedCreditGrant(finalResult.creditGrant)
            ? creditCheckoutSuccessText(finalResult.creditGrant)
            : 'AI credits added.';
          markStripeCheckoutSessionHandled(pendingCheckout.requestKey);
          clearPendingStripeCheckout(pendingCheckout);
          setCheckoutReturnMessage(null);
          setCreditPurchaseToast(successText);
          try {
            await onBillingChanged();
          } catch {
            // A temporary billing refresh issue should not undo a successful finalized top-up.
          }
          return;
        }

        if (active) {
          setCheckoutReturnMessage({
            severity: 'warning',
            text: finalResult?.message || 'Purchase confirmation is pending. Refresh credits to check access, or reload this page to check the purchase again.',
          });
        }
      } catch (exception) {
        if (active) {
          setCheckoutReturnMessage({
            severity: 'warning',
            text: exception instanceof Error ? exception.message : 'Still waiting for Stripe. Refresh credits in a moment.',
          });
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [api, checkoutSearch, onBillingChanged, showPaidCreditControls]);

  useEffect(() => {
    conversationReadGeneration.current += 1;
    setHistoryPage(null);
    setConversations([]);
    setMessages([]);
    messageBookmark.current = null;
    receiptBookmark.current = null;
    historyBookmark.current = null;
    scrollToLatest.current = true;
    acknowledgedExchange.current = null;
    messageController.current?.dispose();
    messageController.current = null;
    setMessagePage(null);
    setSelectedConversation(null);
    setIsConversationLoading(false);
    setIsDeletingCloudHistory(false);
    setHistoryDeleteMessage(null);
    setConversationPendingDelete(null);
    setIsDeleteHistoryDialogOpen(false);
    if (selectedWorkspaceId <= 0) {
      return;
    }
    const controller = new BoundedBoardWindow(
      (request, signal) => api.getAiConversationsPage(selectedWorkspaceId, request.cursor, signal,
        request.anchorId, request.beforeId, true),
      () => readAiHistoryBookmark(mobileHistoryRef.current, 'data-conversation-id')
        ?? readAiHistoryBookmark(desktopHistoryRef.current, 'data-conversation-id'),
      (state, bookmark, beginning) => {
        if (conversationOwner.current.api !== api || conversationOwner.current.workspaceId !== selectedWorkspaceId) return;
        setHistoryPage(state);
        if (!state.loading) {
          historyBookmark.current = bookmark;
          historyBeginning.current = Boolean(beginning);
          setConversations(state.items);
        }
      },
      300,
    );
    historyController.current = controller;
    void controller.refresh();
    return () => {
      conversationReadGeneration.current += 1;
      messageController.current?.dispose();
      controller.dispose();
      if (historyController.current === controller) historyController.current = null;
    };
  }, [api, selectedWorkspaceId]);

  const upsertConversationSummary = (summary: AiConversationSummaryDto) => {
    // Selection is independent of the retained history interval. A mutation can
    // change its ordering key; one newest page replaces that interval safely.
    setSelectedConversation(summary);
    void historyController.current?.beginning();
  };

  const loadConversation = async (conversation: AiConversationSummaryDto) => {
    if (conversationOwner.current.api !== api || conversationOwner.current.workspaceId !== selectedWorkspaceId
      || conversation.workspaceId !== selectedWorkspaceId) return;
    conversationIntent.current++;
    const keepAcknowledgedMessages = selectedConversation?.id === conversation.id;
    const generation = ++conversationReadGeneration.current;
    messageController.current?.dispose();
    if (!keepAcknowledgedMessages) setMessages([]);
    messageBookmark.current = null;
    scrollToLatest.current = true;
    setMessagePage(null);
    setSelectedConversation(conversation);
    setQuote(null);
    setQuoteKey('');
    setQuoteError('');
    setBillingDenied(null);
    const controller = createMessageWindow(conversation.id, generation, keepAcknowledgedMessages);
    messageController.current = controller;
    const receipt = acknowledgedExchange.current;
    if (receipt?.conversation.id === conversation.id) {
      scrollToLatest.current = true;
      controller.updateRetainedItems([receipt.assistantMessage, receipt.userMessage], null);
    }
    await controller.refresh();
  };

  const createMessageWindow = (conversationId: number, generation: number, keepAcknowledgedMessages = false) =>
    new BoundedBoardWindow(
      (request, signal) => api.getAiConversationMessagesPage(conversationId, selectedWorkspaceId, request.cursor, signal,
        request.anchorId, request.beforeId, true),
      () => receiptBookmark.current ?? readAiHistoryBookmark(chatLogRef.current, 'data-message-id'),
      (state, bookmark, beginning) => {
        if (generation !== conversationReadGeneration.current || conversationOwner.current.api !== api
          || conversationOwner.current.workspaceId !== selectedWorkspaceId) return;
        setMessagePage(state);
        setIsConversationLoading(state.loading && !state.loaded);
        if (!state.loading) {
          if (keepAcknowledgedMessages && state.error && !state.accessDenied) return;
          messageBookmark.current = bookmark;
          if (beginning) scrollToLatest.current = true;
          setMessages(toUiMessageRows(state.items));
        }
      },
      300,
    );

  const renderedHistoryWindow = historyController.current;
  const renderedMessageWindow = messageController.current;
  const loadOlderMessages = () => {
    if (renderedMessageWindow !== messageController.current) return;
    if (messagePage?.refreshRequired) void messageController.current?.refresh();
    else void messageController.current?.loadMore();
  };

  const admittedConversationIntent = conversationIntent.current;
  const exchangeRecovery = useAiExchangeRecovery(api, selectedWorkspaceId, async result => {
    acknowledgedExchange.current = result;
    // A completed request does not navigate over a newer selection intent.
    if (admittedConversationIntent === conversationIntent.current
      && (!selectedConversation || selectedConversation.id === result.conversation.id)) {
      messageController.current?.dispose();
      const controller = createMessageWindow(result.conversation.id, conversationReadGeneration.current);
      messageController.current = controller;
      upsertConversationSummary(result.conversation);
      receiptBookmark.current = { id: result.assistantMessage.id, offset: 0 };
      scrollToLatest.current = true;
      controller.updateRetainedItems([result.assistantMessage, result.userMessage], null);
      await controller.beginning();
    }
    await onBillingChanged();
  });
  const canStartAiRequest = accessReady && region.available && !isAiAccessBlocked && !isBusy && !isOutOfAiCredits && !boardContext.loading
    && exchangeRecovery.ready && !exchangeRecovery.pending;
  const canSendCurrentInput = canStartAiRequest && Boolean(input.trim());

  const applyExchangeResult = (result: AiConversationExchangeResult) => {
    acknowledgedExchange.current = result;
    upsertConversationSummary(result.conversation);
    messageController.current?.dispose();
    const controller = createMessageWindow(result.conversation.id, conversationReadGeneration.current);
    messageController.current = controller;
    receiptBookmark.current = { id: result.assistantMessage.id, offset: 0 };
    scrollToLatest.current = true;
    // A send returns to newest. Never splice a receipt into a disconnected
    // middle interval; preserve the known pair even if the follow-up read fails.
    controller.updateRetainedItems([result.assistantMessage, result.userMessage], null);
    void controller.beginning();
  };

  const ensureConversation = async (firstPrompt?: string) => {
    if (conversationOwner.current.api !== api || conversationOwner.current.workspaceId !== selectedWorkspaceId) {
      throw new Error('The selected workspace changed.');
    }
    const owner = conversationOwner.current;
    if (selectedConversation) {
      return selectedConversation;
    }

    const detail = await api.createAiConversation({
      boardId: boardId ?? null,
      title: firstPrompt ? titleFromPrompt(firstPrompt) : null,
    }, selectedWorkspaceId);
    if (owner.api !== conversationOwner.current.api || owner.workspaceId !== conversationOwner.current.workspaceId) {
      throw new Error('The selected workspace changed.');
    }
    upsertConversationSummary(detail);
    messageController.current = createMessageWindow(detail.id, conversationReadGeneration.current);
    return detail;
  };

  const startNewConversation = async () => {
    if (conversationOwner.current.api !== api || conversationOwner.current.workspaceId !== selectedWorkspaceId) return;
    conversationIntent.current++;
    const owner = conversationOwner.current;
    const generation = ++conversationReadGeneration.current;
    messageController.current?.dispose();
    messageController.current = null;
    setMessagePage(null);
    const detail = await api.createAiConversation({ boardId: boardId ?? null }, selectedWorkspaceId);
    if (generation !== conversationReadGeneration.current || owner.api !== conversationOwner.current.api
      || owner.workspaceId !== conversationOwner.current.workspaceId) return;
    upsertConversationSummary(detail);
    messageController.current = createMessageWindow(detail.id, generation);
    setMessages([]);
    setInput('');
    setQuote(null);
    setQuoteKey('');
    setQuoteError('');
    setBillingDenied(null);
  };

  const deleteConversation = async (conversation: AiConversationSummaryDto) => {
    if (conversationOwner.current.api !== api || conversationOwner.current.workspaceId !== selectedWorkspaceId
      || conversation.workspaceId !== selectedWorkspaceId) return;
    const owner = conversationOwner.current;
    const admittedIntent = conversationIntent.current;
    await api.deleteAiConversation(conversation.id, selectedWorkspaceId);
    if (owner.api !== conversationOwner.current.api || owner.workspaceId !== conversationOwner.current.workspaceId) return;
    const history = historyController.current;
    const snapshot = history?.snapshot();
    if (snapshot) history?.updateRetainedItems(snapshot.items.filter(item => item.id !== conversation.id),
      snapshot.totalCount === null ? null : Math.max(0, snapshot.totalCount - 1));
    if (acknowledgedExchange.current?.conversation.id === conversation.id) acknowledgedExchange.current = null;
    if (admittedIntent === conversationIntent.current && selectedConversation?.id === conversation.id) {
      conversationReadGeneration.current += 1;
      conversationIntent.current++;
      messageController.current?.dispose();
      setMessagePage(null);
      setSelectedConversation(null);
      setMessages([]);
      setQuote(null);
      setQuoteKey('');
    }
    await history?.beginning();
  };

  const confirmDeleteConversation = async () => {
    if (!conversationPendingDelete || pendingDeleteTarget.current !== conversationPendingDelete
      || conversationOwner.current.api !== api || conversationOwner.current.workspaceId !== selectedWorkspaceId) {
      return;
    }

    const target = conversationPendingDelete;
    setConversationPendingDelete(null);
    await deleteConversation(target);
  };

  const dismissDeleteConversation = () => {
    if (pendingDeleteTarget.current !== conversationPendingDelete
      || conversationOwner.current.api !== api || conversationOwner.current.workspaceId !== selectedWorkspaceId) return;
    setConversationPendingDelete(null);
  };

  const confirmDeleteCloudHistory = async () => {
    if (conversationOwner.current.api !== api || conversationOwner.current.workspaceId !== selectedWorkspaceId) return;
    const owner = conversationOwner.current;
    const isCurrent = () => owner.api === conversationOwner.current.api && owner.workspaceId === conversationOwner.current.workspaceId;
    setIsDeletingCloudHistory(true);
    setHistoryDeleteMessage(null);
    try {
      await api.deleteAllAiConversations();
      if (!isCurrent()) return;
      conversationReadGeneration.current += 1;
      conversationIntent.current++;
      acknowledgedExchange.current = null;
      messageController.current?.dispose();
      messageController.current = null;
      setMessagePage(null);
      setConversations([]);
      setSelectedConversation(null);
      setMessages([]);
      setQuote(null);
      setQuoteKey('');
      setHistoryDeleteMessage({ severity: 'success', text: 'Stored Kora conversation history was deleted.' });
      setIsDeleteHistoryDialogOpen(false);
      historyController.current?.updateRetainedItems([], 0);
      await historyController.current?.beginning();
    } catch (exception) {
      if (!isCurrent()) return;
      setHistoryDeleteMessage({
        severity: 'warning',
        text: exception instanceof Error ? exception.message : 'Could not delete Kora conversation history.',
      });
    } finally {
      if (isCurrent()) setIsDeletingCloudHistory(false);
    }
  };

  const copyAssistantMessage = async (message: UiChatMessage) => {
    if (!message.content.trim()) {
      return;
    }

    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedMessageId(message.id);
      window.setTimeout(() => {
        setCopiedMessageId((current) => current === message.id ? null : current);
      }, 1400);
    } catch {
      setQuoteError('Could not copy the response.');
    }
  };

  const requestQuote = async (content: string, baseMessages = messages) => {
    const generation = conversationReadGeneration.current;
    const trimmed = content.trim();
    const nextQuoteKey = buildQuoteKey(trimmed, boardId, baseMessages);
    const [context, workspaceContext] = await Promise.all([
      selectedConversation
        ? api.getAiConversationQuoteContext(selectedConversation.id, selectedWorkspaceId)
        : Promise.resolve(toApiMessages(baseMessages)),
      api.getAiWorkspaceContext(selectedWorkspaceId, boardId),
    ]);
    if (generation !== conversationReadGeneration.current) throw new Error('The selected conversation changed. Please try again.');
    const response = await api.quoteAiChatUsage(
      [buildWorkspaceContextMessage(boardId, workspaceContext), ...context, { content: trimmed, role: 'user' }],
      boardId,
    );
    if (generation !== conversationReadGeneration.current) throw new Error('The selected conversation changed. Please try again.');
    setQuote(response);
    setQuoteKey(nextQuoteKey);
    return { quote: response, quoteKey: nextQuoteKey };
  };

  const send = (content = input) =>
    run(async () => {
      const owner = conversationOwner.current;
      const isCurrent = () => owner.api === conversationOwner.current.api && owner.workspaceId === conversationOwner.current.workspaceId;
      const trimmed = content.trim();
      if (!accessReady || !trimmed || boardContext.loading || exchangeRecovery.pending || !exchangeRecovery.ready) {
        return;
      }
      const availability = await region.refresh();
      if (!isCurrent()) return;
      if (!availability.available) throw new Error(aiRegionMessage(availability.reason, showPaidCreditControls));
      const boundedExchange = await api.supportsAiExchanges();
      if (!isCurrent()) return;
      if (!boundedExchange) throw new Error('Incremental Kora requests are unavailable. Retry after the server update.');

      if (isAiAccessBlocked) {
        setBillingDenied({
          billingState: 'limited',
          feature: 'ai_assistant',
          message: aiPlanMessage,
        });
        return;
      }

      if (isOutOfAiCredits && !hasUnlimitedLocalCredits) {
        setBillingDenied({
          billingState: 'limited',
          feature: 'ai_credits',
          message: noCreditMessage,
        });
        return;
      }

      let activeQuote = showPaidCreditControls && quote?.allowed && quoteKey === buildQuoteKey(trimmed, boardId, messages)
        ? quote
        : null;

      if (!activeQuote && !hasUnlimitedLocalCredits) {
        setIsQuoting(true);
        setQuoteError('');
        try {
          const result = await requestQuote(trimmed);
          activeQuote = result.quote.allowed ? result.quote : null;
          if (!result.quote.allowed) {
            setBillingDenied({
              billingState: 'limited',
              feature: 'ai_credits',
              message: `You're short ${result.quote.insufficientQuantity} AI credits for this message.`,
            });
            return;
          }
        } catch (exception) {
          if (exception instanceof KanbanApiError && exception.status === 402) {
            setBillingDenied({
              billingState: exception.billingState,
              feature: exception.feature,
              message: exception.message,
            });
            return;
          }

          setQuoteError(exception instanceof Error ? exception.message : 'Unable to estimate credits before sending.');
        } finally {
          setIsQuoting(false);
        }
      }

      if (!isCurrent()) return;
      const workspaceContext = await api.getAiWorkspaceContext(selectedWorkspaceId, boardId);
      if (!isCurrent()) return;
      const userMessage = createMessage('user', trimmed);
      const pendingAssistantMessage = createMessage('assistant', 'Thinking through the board...', { isPending: true });
      const requestMessages = [...messages, userMessage];
      const nextMessages = [...requestMessages, pendingAssistantMessage];
      const pendingQuantity = activeQuote?.estimatedQuantity ?? null;
      scrollToLatest.current = true;
      setMessages(nextMessages);
      setInput('');
      setQuote(null);
      setQuoteKey('');
      setQuoteError('');
      setBillingDenied(null);
      setPendingReservation(hasUnlimitedLocalCredits ? null : { baseline: usageSummary, quantity: pendingQuantity });

      let retained: PendingAiExchange | null = null;
      try {
        const conversation = await ensureConversation(trimmed);
        if (!isCurrent()) return;
        const clientMessageId = createClientId('ai-client-message');
        const request = {
          boardId: boardId ?? null,
          clientMessageId,
          content: trimmed,
          contextMessages: [buildWorkspaceContextMessage(boardId, workspaceContext)],
        };
        retained = { conversationId: conversation.id, clientMessageId, retryAt: 0 };
        exchangeRecovery.retain(retained);
        const response = await api.sendAiExchange(conversation.id, request, selectedWorkspaceId);
        if (!isCurrent()) return;
        applyExchangeResult(response);
        exchangeRecovery.clear();
        retained = null;
        const autoActions = response.assistantMessage.actions.filter((action) => action.isAutoApplied && action.status === 'pending');
        if (autoActions.length) {
          await executeAutoConversationActions(response.conversation.id, autoActions);
          if (!isCurrent()) return;
          await loadConversation(response.conversation);
        }
      } catch (exception) {
        if (!isCurrent()) return;
        if (exception instanceof KanbanApiError && isAiRegionRejection(exception.status, exception.code)) {
          // A later action denial must not erase an already-completed conversation exchange.
          if (retained) {
            exchangeRecovery.clear();
            retained = null;
            setInput(current => current || trimmed);
            setMessages(current => current.filter(item => item.id !== userMessage.id && item.id !== pendingAssistantMessage.id));
          }
          void region.refresh();
          throw new Error(aiRegionMessage(exception.code ?? null, showPaidCreditControls));
        }
        if (retained) {
          setMessages(current => current.map(item => item.id === pendingAssistantMessage.id
            ? { ...item, isPending: false, content: 'The saved request is awaiting confirmation. Use Check request status; do not send it again.' } : item));
          await exchangeRecovery.check(retained);
          return;
        }
        const message = exception instanceof Error ? cleanAiError(exception.message) : 'Kora could not complete that request. Please try again.';
        setMessages((current) => current.map((item) => (
          item.id === pendingAssistantMessage.id
            ? { ...item, content: message, isPending: false }
            : item
        )));
        throw exception;
      } finally {
        if (!isCurrent()) return;
        try {
          await onBillingChanged();
        } finally {
          setPendingReservation(null);
        }
      }
    });

  const estimate = async () => {
    if (boardContext.loading) return;
    const trimmed = input.trim();
    if (isAiAccessBlocked) {
      setBillingDenied({
        billingState: 'limited',
        feature: 'ai_assistant',
        message: aiPlanMessage,
      });
      setQuote(null);
      setQuoteKey('');
      return;
    }

    if (!trimmed) {
      setQuoteError('Enter a message to estimate credits.');
      setQuote(null);
      setQuoteKey('');
      return;
    }

    setIsQuoting(true);
    setQuoteError('');
    setBillingDenied(null);
    try {
      await requestQuote(trimmed);
    } catch (exception) {
      setQuote(null);
      setQuoteKey('');
      if (exception instanceof KanbanApiError && exception.status === 402) {
        setBillingDenied({
          billingState: exception.billingState,
          feature: exception.feature,
          message: exception.message,
        });
      } else {
        setQuoteError(exception instanceof Error ? exception.message : 'Unable to estimate credits.');
      }
    } finally {
      setIsQuoting(false);
    }
  };

  const clearConversation = () => {
    void startNewConversation();
  };

  const executeAutoConversationActions = async (conversationId: number, actions: AiConversationActionDto[]) => {
    let shouldRefreshWorkspace = false;
    const results = await Promise.all(actions.map(async (action) => {
      try {
        const response = await api.executeAiConversationAction(conversationId, action.id, selectedWorkspaceId);
        const result = response.result;
        if (result.success) {
          shouldRefreshWorkspace = true;
          if (isActivityAction(action)) {
            notifyTaskActivityChanged(getActionTaskId(action));
          }
        }

        return result.success
          ? result.content || 'Kora updated your board.'
          : `Could not complete Kora action: ${result.content || 'Action could not be completed.'}`;
      } catch (exception) {
        return `Could not complete Kora action: ${exception instanceof Error ? exception.message : 'Action could not be completed.'}`;
      }
    }));

    if (shouldRefreshWorkspace) {
      await onWorkspaceChanged();
    }

    return results.filter(Boolean).join('\n') || 'Kora updated your board.';
  };

  const renderConversationHistory = (isMobile = false) => (
    <Box className="ai-conversations-card">
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
        <Typography variant="h2">Chats</Typography>
        <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
          <Button
            disabled={isBusy || isConversationLoading}
            onClick={() => {
              setIsMobileChatsOpen(false);
              void startNewConversation();
            }}
            size="small"
            startIcon={<MessageSquarePlus size={14} />}
            variant="outlined"
          >
            New
          </Button>
          {isMobile && (
            <IconButton aria-label="Close chats" onClick={() => setIsMobileChatsOpen(false)} size="small">
              <X size={18} />
            </IconButton>
          )}
        </Stack>
      </Stack>
      {(isConversationLoading || historyPage?.loading) && conversations.length === 0 ? (
        <Typography color="text.secondary" variant="body2">Loading chats...</Typography>
      ) : conversations.length === 0 && historyPage?.loaded && !historyPage.error ? (
        <Box className="ai-conversations-empty">
          <MessageSquare aria-hidden="true" size={22} />
          <Typography color="text.secondary" variant="body2">No saved chats yet.</Typography>
          <Typography color="text.secondary" variant="caption">Your conversations will appear here.</Typography>
        </Box>
      ) : (
        <div className="ai-conversation-list" aria-label="Kora conversation history"
          ref={isMobile ? mobileHistoryRef : desktopHistoryRef}>
          {conversations.map((conversation) => (
            <div className={`ai-conversation-row${selectedConversation?.id === conversation.id ? ' selected' : ''}`}
              data-conversation-id={conversation.id} key={conversation.id}>
              <button
                aria-current={selectedConversation?.id === conversation.id ? 'true' : undefined}
                disabled={isBusy}
                onClick={() => {
                  if (renderedHistoryWindow !== historyController.current
                    || conversationOwner.current.api !== api || conversationOwner.current.workspaceId !== selectedWorkspaceId) return;
                  setIsMobileChatsOpen(false);
                  void loadConversation(conversation);
                }}
                type="button"
              >
                <span title={conversation.title || undefined}>{conversation.title || 'Untitled chat'}</span>
                <small>{formatConversationDate(conversation.lastMessageAt || conversation.updatedAt)}</small>
              </button>
              <button
                aria-label={`Delete ${conversation.title || 'chat'}`}
                disabled={isBusy}
                onClick={() => {
                  if (renderedHistoryWindow !== historyController.current
                    || conversationOwner.current.api !== api || conversationOwner.current.workspaceId !== selectedWorkspaceId) return;
                  setConversationPendingDelete(conversation);
                }}
                type="button"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
      {historyPage?.error && <Alert severity="warning">{historyPage.error}</Alert>}
      {historyPage?.hasPrevious && <Button disabled={historyPage.loading || isBusy}
        onClick={() => {
          if (renderedHistoryWindow === historyController.current) void renderedHistoryWindow?.loadPrevious();
        }}>Load newer chats</Button>}
      {(historyPage?.hasMore || historyPage?.error) && (
        <Button
          disabled={historyPage.loading || isBusy}
          onClick={() => {
            const controller = renderedHistoryWindow;
            if (controller !== historyController.current) return;
            if (historyPage.refreshRequired || !historyPage.loaded) void controller?.refresh();
            else void controller?.loadMore();
          }}
          aria-label={historyPage.refreshRequired ? 'Refresh chat history' : 'Load more chats'}
        >
          {historyPage.loading ? 'Loading chats…' : historyPage.refreshRequired ? 'Refresh chats' : historyPage.error ? 'Try again' : 'Load more chats'}
        </Button>
      )}
    </Box>
  );

  return (
    <div className="ai-page">
      <Paper elevation={0} className="ai-topbar">
        <Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: 'center' }}>
          <Box className="ai-heading" sx={{ minWidth: 0 }}>
            <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
              <Typography variant="h1">Kora</Typography>
              <Tooltip title="What can Kora do?">
                <IconButton
                  aria-expanded={Boolean(capabilitiesAnchor)}
                  aria-haspopup="dialog"
                  aria-label="What can Kora do?"
                  className="ai-capabilities-button"
                  onClick={(event) => setCapabilitiesAnchor(event.currentTarget)}
                  size="small"
                >
                  <Info size={16} />
                </IconButton>
              </Tooltip>
            </Stack>
            <Typography color="text.secondary" variant="body2">
              {selectedBoard ? `Focused on ${selectedBoard.name}` : 'Ask across your Kanban workspace'}
            </Typography>
          </Box>
          <Stack className="ai-board-picker" spacing={0.5}>
            <Box className="ai-context-control">
              <DestinationPicker label="Context" selected={selectedBoard} load={boardContext.load}
                disabled={isBusy || boardContext.loading || !selectedWorkspaceId} emptyLabel="All boards"
                onClear={() => void boardContext.select(null)} onSelect={value => void boardContext.select(value)} />
              <ChevronDown aria-hidden="true" size={16} />
            </Box>
            {boardContext.loading && <Typography role="status" variant="caption">Checking board context...</Typography>}
            {boardContext.error && <Alert severity="warning">{boardContext.error} Your context and draft are unchanged.</Alert>}
          </Stack>
          <Stack className="ai-header-actions" direction="row" spacing={1} useFlexGap>
            <Button
              aria-controls="ai-mobile-chat-history"
              aria-expanded={isMobileChatsOpen}
              className="ai-mobile-chats-button"
              onClick={() => setIsMobileChatsOpen(true)}
              startIcon={<MessageSquare size={16} />}
              variant="outlined"
            >
              Chats
            </Button>
            <Button disabled={isBusy || isConversationLoading} onClick={clearConversation} startIcon={<MessageSquarePlus size={16} />} variant="outlined">
              New chat
            </Button>
          </Stack>
        </Stack>
        <Popover
          anchorEl={capabilitiesAnchor}
          anchorOrigin={{ horizontal: 'left', vertical: 'bottom' }}
          className="ai-capabilities-popover"
          onClose={() => setCapabilitiesAnchor(null)}
          open={Boolean(capabilitiesAnchor)}
          slotProps={{ paper: { role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'ai-capabilities-title' } }}
          transformOrigin={{ horizontal: 'left', vertical: 'top' }}
        >
          <Box className="ai-capabilities-content">
            <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
              <Typography id="ai-capabilities-title" variant="h2">What can Kora do?</Typography>
              <IconButton aria-label="Close Kora help" onClick={() => setCapabilitiesAnchor(null)} size="small">
                <X size={18} />
              </IconButton>
            </Stack>
            <CapabilityGroup title="Understand work" items={['Summarize boards', 'Find due work', 'Find high-priority tasks', 'Plan next steps']} />
            <CapabilityGroup title="Update tasks" items={['Create tasks', 'Move tasks', 'Archive tasks', 'Add checklist steps', 'Mark steps complete']} />
            <CapabilityGroup title="Activity" items={['Post task activity updates as Kora (AI)', 'Delete activity updates when the target entry is clear']} />
            <CapabilityGroup title="Context" items={['Use All boards or a specific board as the working context']} />
            <Typography className="ai-capabilities-note" color="text.secondary" variant="body2">
              Kora can only work with tasks and activity it can identify from the current workspace context. If something is unclear, it will ask a follow-up question.
            </Typography>
          </Box>
        </Popover>
      </Paper>

      <section className="ai-chat-shell">
        <aside className="ai-side-panel">
          {renderConversationHistory()}
          {showPaidCreditControls && <Box className="ai-credits-card">
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
              <Typography variant="subtitle2">AI credits</Typography>
              <Button disabled={isBusy || isQuoting} onClick={() => void onBillingChanged()} size="small" startIcon={<RefreshCw size={14} />} variant="text">
                Refresh
              </Button>
            </Stack>
            <div className="ai-credit-meter">
              <strong>{hasUnlimitedLocalCredits ? 'Open' : visibleCreditsRemaining !== null ? creditBalanceLabel(visibleCreditsRemaining) : 'n/a'}</strong>
              <span>{hasUnlimitedLocalCredits ? 'Billing disabled' : 'Credits remaining'}</span>
            </div>
            {(displayAiCredits || displayUsageSummary) && !hasUnlimitedLocalCredits && (
              <div className="ai-credit-stats">
                <span>Used {formatNumber(visibleCreditsUsed)}</span>
                <span>
                  Reserved {formatNumber(visibleCreditsReserved)}
                  {pendingReservation?.quantity ? <em>Pending hold</em> : null}
                  {pendingReservation && pendingReservation.quantity === null ? <em>Reserving credits...</em> : null}
                </span>
                {region.available && <span>{sortedCreditTopUpPlans.length ? (lowCredits(displayAiCredits, displayUsageSummary) ? 'Low balance' : 'Top up any time') : 'Credit packs unavailable'}</span>}
              </div>
            )}
            {region.available && isAiAccessBlocked && (
              <Typography className="ai-credit-locked-note" color="text.secondary" variant="caption">
                Credits can be used once Kora is included in your plan.
              </Typography>
            )}
            {region.available && <div className="ai-credit-pack-actions" aria-label="AI credit top-up options">
              {sortedCreditTopUpPlans.map((plan) => (
                <Button
                  disabled={!region.available || billingState !== 'active' || !isAiAllowed || isBusy || isQuoting}
                  key={plan.planCode}
                  onClick={() => void run(async () => {
                    const availability = await region.refresh();
                    if (!availability.available) throw new Error(aiRegionMessage(availability.reason, showPaidCreditControls));
                    onBuyCredits(plan.planCode);
                  })}
                  startIcon={<Coins size={16} />}
                  variant={lowCredits(displayAiCredits, displayUsageSummary) ? 'contained' : 'outlined'}
                >
                  {formatCreditPackLabel(plan)}
                </Button>
              ))}
            </div>}
            {region.available && sortedCreditTopUpPlans.length === 0 && billingState === 'active' && !hasUnlimitedLocalCredits && (
              <Typography className="ai-credit-setup-hint" color="text.secondary" variant="caption">
                Credit packs are not available yet. Please check back later.
              </Typography>
            )}
          </Box>}
        </aside>

        <Paper elevation={0} className="ai-chat-panel">
          <div className="ai-status-stack">
            {region.message && (
              <Alert severity="info" action={<Button color="inherit" size="small" onClick={() => void region.refresh()}>Check again</Button>}>
                {region.message}
              </Alert>
            )}
            {showPaidCreditControls && checkoutReturnMessage && (
              <Alert severity={checkoutReturnMessage.severity}>
                {checkoutReturnMessage.text}
              </Alert>
            )}
            {isAiAccessBlocked && (
              <Stack spacing={1}>
                {region.available && <BillingDeniedBanner
                  denied={{ billingState: 'limited', feature: 'ai_assistant', message: aiPlanMessage }}
                  hasCreditPack={false}
                  onBuyCredits={() => undefined}
                  onOpenAccount={onOpenAccount}
                />}
                <Box className="ai-history-note">
                  <Typography color="text.secondary" variant="body2">
                    {independent ? 'You can still delete stored conversation history.' : 'You can delete stored cloud Kora conversation history without resubscribing.'}
                  </Typography>
                  <Button onClick={() => setIsDeleteHistoryDialogOpen(true)} size="small" variant="text">
                    Delete history
                  </Button>
                </Box>
              </Stack>
            )}
            {historyDeleteMessage && (
              <Alert severity={historyDeleteMessage.severity}>
                {historyDeleteMessage.text}
              </Alert>
            )}
            {region.available && billingDenied && hasUnlimitedLocalCredits && (
              <Alert severity="info">This action is unavailable. Check your server settings or contact your administrator.</Alert>
            )}
            {region.available && billingDenied && showPaidCreditControls && (
              <BillingDeniedBanner
                denied={billingDenied}
                hasCreditPack={Boolean(defaultCreditTopUpPlan)}
                onBuyCredits={() => onBuyCredits(defaultCreditTopUpPlan?.planCode)}
                onOpenAccount={onOpenAccount}
              />
            )}
            {region.available && isOutOfAiCredits && !billingDenied && (
              <BillingDeniedBanner
                denied={{ billingState: 'limited', feature: 'ai_credits', message: noCreditMessage }}
                hasCreditPack={Boolean(defaultCreditTopUpPlan)}
                onBuyCredits={() => onBuyCredits(defaultCreditTopUpPlan?.planCode)}
                onOpenAccount={onOpenAccount}
              />
            )}
            {error && (
              <Alert severity="error">
                {cleanAiError(error)}
              </Alert>
            )}
            {exchangeRecovery.notice && <Alert severity="warning">
              {exchangeRecovery.notice}
              {exchangeRecovery.pending && <Stack direction="row" spacing={1} sx={{ mt: 1, flexWrap: 'wrap' }}>
                <Button disabled={exchangeRecovery.busy || exchangeRecovery.retrySeconds > 0}
                  onClick={() => void exchangeRecovery.check()}>
                  {exchangeRecovery.busy ? 'Checking request…' : exchangeRecovery.retrySeconds > 0
                    ? `Check request status (${exchangeRecovery.retrySeconds}s)` : 'Check request status'}
                </Button>
                <Button disabled={exchangeRecovery.busy} onClick={() => {
                  if (window.confirm('Stop checking this saved request? This does not cancel it. Check the conversation before sending another request.')) exchangeRecovery.clear();
                }}>Stop checking</Button>
              </Stack>}
            </Alert>}
            {showPaidCreditControls && quoteError && (
              <Alert severity="warning">
                {quoteError}
              </Alert>
            )}
            {quote && showPaidCreditControls && (
              <QuotePanel
                currentBalance={visibleCreditsRemaining ?? quote.availableQuantity}
                isStale={hasStaleQuote}
                quote={quote}
              />
            )}
          </div>

          <div aria-label="Kora conversation" className="ai-chat-log" ref={chatLogRef} role="region" tabIndex={messages.length ? 0 : undefined}>
            {selectedConversation && selectedWorkspaceId && <PendingConversationActions key={`${selectedWorkspaceId}:${selectedConversation.id}`}
              api={api} workspaceId={selectedWorkspaceId} conversationId={selectedConversation.id} disabled={isBusy || isConversationLoading || exchangeRecovery.busy}
              onApplied={async action => {
                if (isActivityAction(action)) notifyTaskActivityChanged(getActionTaskId(action));
                await onWorkspaceChanged();
              }} />}
            {messagePage?.error && <Alert severity="warning">{messagePage.error}</Alert>}
            {(messagePage?.hasMore || messagePage?.refreshRequired || messagePage?.error) && <Button disabled={isBusy || messagePage.loading} onClick={loadOlderMessages}>
              {messagePage.loading ? 'Loading messages…' : messagePage.refreshRequired ? 'Refresh messages' : messagePage.error ? 'Retry messages' : 'Load older messages'}
            </Button>}
            {isConversationLoading && messages.length === 0 && <Typography role="status" variant="body2">Loading chat…</Typography>}
            {messages.length === 0 && !messagePage?.error && !isConversationLoading ? (
              <div className="ai-empty-chat">
                <Box className="ai-welcome-title">
                  <Avatar className="ai-empty-avatar">
                    <Sparkles size={28} />
                  </Avatar>
                  <Typography variant="h2">What should we plan?</Typography>
                </Box>
                <Typography color="text.secondary" variant="body2">
                  Ask about due work, overloaded columns, next steps, or let Kora draft board changes for review.
                </Typography>
                {canStartAiRequest && <Typography color="text.secondary" variant="caption">Choose a prompt to send it now.</Typography>}
                <Box aria-label="Send a prompt" className={`ai-empty-prompts${canStartAiRequest ? '' : ' blocked'}`} role="group">
                  {promptSuggestions.map((suggestion) => (
                    <Chip clickable disabled={!canStartAiRequest} icon={suggestion.icon} key={suggestion.text}
                      label={suggestion.text} onClick={() => send(suggestion.text)} variant="outlined" />
                  ))}
                </Box>
              </div>
            ) : (
              messages.map((message) => (
                <ChatBubble
                  key={message.id}
                  message={message}
                  showCredits={showPaidCreditControls}
                  copied={copiedMessageId === message.id}
                  onCopy={() => { void copyAssistantMessage(message); }}
                />
              ))
            )}
            {messagePage?.hasPrevious && <Button disabled={isBusy || messagePage.loading}
              onClick={() => {
                if (renderedMessageWindow === messageController.current) void renderedMessageWindow?.loadPrevious();
              }}>Load newer messages</Button>}

          </div>

          <Box className="ai-composer">
            <TextField
              fullWidth
              maxRows={4}
              minRows={1}
              multiline
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing
                  && event.nativeEvent.keyCode !== 229) {
                  event.preventDefault();
                  if (!event.repeat && canSendCurrentInput) {
                    void send();
                  }
                }
              }}
              placeholder={isMobileChatLayout ? 'Ask Kora…' : 'Ask Kora to summarize, plan, or draft task changes...'}
              slotProps={{ htmlInput: { 'aria-label': 'Ask Kora' } }}
              value={input}
            />
            <Button disabled={!canSendCurrentInput} onClick={() => send()} size="large" startIcon={<Send size={18} />} variant="contained">
              {isQuoting && !hasFreshQuote ? 'Quoting...' : 'Send'}
            </Button>
            {showPaidCreditControls && (
              <Button className="ai-estimate-button" disabled={isBusy || isQuoting || boardContext.loading || !input.trim()} onClick={() => { void estimate(); }} size="large" variant="outlined">
                {isQuoting ? 'Estimating...' : hasStaleQuote ? 'Refresh estimate' : 'Estimate cost'}
              </Button>
            )}
          </Box>
        </Paper>
      </section>
      <Drawer
        anchor="right"
        className="ai-mobile-chats-drawer"
        ModalProps={{ keepMounted: true }}
        onClose={() => setIsMobileChatsOpen(false)}
        open={isMobileChatLayout && isMobileChatsOpen}
      >
        <aside aria-label="Kora chats" className="ai-mobile-chats-panel" id="ai-mobile-chat-history">
          {renderConversationHistory(true)}
        </aside>
      </Drawer>
      <Dialog aria-describedby="ai-delete-chat-description" onClose={dismissDeleteConversation} open={Boolean(conversationPendingDelete)}>
        <DialogTitle>Delete chat?</DialogTitle>
        <DialogContent>
          <DialogContentText id="ai-delete-chat-description" sx={{ overflowWrap: 'anywhere' }}>
            This deletes "{conversationPendingDelete?.title || 'Untitled chat'}" and its message history. This cannot be undone.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={dismissDeleteConversation}>Cancel</Button>
          <Button color="error" onClick={() => { void confirmDeleteConversation(); }} variant="contained">
            Delete chat
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog aria-describedby="ai-delete-history-description" onClose={() => setIsDeleteHistoryDialogOpen(false)} open={isDeleteHistoryDialogOpen}>
        <DialogTitle>Delete Kora conversation history?</DialogTitle>
        <DialogContent>
          <DialogContentText id="ai-delete-history-description">
            This deletes stored cloud Kora chats for your account across workspaces. It cannot be undone.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button disabled={isDeletingCloudHistory} onClick={() => setIsDeleteHistoryDialogOpen(false)}>Cancel</Button>
          <Button color="error" disabled={isDeletingCloudHistory} onClick={() => { void confirmDeleteCloudHistory(); }} variant="contained">
            {isDeletingCloudHistory ? 'Deleting...' : 'Delete history'}
          </Button>
        </DialogActions>
      </Dialog>
      <Snackbar
        anchorOrigin={{ horizontal: 'center', vertical: 'bottom' }}
        autoHideDuration={5000}
        message={creditPurchaseToast}
        onClose={() => setCreditPurchaseToast('')}
        open={showPaidCreditControls && Boolean(creditPurchaseToast)}
      />
    </div>
  );
}

function QuotePanel({
  currentBalance,
  isStale,
  quote,
}: {
  currentBalance: number;
  isStale: boolean;
  quote: BillingUsageQuoteResponse;
}) {
  const breakdown = quote.breakdown;
  const projectedBalance = Math.max(0, currentBalance - quote.estimatedQuantity);
  return (
    <section className={`ai-quote-panel ${quote.allowed ? 'allowed' : 'blocked'} ${isStale ? 'stale' : ''}`}>
      <div className="ai-quote-main">
        <span>{quote.allowed ? 'Estimated—up to' : 'Credits needed'}</span>
        <strong>{formatNumber(quote.estimatedQuantity)} credits</strong>
        {isStale && <em>Estimate needs refresh</em>}
      </div>
      <div className="ai-quote-balance">
        <span>Balance now {formatNumber(currentBalance)}</span>
        <span>{quote.allowed ? `Balance after send—at least ${formatNumber(projectedBalance)}` : `Short ${formatNumber(quote.insufficientQuantity)}`}</span>
      </div>
      {breakdown && (
        <div className="ai-quote-breakdown" aria-label="Credit estimate breakdown">
          <span>Base <strong>{formatNumber(breakdown.baseCredits)}</strong></span>
          <span>Input reserve <strong>{formatNumber(breakdown.freshInputTokens)} tokens</strong></span>
          {breakdown.cachedInputTokens > 0 ? <span>Cached input <strong>{formatNumber(breakdown.cachedInputTokens)} x {formatWeight(breakdown.cachedInputWeight)}</strong></span> : null}
          <span>Response estimate <strong>{formatNumber(breakdown.estimatedOutputTokens)} x {formatWeight(breakdown.outputTokenWeight)}</strong></span>
          <span>Weighted total <strong>{formatNumber(breakdown.weightedTokens)} / {formatNumber(breakdown.weightedTokenUnit)}</strong></span>
          <span>Variable <strong>{formatNumber(breakdown.variableCredits)}</strong></span>
        </div>
      )}
    </section>
  );
}

function BillingDeniedBanner({
  denied,
  hasCreditPack,
  onBuyCredits,
  onOpenAccount,
}: {
  denied: BillingDenied;
  hasCreditPack: boolean;
  onBuyCredits: () => void;
  onOpenAccount: () => void;
}) {
  if (!denied) return null;
  const isCredits = denied.feature === 'ai_credits';
  return (
    <Alert
      action={isCredits && hasCreditPack
        ? (
            <Button color="inherit" onClick={onBuyCredits} size="small">
              Buy credits
            </Button>
          )
        : (
            <Button color="inherit" onClick={onOpenAccount} size="small">
              Account
            </Button>
      )}
      severity={isCredits ? 'warning' : 'info'}
    >
      {denied.message}
    </Alert>
  );
}

export function ChatBubble({
  showCredits = true,
  copied,
  message,
  onCopy,
}: {
  copied: boolean;
  showCredits?: boolean;
  message: UiChatMessage;
  onCopy: () => void;
}) {
  const isUser = message.role === 'user';
  return (
    <article className={`ai-message ${isUser ? 'user' : 'assistant'}`} data-message-id={message.conversationMessageId}>
      <Avatar className="ai-message-avatar">{isUser ? <UserRound size={18} /> : <Bot size={18} />}</Avatar>
      <div className={`ai-message-body${message.isPending ? ' thinking' : ''}`}>
        <div className="ai-message-meta">
          <strong>{isUser ? 'You' : 'Kora'}</strong>
          <span>{formatTime(message.createdAt)}</span>
          {showCredits && !isUser && message.chargedCredits ? <span>{formatNumber(message.chargedCredits)} credits used</span> : null}
          {!isUser && !message.isPending ? (
            <button
              aria-label={copied ? 'Response copied' : 'Copy response'}
              className="ai-message-copy"
              onClick={onCopy}
              type="button"
            >
              <Copy size={14} />
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          ) : null}
        </div>
        {message.isPending ? (
          <div className="ai-message-thinking">
            <CircularProgress size={16} />
            {message.content}
          </div>
        ) : (
          <div className="ai-message-markdown">
            <ReactMarkdown components={aiMarkdownComponents} remarkPlugins={[remarkGfm]}>
              {message.content}
            </ReactMarkdown>
          </div>
        )}
      </div>
    </article>
  );
}

function CapabilityGroup({ items, title }: { items: string[]; title: string }) {
  return (
    <Box className="ai-capabilities-group">
      <Typography variant="subtitle2">{title}</Typography>
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </Box>
  );
}

function toUiMessageRows(messages: AiConversationMessageDto[]): UiChatMessage[] {
  return [...messages]
    .sort((left, right) => new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime() || left.id - right.id)
    .filter((message) => message.role === 'user' || message.role === 'assistant')
    .map((message) => ({
      chargedCredits: message.chargedCredits,
      content: formatPersistedAssistantContent(message),
      conversationMessageId: message.id,
      createdAt: message.createdAt,
      id: `conversation-message-${message.id}`,
      model: message.model,
      role: message.role === 'user' ? 'user' : 'assistant',
    }));
}

export function formatPersistedAssistantContent(message: AiConversationMessageDto) {
  const readResult = readResultContent(message);
  if (readResult) return readResult;
  if (message.role !== 'assistant') {
    return message.content;
  }

  const autoActions = message.actions.filter((action) => action.isAutoApplied);
  const actionResults = autoActions
    .filter((action) => (action.status === 'applied' || action.status === 'failed') && action.resultContent)
    .map((action) => action.resultContent)
    .join('\n');
  if (actionResults) {
    return actionResults;
  }

  const cleaned = stripActionJsonBlock(message.content, autoActions.length > 0);
  if (cleaned && cleaned !== 'Kora is updating your board...') {
    return cleaned;
  }

  return formatAssistantContent(message.content, autoActions.length > 0);
}

function titleFromPrompt(value: string) {
  const singleLine = value.replace(/\s+/g, ' ').trim();
  return singleLine.length <= 80 ? singleLine : `${singleLine.slice(0, 77)}...`;
}

function isActivityAction(action: { name: string }) {
  return action.name === 'post_task_activity_update' || action.name === 'delete_task_activity_update';
}

function getActionTaskId(action: { arguments?: Record<string, unknown> }) {
  return typeof action.arguments?.taskId === 'number' ? action.arguments.taskId : 0;
}

function stripActionJsonBlock(content: string, hasActions: boolean) {
  if (!hasActions) {
    return content;
  }

  return content.replace(/```json\s*\{[\s\S]*?"actions"\s*:[\s\S]*?\}\s*```/i, '').trim() || 'Kora is updating your board...';
}

function formatAssistantContent(content: string, hasActions: boolean) {
  const cleaned = stripActionJsonBlock(content, hasActions);
  if (cleaned && cleaned !== 'Kora is updating your board...') {
    return cleaned;
  }

  if (hasActions) {
    return 'Kora is updating your board...';
  }

  return cleaned || 'Kora returned an empty response. Please try again.';
}

function cleanAiError(error: string) {
  if (/openai|api key|appsettings|byok/i.test(error)) {
    return 'Kora is not enabled for this workspace. Contact your workspace administrator.';
  }

  return error;
}

function createMessage(role: AiChatMessage['role'], content: string, options?: { isPending?: boolean }): UiChatMessage {
  return {
    content,
    createdAt: new Date().toISOString(),
    id: createClientId('message'),
    isPending: options?.isPending,
    role,
  };
}

function toApiMessages(messages: UiChatMessage[]): AiChatMessage[] {
  return messages.filter((message) => !message.isPending).map((message) => ({
    content: message.content,
    role: message.role,
  }));
}

function buildQuoteKey(content: string, boardId: number | undefined, messages: UiChatMessage[]) {
  return JSON.stringify({
    boardId: boardId ?? null,
    content,
    messageIds: messages.map((message) => message.id),
  });
}

function buildWorkspaceContextMessage(
  selectedBoardId: number | undefined,
  authoritative: AiWorkspaceContextDto,
): AiChatMessage {
  const today = new Date().toISOString().slice(0, 10);
  const scopedBoards = authoritative.boards;
  const activeTasks = authoritative.tasks;
  const omittedTaskCount = Math.max(0, authoritative.activeTaskCount - activeTasks.length);

  const boardLines = scopedBoards.map((board) => {
    const columns = board.columns.map((column) => column.columnName).join(', ') || 'No configured columns';
    return `- Board ${board.id}: ${board.name}; columns: ${columns}`;
  });

  const taskLines = activeTasks.map((task) => {
    const board = scopedBoards.find((item) => item.id === task.boardId);
    return [
      `- Task ${task.id}: ${task.title || 'Untitled task'}`,
      `board=${board?.name ?? task.boardId}`,
      `column=${task.category || 'Unknown'}`,
      `priority=${task.colorKey || ('priority' in task ? task.priority : null) || 'None'}`,
      task.dueAt ? `due=${task.dueAt}` : 'due=none',
      task.startAt ? `start=${task.startAt}` : undefined,
      task.endAt ? `end=${task.endAt}` : undefined,
      task.tags ? `tags=${task.tags}` : undefined,
    ]
      .filter(Boolean)
      .join('; ');
  });
  const activityLines = activeTasks
    .flatMap((task) => (task.activityEntries ?? [])
      .filter((entry) => !entry.deletedAt)
      .sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime() || right.id - left.id)
      .slice(0, 3)
      .map((entry) => ({
        createdAt: entry.createdAt,
        id: entry.id,
        line: [
          `- Activity ${entry.id}: task=${task.id}`,
          `author=${entry.authorDisplayName || 'Unknown'}`,
          `created=${entry.createdAt}`,
          `body=${truncateForAiContext(entry.body || '', 200)}`,
        ].join('; '),
      })))
    .sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime() || right.id - left.id)
    .slice(0, 30);

  return {
    role: 'system',
    content: [
      'Current Kanban Tasker workspace snapshot for answering the user.',
      `Today is ${today}. Use this snapshot when reasoning about due dates, priority, columns, and board summaries.`,
      selectedBoardId ? `Context is limited to board id ${selectedBoardId}.` : 'Context includes the authorized workspace snapshot.',
      'Boards:',
      boardLines.length ? boardLines.join('\n') : '- No boards loaded.',
      'Active tasks:',
      taskLines.length ? taskLines.join('\n') : '- No active tasks loaded.',
      omittedTaskCount ? `${omittedTaskCount} additional active tasks were omitted from this snapshot.` : '',
      'Recent task activity entries:',
      activityLines.length ? activityLines.map((entry) => entry.line).join('\n') : '- No recent activity entries loaded.',
      'If the user requests a change, propose the change clearly; do not claim a board mutation succeeded unless the app confirms it.',
    ]
      .filter(Boolean)
      .join('\n'),
  };
}

function truncateForAiContext(value: string, maxLength: number) {
  return value.length <= maxLength ? value : `${value.slice(0, maxLength)}...`;
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(value));
}

function formatConversationDate(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
  }).format(new Date(value));
}

function formatNumber(value: number) {
  if (value >= Number.MAX_SAFE_INTEGER / 2) {
    return 'Unlimited';
  }

  return new Intl.NumberFormat().format(value);
}

function formatWeight(value: number) {
  return Number.isInteger(value) ? value.toFixed(0) : value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

function creditBalanceLabel(remaining: number) {
  return formatNumber(remaining);
}

function lowCredits(aiCredits: BillingAiCredits | null, summary: BillingUsageSummary | null) {
  if (aiCredits) {
    return aiCredits.totalRemaining <= 0 || (aiCredits.monthlyIncludedAmount > 0 && aiCredits.totalRemaining / aiCredits.monthlyIncludedAmount <= 0.2);
  }

  return Boolean(summary && (summary.remaining <= 0 || (summary.granted > 0 && summary.remaining / summary.granted <= 0.2)));
}

function optimisticUsageSummary(summary: BillingUsageSummary, pendingReservation: NonNullable<PendingReservation>) {
  if (!pendingReservation.quantity) return summary;
  const baseline = pendingReservation.baseline ?? summary;
  return {
    ...summary,
    remaining: Math.max(0, baseline.remaining - pendingReservation.quantity),
    reserved: baseline.reserved + pendingReservation.quantity,
  };
}

function optimisticAiCredits(aiCredits: BillingAiCredits, pendingReservation: NonNullable<PendingReservation>) {
  if (!pendingReservation.quantity) return aiCredits;
  return {
    ...aiCredits,
    reserved: aiCredits.reserved + pendingReservation.quantity,
    totalRemaining: Math.max(0, aiCredits.totalRemaining - pendingReservation.quantity),
  };
}

function creditAmount(plan: BillingPlan) {
  const features = plan.features ?? plan.entitlements ?? {};
  const value = features['usage.ai_credits.topup'];
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

function formatCreditPackLabel(plan: BillingPlan) {
  const amount = formatNumber(creditAmount(plan));
  const price = formatPlanPrice(plan);
  return price ? `Buy ${amount} - ${price}` : `Buy ${amount}`;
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

function formatPlanPrice(plan: BillingPlan) {
  if (typeof plan.unitAmount !== 'number' || !plan.currency) {
    return '';
  }

  return new Intl.NumberFormat(undefined, {
    currency: plan.currency.toUpperCase(),
    style: 'currency',
  }).format(plan.unitAmount / 100);
}
