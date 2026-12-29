import { msalConfig } from '../../security/msalConfig';
import { classifyAuthBootstrapFailure, type AuthBootstrapFailure } from './authBootstrap';
import './AuthBootstrapErrorPage.css';

type AuthBootstrapErrorDetails = {
  title: string;
  message: string;
  helpText?: string;
  technicalCode?: string;
};

type AuthBootstrapErrorPageProps = {
  error: unknown;
};

export function AuthBootstrapErrorPage({ error }: AuthBootstrapErrorPageProps) {
  const failure = classifyAuthBootstrapFailure(error, 'initialization');
  const canReturnWithoutReset = failure.reason === 'callback_unhandled';
  const details = getAuthBootstrapErrorDetails(failure);

  return (
    <main className="auth-bootstrap-page" data-auth-bootstrap-error="true">
      <section className="auth-bootstrap-card" role="alert" aria-live="assertive">
        <span className="auth-bootstrap-label">Sign-in needs attention</span>
        <h1>{details.title}</h1>
        <p>{details.message}</p>
        {details.helpText && <p className="auth-bootstrap-help">{details.helpText}</p>}
        {details.technicalCode && (
          <div className="auth-bootstrap-detail">
            <strong>Technical code</strong>
            <span>{details.technicalCode}</span>
          </div>
        )}
        <div className="auth-bootstrap-actions">
          <button type="button" onClick={canReturnWithoutReset ? returnToSignIn : clearMicrosoftSignInStateAndRetry}>
            {canReturnWithoutReset ? 'Try sign-in again' : 'Reset Microsoft sign-in and try again'}
          </button>
          {!canReturnWithoutReset && <a href="/">Return to Kanban Tasker</a>}
        </div>
      </section>
    </main>
  );
}

function getAuthBootstrapErrorDetails(failure: AuthBootstrapFailure): AuthBootstrapErrorDetails {
  const code = failure.technicalCode;

  if (failure.reason === 'callback_unhandled') {
    return {
      title: 'Your sign-in could not be completed',
      message: 'Return to sign-in and choose your account again. Your account and saved work have not changed.',
      technicalCode: code,
    };
  }

  if (code === 'AADSTS650052') {
    return {
      title: 'Your organization needs to approve Kanban Tasker',
      message:
        'This Microsoft work or school account belongs to an organization that has not approved Kanban Tasker yet.',
      helpText: 'Ask an organization administrator to approve Kanban Tasker, then reset Microsoft sign-in and try again.',
      technicalCode: code,
    };
  }

  if (failure.reason === 'provider_rejected') {
    return {
      title: 'Microsoft sign-in could not finish',
      message: 'Microsoft returned a sign-in error before Kanban Tasker could open your workspace.',
      helpText: 'Reset Microsoft sign-in and try again. If it keeps happening, contact support with the technical code.',
      technicalCode: code,
    };
  }

  return {
    title: 'Microsoft sign-in could not finish',
    message: 'Kanban Tasker could not complete the Microsoft sign-in redirect.',
    helpText: 'Reset Microsoft sign-in and try again. If it keeps happening, contact support with the technical code.',
    technicalCode: code,
  };
}

function returnToSignIn() {
  window.location.replace('/');
}

function clearMicrosoftSignInStateAndRetry() {
  clearStorageKeys(window.localStorage);
  clearStorageKeys(window.sessionStorage);
  window.location.assign('/');
}

function clearStorageKeys(storage: Storage) {
  const clientId = msalConfig.auth.clientId.toLowerCase();
  for (let index = storage.length - 1; index >= 0; index -= 1) {
    const key = storage.key(index);
    if (!key) {
      continue;
    }

    const normalizedKey = key.toLowerCase();
    if (normalizedKey.includes('msal') || normalizedKey.includes(clientId)) {
      storage.removeItem(key);
    }
  }
}
