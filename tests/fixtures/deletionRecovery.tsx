import React, { useCallback, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DeletionRecoveryNotice } from '../../src/features/account/DeletionRecoveryNotice';
import { useDeletionRecovery } from '../../src/features/account/useDeletionRecovery';
import { KanbanApi } from '../../src/services/kanbanApi';

function Fixture() {
  const [account, setAccount] = useState('kanban:1');
  const [apiVersion, setApiVersion] = useState(0);
  const [completed, setCompleted] = useState(0);
  const [completionMessage, setCompletionMessage] = useState('');
  const [callbackVersion, setCallbackVersion] = useState(0);
  const [completedVersion, setCompletedVersion] = useState<number | null>(null);
  const [error, setError] = useState('');

  const api = useMemo(
    () => (account ? new KanbanApi({ getHeaders: async () => ({}) }, account) : null),
    [account, apiVersion],
  );

  const done = useCallback(
    async (message: React.SetStateAction<string>) => {
      if (sessionStorage.getItem('fixture-cleanup-fails'))
        throw Error('Fixture cleanup interrupted');

      setCompleted((value) => value + 1);
      setCompletionMessage(message);
      setCompletedVersion(callbackVersion);
    },
    [callbackVersion],
  );

  const recovery = useDeletionRecovery(api, account, done);

  window.deletionFixture = {
    setAccount,
    setCallbackVersion,
    replaceApi: () => setApiVersion((value) => value + 1),
    begin: recovery.begin,
    capabilities: () => api!.supportsDurableDeletion(),
    delayedOwner: async (cancel = false) => {
      let release!: (value: Record<string, string>) => void;
      let current = true;
      const controller = new AbortController();
      const headers = new Promise<Record<string, string>>((resolve) => {
        release = resolve;
      });
      const pinned = new KanbanApi({ getHeaders: () => headers }, 'kanban:1', () => current);

      const pending = pinned.beginAccountDeletion('DELETE', undefined, controller.signal).then(
        () => false,
        (error) => error.name === 'AbortError',
      );

      if (cancel) controller.abort();
      else current = false;

      release({});

      return pending;
    },
  };

  return (
    <>
      <button
        onClick={() => recovery.begin('DELETE', false).catch((value) => setError(value.message))}
      >
        Delete fixture account
      </button>
      <div data-testid="completed">{completed}</div>
      <div data-testid="error">{error}</div>
      <div data-testid="completion-message">{completionMessage}</div>
      <div data-testid="callback-version">{callbackVersion}</div>
      <div data-testid="account">{account}</div>
      <div data-testid="completed-version">{completedVersion}</div>
      <DeletionRecoveryNotice recovery={recovery} signedIn={Boolean(account)} />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);

declare global {
  interface Window {
    deletionFixture: {
      setAccount: React.Dispatch<React.SetStateAction<string>>;
      setCallbackVersion: React.Dispatch<React.SetStateAction<number>>;
      replaceApi: () => void;
      begin: (confirmation: string, appleLinked: boolean) => Promise<void>;
      capabilities: () => Promise<boolean>;
      delayedOwner: (cancel?: boolean) => Promise<boolean>;
    };
  }
}
