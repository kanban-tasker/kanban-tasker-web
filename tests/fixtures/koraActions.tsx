import { CssBaseline, ThemeProvider } from '@mui/material';
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { formatPersistedAssistantContent } from '../../src/features/assistant/AiPage';
import { PendingConversationActions } from '../../src/features/assistant/PendingConversationActions';
import { KanbanApi, LocalDevKanbanApiAuthProvider } from '../../src/services/kanbanApi';

function Fixture() {
  const [conversation, setConversation] = useState(7);
  const [draft, setDraft] = useState('Unsent chat draft');
  const [epoch, setEpoch] = useState(0);

  const api = useMemo(
    () => new KanbanApi(new LocalDevKanbanApiAuthProvider(), `fixture-owner-${epoch}`),
    [epoch],
  );

  window.actionFixture ??= { applied: [] } as unknown as Window['actionFixture'];
  window.actionFixture.formatPersistedContent = formatPersistedAssistantContent;
  window.actionFixture.changeConversation = () => setConversation((current) => current + 1);
  window.actionFixture.changeApi = () => setEpoch((current) => current + 1);

  return (
    <ThemeProvider theme={createAppTheme(new URLSearchParams(window.location.search).get('theme') === 'light' ? 'light' : 'dark')}>
      <CssBaseline />
      <input
        aria-label="Unsent chat draft"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      <PendingConversationActions
        api={api}
        workspaceId={1}
        conversationId={conversation}
        disabled={false}
        onApplied={(action) => {
          window.actionFixture.applied.push(action.id);
        }}
      />
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
