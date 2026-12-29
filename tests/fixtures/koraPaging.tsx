import { CssBaseline, ThemeProvider } from '@mui/material';
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { createAppTheme } from '../../src/appTheme';
import { AiPage } from '../../src/features/assistant/AiPage';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../src/services/kanbanApi';
import '../../src/styles.css';

const mode = new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light';
const plan = new URLSearchParams(location.search).get('plan');

document.documentElement.dataset.theme = mode;

function Fixture() {
  const [session, setSession] = useState(0);

  const api = useMemo(
    () => new KanbanApi(new LocalDevKanbanApiAuthProvider(), `paging-fixture-${session}`),
    [session],
  );

  const [workspace, setWorkspace] = useState(1);

  window.fixtureQuoteHistory = () => api.getAiConversationQuoteContext(1, workspace);
  window.fixtureAiMessagePage = () => api.getAiConversationMessagesPage(1, workspace, null);
  window.fixtureAiExchangeStatus = () =>
    api.getAiExchangeStatus(1, 'fixture-request', workspace, new AbortController().signal);

  return (
    <ThemeProvider theme={createAppTheme(mode)}>
      <CssBaseline />
      <button onClick={() => setWorkspace((value) => (value === 1 ? 2 : 1))}>
        Switch fixture workspace
      </button>
      <button onClick={() => setSession((value) => value + 1)}>Replace fixture session</button>
      <AiPage
        api={api}
        accountName="Paging fixture"
        signInLabel="Synthetic session"
        billingState={plan ? 'active' : 'disabled'}
        isAiAllowed={plan !== 'free'}
        boards={[]}
        columnsByBoard={new Map()}
        creditTopUpPlans={plan ? [{ planCode: 'ai_credits_500', displayName: '500 credits', billingInterval: 'once', unitAmount: 499, currency: 'USD', checkoutAvailable: true, features: { 'usage.ai_credits.topup': 500 } }] : []}
        checkoutSearch=""
        onBillingChanged={() => {
          if (window.fixtureBillingRefreshFails)
            throw new Error('Synthetic billing refresh failed');
        }}
        onBuyCredits={() => {}}
        onWorkspaceChanged={() => {}}
        onOpenAccount={() => {}}
        selectedWorkspaceId={workspace}
        tasks={[]}
        usageSummary={null}
        aiCredits={plan ? { aiEnabled: plan !== 'free', totalRemaining: 0, monthlyIncludedRemaining: 0, monthlyIncludedAmount: 250, bonusRemaining: 0, otherRemaining: 0, purchasedRemaining: 0, used: 0, reserved: 0 } : null}
      />
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <Fixture />
  </BrowserRouter>,
);

declare global {
  interface Window {
    fixtureQuoteHistory: () => Promise<import('../../src/models/kanban').AiChatMessage[]>;
    fixtureAiMessagePage: () => Promise<
      import('../../src/models/paging').CollectionPage<
        import('../../src/models/kanban').AiConversationMessageDto
      >
    >;
    fixtureAiExchangeStatus: () => Promise<
      import('../../src/models/kanban').AiConversationExchangeStatus
    >;
  }
}
