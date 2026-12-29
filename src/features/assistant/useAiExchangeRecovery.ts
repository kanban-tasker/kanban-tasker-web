import { useCallback, useEffect, useRef, useState } from 'react';
import type { AiConversationExchangeResult } from '../../models/kanban';
import type { KanbanApi } from '../../services/kanbanApi';
import { aiExchangeStatusNotice, exchangeRetryAt, readPendingAiExchange, type PendingAiExchange } from './aiExchangeRecovery';

/** Stores identities only. Recovery reads status once; it never retries a model POST. */
export function useAiExchangeRecovery(api: KanbanApi, workspaceId: number,
  completed: (result: AiConversationExchangeResult) => Promise<void>) {
  const [pending, setPending] = useState<PendingAiExchange | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [now, setNow] = useState(Date.now());
  const owner = useRef({ api, workspaceId });
  owner.current = { api, workspaceId };
  const completion = useRef(completed);
  completion.current = completed;
  const storageKey = useRef<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const busyRequest = useRef(false);

  const check = useCallback(async (record: PendingAiExchange | null) => {
    if (!record || busyRequest.current || record.retryAt > Date.now()) return;
    const scope = owner.current;
    const completedAtAdmission = completion.current;
    if (scope.api !== api || scope.workspaceId !== workspaceId) return;
    const isCurrent = () => owner.current.api === scope.api && owner.current.workspaceId === scope.workspaceId;
    const key = storageKey.current;
    if (!key) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    busyRequest.current = true;
    setBusy(true);
    try {
      const status = await api.getAiExchangeStatus(record.conversationId, record.clientMessageId, workspaceId, controller.signal);
      if (!isCurrent() || controller.signal.aborted) return;
      if (status.state === 'completed' && status.result) {
        if (status.result.conversation.id !== record.conversationId || status.result.conversation.workspaceId !== workspaceId
          || status.result.userMessage.clientMessageId !== record.clientMessageId) throw new Error('Kora recovery identity did not match.');
        // Confirmation is authoritative. A later presentation/billing read must
        // not turn an acknowledged exchange back into an uncertain write.
        localStorage.removeItem(key);
        setPending(null);
        setNotice('');
        try {
          await completedAtAdmission(status.result);
        } catch {
          if (isCurrent() && !controller.signal.aborted) {
            setNotice('The request completed. Some details could not refresh; the request has not been sent again.');
          }
        }
      } else {
        const updated = { ...record, retryAt: exchangeRetryAt(status.retryAfterSeconds) };
        localStorage.setItem(key, JSON.stringify(updated));
        setPending(updated);
        setNotice(aiExchangeStatusNotice(status));
      }
    } catch (exception) {
      if (!isCurrent() || controller.signal.aborted) return;
      const failure = exception as { status?: number; retryAfterMs?: number };
      const updated = { ...record, retryAt: exchangeRetryAt((failure.retryAfterMs ?? 0) / 1000) };
      localStorage.setItem(key, JSON.stringify(updated));
      setPending(updated);
      setNotice(failure.status === 404
        ? 'The saved request is not available or access has changed. It has not been resent. Check the conversation before starting another request.'
        : 'Could not confirm the saved request. Check again later; Kora will not send it again automatically.');
    } finally {
      if (isCurrent() && request.current === controller) { busyRequest.current = false; setBusy(false); }
    }
  }, [api, workspaceId]);

  useEffect(() => {
    let active = true;
    setPending(null);
    setNotice('');
    setBusy(false);
    busyRequest.current = false;
    setReady(false);
    storageKey.current = null;
    if (workspaceId <= 0) return () => { active = false; request.current?.abort(); };
    void api.aiExchangeStorageKey(workspaceId).then(key => {
      if (!active) return;
      storageKey.current = key;
      const record = readPendingAiExchange(localStorage, key);
      setPending(record);
      setReady(true);
      if (record) {
        setNotice('A previous Kora request is waiting for confirmation.');
        void check(record);
      }
    }).catch(() => {
      if (active) setNotice('Kora request recovery is unavailable. Enable browser storage and reload before sending.');
    });
    return () => { active = false; request.current?.abort(); };
    // One initial status read per owner, never an effect-driven polling loop.
  }, [api, workspaceId, check]);

  useEffect(() => {
    if (!pending) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [pending]);

  const retain = (record: PendingAiExchange) => {
    if (owner.current.api !== api || owner.current.workspaceId !== workspaceId) throw new Error('The selected workspace changed.');
    if (!storageKey.current || !ready) throw new Error('Kora recovery is not ready.');
    if (readPendingAiExchange(localStorage, storageKey.current)) throw new Error('Confirm the previous Kora request first.');
    localStorage.setItem(storageKey.current, JSON.stringify(record));
    setPending(record);
  };
  const clear = () => {
    if (owner.current.api !== api || owner.current.workspaceId !== workspaceId) return;
    if (storageKey.current) localStorage.removeItem(storageKey.current);
    setPending(null);
    setNotice('');
  };
  return { pending, notice, ready, busy, check: (record = pending) => check(record), retain, clear,
    retrySeconds: pending ? Math.max(0, Math.ceil((pending.retryAt - now) / 1000)) : 0 };
}
