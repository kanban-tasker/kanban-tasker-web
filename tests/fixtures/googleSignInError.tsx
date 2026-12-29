import { createTheme, ThemeProvider } from '@mui/material';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SignInPage } from '../../src/features/auth/SignInPage';
import { googleIdentityErrorMessage } from '../../src/features/auth/googleIdentityErrors';
import { KanbanApiError } from '../../src/services/kanbanApi';
import '../../src/styles.css';

function GoogleSignInErrorHarness() {
  const [error, setError] = useState('');
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isGoogleReady, setIsGoogleReady] = useState(false);
  const [microsoftAttempts, setMicrosoftAttempts] = useState(0);
  const [appleAttempts, setAppleAttempts] = useState(0);
  const [themeMode, setThemeMode] = useState<'light' | 'dark'>('dark');
  const search = new URLSearchParams(window.location.search);
  const challengeTtlMs = Number(search.get('challengeTtlMs') ?? 300_000);
  const errorCode = search.get('errorCode') ?? 'account_link_required';

  useEffect(() => {
    const timer = window.setTimeout(() => setIsGoogleReady(true), 100);

    return () => window.clearTimeout(timer);
  }, []);

  return (
    <>
    <output aria-label="Microsoft attempts">{microsoftAttempts}</output>
    <output aria-label="Apple attempts">{appleAttempts}</output>
    <SignInPage
      error={error}
      getGoogleChallenge={async () => {
        window.__googleChallengeCount = (window.__googleChallengeCount ?? 0) + 1;

        const sequence = window.__googleChallengeCount;
        if (search.has('challengeStatus')) {
          const response = await fetch('/mock-google-challenge');
          const problem = await response.json() as { code: string; detail: string };
          throw new KanbanApiError(problem.detail, response.status, problem.code);
        }

        return {
          expiresAt: new Date(Date.now() + challengeTtlMs).toISOString(),
          handle: `playwright-challenge-${sequence}`,
          nonce: `playwright-nonce-${sequence}`,
          purpose: 'login',
        };
      }}
      isGoogleReady={isGoogleReady}
      isSigningIn={isSigningIn}
      onAppleSignIn={() => setAppleAttempts(value => value + 1)}
      onGoogleAttempt={() => {
        window.__googleAttemptCount = (window.__googleAttemptCount ?? 0) + 1;
        setError('');
      }}
      onGoogleCredential={async (handle) => {
        setIsSigningIn(true);

        try {
          const response = await fetch(
            `/mock-google-exchange?code=${encodeURIComponent(errorCode)}`,
            { method: 'POST', body: handle },
          );

          const problem = (await response.json()) as { code?: string; message?: string };

          if (!response.ok) {
            throw new KanbanApiError(
              problem.message ?? 'The request could not be completed.',
              response.status,
              problem.code,
            );
          }
        } finally {
          setIsSigningIn(false);
        }
      }}
      onGoogleError={(exception) => {
        window.__googleErrorCount = (window.__googleErrorCount ?? 0) + 1;
        setError(googleIdentityErrorMessage(exception));
      }}
      onSignIn={() => setMicrosoftAttempts(value => value + 1)}
      onToggleTheme={() => setThemeMode(value => value === 'dark' ? 'light' : 'dark')}
      themeMode={themeMode}
    />
    </>
  );
}

declare global {
  interface Window {
    __googleChallengeCount?: number;
    __googleAttemptCount?: number;
    __googleErrorCount?: number;
    __unmountGoogleHarness?: () => void;
  }
}

const root = createRoot(document.getElementById('root')!);

window.__unmountGoogleHarness = () => root.unmount();
root.render(
  <StrictMode>
    <ThemeProvider theme={createTheme({ palette: { mode: 'dark' } })}>
      <GoogleSignInErrorHarness />
    </ThemeProvider>
  </StrictMode>,
);
