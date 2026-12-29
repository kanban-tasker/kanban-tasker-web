import { PublicClientApplication } from '@azure/msal-browser';
import { MsalProvider } from '@azure/msal-react';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import App from '../../src/App';
import { browserSessionController } from '../../src/features/auth/browserSessionController';
import { msalConfig } from '../../src/security/msalConfig';
import '../../src/styles.css';
import { wireValue } from '../support/transport';

const instance = new PublicClientApplication(msalConfig);

await instance.initialize();

if (window.microsoftReturnFixture) {
  const account = {
    homeAccountId: 'fixture',
    localAccountId: 'fixture',
    environment: 'login.microsoftonline.com',
    tenantId: 'fixture',
    username: 'fixture@example.test',
  };

  instance.getActiveAccount = () => account;
  instance.getAllAccounts = () => [account];
  instance.acquireTokenSilent = async () => {
    window.microsoftReturnFixture.tokenRequests++;
    await new Promise<void>((resolve, reject) => {
      window.microsoftReturnFixture.finishToken = () =>
        window.microsoftReturnFixture.mode === 'token-failure'
          ? reject(new Error('Fixture Microsoft token failure'))
          : resolve();
    });

    return wireValue({ account, accessToken: 'fixture-access-token' });
  };
}

window.sessionStartupController = browserSessionController;
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <MsalProvider instance={instance}>
        <App />
      </MsalProvider>
    </BrowserRouter>
  </React.StrictMode>,
);

declare global {
  interface Window {
    sessionStartupController: import('../../src/features/auth/browserSessionController').BrowserSessionController;
  }
}
