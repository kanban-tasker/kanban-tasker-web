import type { AiConversationExchangeStatus } from '../../models/kanban';

export type PendingAiExchange = {
  conversationId: number;
  clientMessageId: string;
  retryAt: number;
};

export function readPendingAiExchange(storage: Storage, key: string): PendingAiExchange | null {
  const raw = storage.getItem(key);
  if (!raw) return null;
  if (raw.length > 512) throw new Error('Saved Kora recovery information is invalid.');
  const value = JSON.parse(raw) as Partial<PendingAiExchange>;
  if (!Number.isSafeInteger(value.conversationId) || (value.conversationId ?? 0) <= 0
    || typeof value.clientMessageId !== 'string' || !/^[a-zA-Z0-9_-]{1,120}$/.test(value.clientMessageId)
    || !Number.isFinite(value.retryAt) || (value.retryAt ?? -1) < 0) {
    throw new Error('Saved Kora recovery information is invalid.');
  }
  return value as PendingAiExchange;
}

export function aiExchangeStatusNotice(status: AiConversationExchangeStatus): string {
  if (['execution_unknown', 'reconciliation_required', 'failed'].includes(status.state)) {
    return 'This request needs review. Kora will not repeat the model or its actions automatically. Check the conversation before starting another request.';
  }
  if (['processing', 'response_persisted', 'commit_pending', 'release_pending'].includes(status.state)) {
    return 'Kora is finishing the saved request. You can check its status again shortly; do not send it again.';
  }
  return 'The saved request has an unrecognized status. Check again or contact support; it will not be sent again automatically.';
}

export function exchangeRetryAt(seconds: number | null | undefined, now = Date.now()): number {
  // A provider cooldown is a lower bound, never shortened by the UI.
  return now + Math.max(30, Number.isFinite(seconds) && (seconds ?? 0) > 0 ? seconds! : 30) * 1000;
}
