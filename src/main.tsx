import React from 'react';
import { createRoot } from 'react-dom/client';
import { PublicClientApplication } from '@azure/msal-browser';
import { MsalProvider } from '@azure/msal-react';
import { BrowserRouter } from 'react-router';
import App from './App';
import { AuthBootstrapErrorPage } from './features/auth/AuthBootstrapErrorPage';
import { browserSessionController } from './features/auth/browserSessionController';
import { AuthBootstrapFailure, bootstrapMicrosoftAuthentication } from './features/auth/authBootstrap';
import { msalConfig } from './security/msalConfig';
import './styles.css';

const msalInstance = new PublicClientApplication(msalConfig);
const root = createRoot(document.getElementById('root')!);
let authBootstrapFailed = false;

try {
  await bootstrapMicrosoftAuthentication(msalInstance, window.location);
} catch (error) {
  browserSessionController.clearInteractiveSignIn();
  authBootstrapFailed = true;
  if (error instanceof AuthBootstrapFailure && error.reason === 'callback_unhandled') {
    try {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    } catch {
      console.warn('Kanban Tasker sign-in callback cleanup failed.', {
        event: 'auth_bootstrap_failed', stage: 'callback_cleanup', reason: 'history_unavailable',
      });
    }
  }
  root.render(
    <React.StrictMode>
      <AuthBootstrapErrorPage error={error} />
    </React.StrictMode>,
  );
}

if (!authBootstrapFailed) {
  root.render(
    <React.StrictMode>
      <BrowserRouter>
        <MsalProvider instance={msalInstance}>
          <App />
        </MsalProvider>
      </BrowserRouter>
    </React.StrictMode>,
  );
}
