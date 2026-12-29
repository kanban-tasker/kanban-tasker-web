import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AccountDeletionOperation } from '../../models/accountDeletion';
import { apiBaseUrl, KanbanApi, KanbanApiError } from '../../services/kanbanApi';
import { deletionMarkerKey, deletionMarkerExpired, forgetCompletedDeletion, observeDeletion, pendingDeletionMarkers, readDeletionMarker, rememberDeletion, savedDeletionCompletion, type DeletionRecoveryMarker } from './deletionRecovery';

export function useDeletionRecovery(api: KanbanApi | null, accountKey: string, completed: (message: string, accountKey: string) => Promise<void>) {
  const [operation, setOperation] = useState<AccountDeletionOperation | null>(null);
  const [marker, setMarker] = useState<DeletionRecoveryMarker | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [discovery, setDiscovery] = useState<{ api: KanbanApi; status: 'checked' | 'unavailable' } | null>(null);
  const [discoveryAttempt, setDiscoveryAttempt] = useState(0);
  const retryDiscovery = () => { setDiscovery(null); setDiscoveryAttempt(attempt => attempt + 1); };
  const [appleGrant, setAppleGrant] = useState<string | undefined>();
  const request = useRef<AbortController | null>(null);
  const automaticallyChecked = useRef<string | null>(null);
  const running = useRef(false);
  const completedOperation = useRef<string | null>(null);
  const previousAccount = useRef(accountKey);
  const owner = useRef(accountKey);
  owner.current = accountKey;
  // Navigation can replace completion behavior without replacing the recovery owner.
  const onCompleted = useRef(completed);
  useLayoutEffect(() => { onCompleted.current = completed; }, [completed]);

  const accept = useCallback(async (value: AccountDeletionOperation, scope: DeletionRecoveryMarker, signal: AbortSignal) => {
    signal.throwIfAborted();
    if (scope.operationId && scope.operationId !== value.operationId) throw new Error('The recovery receipt belongs to another deletion operation. Sign in to recover this account.');
    if (owner.current && owner.current !== scope.accountKey) throw new DOMException('Account changed', 'AbortError');
    if (completedOperation.current === value.operationId) return;
    const saved = rememberDeletion(localStorage, apiBaseUrl, scope.accountKey, Date.now(), value);
    setMarker(saved);
    setOperation(value);
    if (value.deleted) {
      completedOperation.current = value.operationId;
      try {
        await onCompleted.current(['Account deletion completed.', ...(value.warnings ?? [])].join(' '), scope.accountKey);
        forgetCompletedDeletion(localStorage, apiBaseUrl, scope.accountKey, value);
        setMarker(null);
      } catch (exception) {
        completedOperation.current = null;
        throw exception;
      }
    }
  }, []);

  const acceptAuthenticated = useCallback(async (value: AccountDeletionOperation, scope: DeletionRecoveryMarker, signal: AbortSignal) => {
    await accept(value, scope, signal);
    if (value.state !== 'pending' || !api || owner.current !== scope.accountKey) return value;
    signal.throwIfAborted();
    let acknowledged: AccountDeletionOperation;
    try { acknowledged = await api.acknowledgeAccountDeletion(signal); }
    catch (exception) {
      if (!(exception instanceof KanbanApiError) || exception.status !== 401) throw exception;
      acknowledged = await KanbanApi.accountDeletionStatus();
    }
    await accept(acknowledged, { ...scope, operationId: value.operationId }, signal);
    return acknowledged;
  }, [accept, api]);

  const check = useCallback(async (source?: DeletionRecoveryMarker) => {
    const scope = source ?? marker;
    if (!scope || running.current || scope.retryAt > Date.now()) return;
    if (!scope.completion && deletionMarkerExpired(scope, Date.now())) {
      setError('Deletion recovery has expired. Contact support to reconcile this operation; do not submit another deletion.');
      return;
    }
    const controller = new AbortController();
    running.current = true;
    request.current?.abort();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      let value: AccountDeletionOperation | null;
      if (scope.completion) value = savedDeletionCompletion(scope);
      else if (scope.operationId) value = await KanbanApi.accountDeletionStatus();
      else if (api && owner.current === scope.accountKey) value = await api.currentAccountDeletion();
      else throw new Error('Sign in to the same account to recover the interrupted deletion request.');
      if (!value) throw new Error('No accepted deletion operation was found. Return to account settings to review the request.');
      value = await acceptAuthenticated(value, scope, controller.signal);
      const operationId = value.operationId;
      await observeDeletion(value, KanbanApi.accountDeletionStatus,
        next => accept(next, { ...scope, operationId }, controller.signal), controller.signal);
    } catch (exception) {
      if (!controller.signal.aborted) {
        setError(exception instanceof Error ? exception.message : 'Deletion status could not be checked.');
        if (exception instanceof KanbanApiError && exception.retryAfterMs) {
          const saved = { ...(readDeletionMarker(localStorage, apiBaseUrl, scope.accountKey) ?? scope), retryAt: Date.now() + exception.retryAfterMs };
          localStorage.setItem(deletionMarkerKey(apiBaseUrl, scope.accountKey), JSON.stringify(saved));
          setMarker(saved);
        }
      }
    } finally {
      if (request.current === controller) {
        running.current = false;
        setBusy(false);
      }
    }
  }, [accept, acceptAuthenticated, api, marker]);

  useEffect(() => {
    const identity = marker?.operationId;
    if (!identity || busy || automaticallyChecked.current === identity || operation?.state === 'reconciliation_required'
      || operation?.state === 'reauthorization_required') return;
    const timer = window.setTimeout(() => {
      automaticallyChecked.current = identity;
      void check();
    }, Math.max(0, marker.retryAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [busy, check, marker, operation?.state]);

  useEffect(() => {
    if (previousAccount.current && previousAccount.current !== accountKey) setAppleGrant(undefined);
    previousAccount.current = accountKey;
    request.current?.abort();
    running.current = false;
    setOperation(null);
    setError('');
    setBusy(false);
    const stored = accountKey ? readDeletionMarker(localStorage, apiBaseUrl, accountKey)
      : pendingDeletionMarkers(localStorage, apiBaseUrl).sort((a, b) => b.startedAt - a.startedAt)[0] ?? null;
    setMarker(stored);
    return () => request.current?.abort();
  }, [accountKey]);

  useEffect(() => {
    if (!api || !accountKey) return;
    const controller = new AbortController();
    let discovering = false;
    const reportDiscovery = (status: 'checked' | 'unavailable') => {
      if (!controller.signal.aborted && owner.current === accountKey) setDiscovery({ api, status });
    };
    const discover = async () => {
      if (discovering) return;
      discovering = true;
      try {
        const saved = readDeletionMarker(localStorage, apiBaseUrl, accountKey);
        if (saved?.completion) {
          await accept(savedDeletionCompletion(saved)!, saved, controller.signal);
          return;
        }
        if (saved && saved.retryAt > Date.now()) return;
        if (!await api.supportsDurableDeletion()) {
          reportDiscovery('checked');
          return;
        }
        const current = await api.currentAccountDeletion();
        if (controller.signal.aborted || owner.current !== accountKey) return;
        if (!current) {
          reportDiscovery('checked');
          return;
        }
        if (completedOperation.current === current.operationId) return;
        const scope = readDeletionMarker(localStorage, apiBaseUrl, accountKey)
          ?? { accountKey, backend: apiBaseUrl, operationId: current.operationId, startedAt: Date.now(), retryAt: 0 };
        await acceptAuthenticated(current, scope, controller.signal);
      } catch (exception) {
        reportDiscovery('unavailable');
        const saved = readDeletionMarker(localStorage, apiBaseUrl, accountKey);
        if (!controller.signal.aborted && saved) {
          setError(exception instanceof Error ? exception.message : 'Deletion recovery could not be loaded.');
          if (exception instanceof KanbanApiError && exception.retryAfterMs) {
            const deferred = { ...saved, retryAt: Date.now() + exception.retryAfterMs };
            localStorage.setItem(deletionMarkerKey(apiBaseUrl, accountKey), JSON.stringify(deferred));
            setMarker(deferred);
          }
        }
      } finally {
        discovering = false;
      }
    };
    const pending = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== accountKey) return;
      setMarker(readDeletionMarker(localStorage, apiBaseUrl, accountKey) ?? rememberDeletion(localStorage, apiBaseUrl, accountKey, Date.now()));
      void discover();
    };
    void discover();
    window.addEventListener('kanban:account-deletion-pending', pending);
    return () => {
      controller.abort();
      window.removeEventListener('kanban:account-deletion-pending', pending);
    };
  }, [acceptAuthenticated, accountKey, api, discoveryAttempt]);

  useEffect(() => {
    const url = new URL(window.location.href);
    const grant = url.searchParams.get('appleReauthorizationGrant');
    if (!grant || grant.length > 16384) return;
    setAppleGrant(grant);
    url.searchParams.delete('appleReauthorizationGrant');
    url.searchParams.delete('flow');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);

  const beginCore = async (confirmation: string, appleLinked: boolean, controller: AbortController) => {
    if (!api || !accountKey || busy) throw new Error('Sign in before deleting your account.');
    if (marker) throw new Error('An account deletion request already needs recovery. Check its status before continuing.');
    if (appleLinked && !appleGrant) throw new Error('Continue with Apple to authorize deletion first.');
    const supported = await api.supportsDurableDeletion();
    controller.signal.throwIfAborted();
    if (owner.current !== accountKey) throw new DOMException('Account changed', 'AbortError');
    if (!supported) {
      const result = await api.deleteAccount(confirmation, false, appleGrant, controller.signal);
      controller.signal.throwIfAborted();
      if (owner.current !== accountKey) throw new DOMException('Account changed', 'AbortError');
      await completed(result.message || 'Account deleted.', accountKey);
      return;
    }
    const scope = rememberDeletion(localStorage, apiBaseUrl, accountKey, Date.now());
    setMarker(scope);
    setBusy(true);
    setError('');
    try {
      await acceptAuthenticated(await api.beginAccountDeletion(confirmation, appleGrant, controller.signal), scope, controller.signal);
    } catch (exception) {
      setError('The deletion response was not confirmed. Check status; do not submit another deletion.');
      throw exception;
    } finally {
      if (request.current === controller) {
        setAppleGrant(undefined);
        setBusy(false);
      }
    }
  };

  const begin = async (confirmation: string, appleLinked: boolean) => {
    if (running.current) throw new Error('Wait for the current deletion request.');
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    running.current = true;
    try {
      await beginCore(confirmation, appleLinked, controller);
    } finally {
      if (request.current === controller) running.current = false;
    }
  };

  const authorizeApple = async () => {
    if (!api) throw new Error('Sign in to the same account first.');
    const target = await api.appleDeletionAuthorizationUrl(`${window.location.origin}/account`);
    if (owner.current === accountKey) window.location.assign(target);
  };

  const resume = async () => {
    if (!api || !appleGrant || !marker || running.current) return;
    running.current = true;
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      await accept(await api.resumeAccountDeletion(appleGrant, controller.signal), marker, controller.signal);
    } catch (exception) {
      if (!controller.signal.aborted) setError(exception instanceof Error ? exception.message : 'Could not resume deletion.');
    } finally {
      if (request.current === controller) {
        setAppleGrant(undefined);
        running.current = false;
        setBusy(false);
      }
    }
  };

  return { operation, marker, error, busy, discoveryStatus: discovery && discovery.api === api ? discovery.status : 'checking' as const, retryDiscovery,
    appleReady: Boolean(appleGrant), check: () => check(), begin, authorizeApple, resume };
}
