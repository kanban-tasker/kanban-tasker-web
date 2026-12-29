import { PublicClientApplication } from '@azure/msal-browser';
import { MsalProvider } from '@azure/msal-react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, useNavigate } from 'react-router';
import App from '../../src/App';
import { msalConfig } from '../../src/security/msalConfig';
import '../../src/styles.css';

const instance = new PublicClientApplication(msalConfig);

await instance.initialize();

function TestNavigation() {
  const navigate = useNavigate();

  // Test-only driver exercises route changes while the real modal owns focus.
  window.navigateTaskFixture = navigate;

  return <Link to="/boards?workspaceId=6&taskId=61&boardId=22">Open fixture task link</Link>;
}

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <TestNavigation />
    <MsalProvider instance={instance}>
      <App />
    </MsalProvider>
  </BrowserRouter>,
);

declare global {
  interface Window {
    navigateTaskFixture: import('react-router').NavigateFunction;
  }
}
