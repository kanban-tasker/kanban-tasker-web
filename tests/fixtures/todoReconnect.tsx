import { CssBaseline, ThemeProvider } from '@mui/material';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { createAppTheme } from '../../src/appTheme';
import { MicrosoftTodoPage } from '../../src/features/microsoftTodo/MicrosoftTodoPage';
import { KanbanApiError } from '../../src/services/kanbanApi';
import '../../src/styles.css';
import { apiDouble } from '../support/transport';

const parameters = new URLSearchParams(window.location.search);
const connection = parameters.get('connection') ?? 'connected';

window.todoReconnectFixture = {
  failure: parameters.get('failure'),
  refreshes: 0,
  connects: 0,
  statuses: 0,
  disconnects: 0,
} as Window['todoReconnectFixture'];

let status = {
  canDisconnect: connection !== 'none',
  isConnected: connection === 'connected',
  isAvailable: connection === 'connected',
  requiresMicrosoftSignIn: connection !== 'connected',
  accountName: connection === 'connected' ? 'synthetic@example.test' : '',
  message: connection === 'unreadable' ? 'Reconnect Microsoft To Do to restore access.' : '',
};

const api = apiDouble({
  getMicrosoftTodoStatus: async () => {
    window.todoReconnectFixture.statuses++;

    if (window.todoReconnectFixture.failure === 'status')
      throw new KanbanApiError('Connection status temporarily unavailable.', 503);

    return { ...status };
  },
  disconnectMicrosoftTodo: async () => {
    window.todoReconnectFixture.disconnects++;

    if (window.todoReconnectFixture.failure === 'disconnect')
      throw new KanbanApiError('Disconnect temporarily unavailable.', 503);

    status = {
      canDisconnect: false,
      isConnected: false,
      isAvailable: false,
      requiresMicrosoftSignIn: true,
      accountName: '',
      message: 'Microsoft To Do disconnected.',
    };

    return { ...status };
  },
  refreshMicrosoftTodo: async () => {
    window.todoReconnectFixture.refreshes++;

    if (window.todoReconnectFixture.failure === 'connection')
      throw new KanbanApiError(
        'Reconnect Microsoft To Do to restore access.',
        409,
        'microsoft_todo_connection_required',
      );

    if (window.todoReconnectFixture.failure === 'service')
      throw new KanbanApiError('Microsoft To Do is unavailable.', 503);

    return {
      accountName: status.accountName,
      lists: [],
      tasks: [],
      summary: { cachedTaskCount: 0, lastRefreshAt: new Date().toISOString() },
    };
  },
  startMicrosoftTodoConnect: async () => {
    window.todoReconnectFixture.connects++;
    window.todoReconnectFixture.failure = null;

    return { authorizeUrl: `${window.location.href.split('#')[0]}#synthetic-reconnected` };
  },
});

const mode = parameters.get('theme') === 'light' ? 'light' : 'dark';

document.documentElement.dataset.theme = mode;
createRoot(document.getElementById('root')!).render(
  React.createElement(
    ThemeProvider,
    { theme: createAppTheme(mode) },
    React.createElement(CssBaseline),
    React.createElement(MicrosoftTodoPage, {
      accountKey: 'synthetic',
      api,
      currentWorkspaceId: 1,
      isMicrosoftTodoAllowed: parameters.get('plan') !== 'free',
      workspaces: [],
    }),
  ),
);
