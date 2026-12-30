import { canUseProvider, env, independent } from '../../config/env';
import {
  Alert,
  Box,
  Button,
  Divider,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import {
  Apple,
  Bot,
  CheckCircle2,
  LayoutDashboard,
  LogIn,
  Moon,
  Sparkles,
  Sun,
} from 'lucide-react';
import type { ThemeMode } from '../../app/themeTypes';
import type { GoogleChallenge } from '../../services/kanbanApi';
import { GoogleIdentityButton } from './GoogleIdentityButton';

type SignInPageProps = {
  error: string;
  isSigningIn: boolean;
  isGoogleReady: boolean;
  onAppleSignIn: () => void;
  getGoogleChallenge: () => Promise<GoogleChallenge>;
  onGoogleAttempt: () => void;
  onGoogleCredential: (challengeHandle: string, idToken: string) => Promise<void>;
  onGoogleError: (error: unknown) => void;
  onSignIn: () => void;
  onToggleTheme: () => void;
  themeMode: ThemeMode;
};

export function SignInPage({
  error,
  getGoogleChallenge,
  isGoogleReady,
  isSigningIn,
  onAppleSignIn,
  onGoogleAttempt,
  onGoogleCredential,
  onGoogleError,
  onSignIn,
  onToggleTheme,
  themeMode,
}: SignInPageProps) {
  return (
    <main className="signin-page">
      <Button
        className="signin-theme-toggle"
        onClick={onToggleTheme}
        startIcon={themeMode === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
        variant="outlined"
      >
        {themeMode === 'dark' ? 'Light' : 'Dark'}
      </Button>
      <section className="signin-shell">
        <Stack className="signin-brand" direction="row" spacing={1.25}>
          <span className="signin-logo"><img alt="" src="/kanban-tasker-logo.png" /></span>
          <Box>
            <Typography className="signin-product">Kanban Tasker</Typography>
            <Typography color="text.secondary" variant="body2">
              Work planning, organized
            </Typography>
          </Box>
        </Stack>

        <Paper className="signin-panel" elevation={0}>
          <Stack spacing={2.5}>
            <Stack spacing={1.2}>
              <Typography className="signin-title" variant="h1">
                Sign in
              </Typography>
              <Typography className="signin-subtitle">
                Choose an account to open your boards, lists, and calendar.
              </Typography>
            </Stack>

            <Stack className="signin-provider-actions" spacing={1} sx={{ maxWidth: 400, width: '100%' }}>
              {env.AUTH_MODE === 'oidc' ? (
                <Button className="signin-primary-action" disabled={isSigningIn} fullWidth onClick={onSignIn}
                  size="large" startIcon={<LogIn size={20} />} variant="contained">Continue with single sign-on</Button>
              ) : <>
              {!['microsoft', 'apple', 'google'].some(canUseProvider) && (
                <Alert severity="warning">No sign-in method is configured. Contact your server administrator.</Alert>
              )}
              {canUseProvider('microsoft') && <Button
                className="signin-primary-action"
                disableElevation
                disabled={isSigningIn}
                fullWidth
                onClick={onSignIn}
                size="large"
                startIcon={<LogIn size={20} />}
                variant="contained"
              >
                {isSigningIn ? 'Opening sign-in...' : 'Continue with Microsoft'}
              </Button>}
              {canUseProvider('apple') && <Button
                className="signin-apple-action"
                disabled={isSigningIn}
                fullWidth
                onClick={onAppleSignIn}
                size="large"
                startIcon={<Apple size={20} />}
                variant="outlined"
              >
                Continue with Apple
              </Button>}
              <GoogleIdentityButton
                disabled={isSigningIn}
                getChallenge={getGoogleChallenge}
                loginPage
                onAttempt={onGoogleAttempt}
                onCredential={onGoogleCredential}
                onError={onGoogleError}
                ready={isGoogleReady}
              />
              </>}
            </Stack>

            {error && <Alert severity="error">{error}</Alert>}

            <Divider />

            <Box className="signin-capabilities">
              <Box className="signin-capability">
                <LayoutDashboard size={18} />
                <span>Boards and schedules</span>
              </Box>
              <Box className="signin-capability">
                <Bot size={18} />
                <span>{independent ? 'Tasks and checklists' : 'AI planning assistant'}</span>
              </Box>
            </Box>
          </Stack>
        </Paper>

        <Paper className="signin-workspace-card" elevation={0}>
          <Stack spacing={2.2}>
            <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
              <Box className="signin-card-icon">
                <Sparkles size={21} />
              </Box>
              <Box>
                <Typography variant="h2">Your planning workspace</Typography>
                <Typography color="text.secondary" variant="body2">
                  Move tasks from your backlog to done.
                </Typography>
              </Box>
            </Stack>

            <div>
              <Typography className="signin-example-label" id="signin-example-heading" variant="caption">Example workspace</Typography>
              <div className="signin-mini-board" role="group" aria-labelledby="signin-example-heading">
                <section className="signin-preview-column" aria-label="Backlog">
                  <h3>Backlog</h3>
                  <div className="signin-preview-task"><p>Plan next week</p></div>
                  <div className="signin-preview-task"><p>Review project brief</p></div>
                </section>
                <section className="signin-preview-column" aria-label="In Progress">
                  <h3>In Progress</h3>
                  <div className="signin-preview-task active">
                    <p>Prepare release</p>
                    <span className="signin-preview-priority">High priority</span>
                  </div>
                </section>
                <section className="signin-preview-column" aria-label="Done">
                  <h3>Done</h3>
                  <div className="signin-preview-task completed">
                    <CheckCircle2 aria-hidden="true" size={16} />
                    <p>Set up workspace</p>
                  </div>
                </section>
              </div>
            </div>
          </Stack>
        </Paper>
      </section>
    </main>
  );
}
