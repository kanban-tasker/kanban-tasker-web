import { Alert, Box, Button, Paper, Stack, Typography } from '@mui/material';
import { ArrowRight, Link2, ShieldCheck, UserRound } from 'lucide-react';
import { mcpConsentUrl, type McpContinuation } from './mcpContinuation';
import './mcpConnectPage.css';

type Props = {
  apiBase: string;
  request: McpContinuation | null;
  account: string;
  developmentAuth: boolean;
  onContinue: () => void;
  onCancel: () => void;
};

export function McpConnectPage({ apiBase, request, account, developmentAuth, onContinue, onCancel }: Props) {
  const target = request && !developmentAuth ? mcpConsentUrl(apiBase, request) : null;

  return (
    <main className="mcp-connect-page">
      <div className="mcp-connect-shell">
        <Stack className="mcp-connect-brand" direction="row" spacing={1.25}>
          <img alt="" src="/kanban-tasker-logo.png" width={36} height={36} />
          <Typography sx={{ fontWeight: 750 }}>Kanban Tasker</Typography>
        </Stack>

        <Paper component="section" className="mcp-connect-card" elevation={0} aria-labelledby="mcp-connect-title">
          <Box className="mcp-connect-icon" aria-hidden="true"><Link2 size={24} /></Box>
          <Typography component="h1" id="mcp-connect-title" className="mcp-connect-title">
            {target ? 'Connect an app' : 'Connection unavailable'}
          </Typography>
          <Typography color="text.secondary" className="mcp-connect-intro">
            {target ? 'Review a connection to your Kanban workspace.' : 'Return to Kanban Tasker or start a new connection.'}
          </Typography>

          {target ? (
            <>
              <Box className="mcp-connect-account">
                <UserRound size={19} aria-hidden="true" />
                <Typography variant="body2">Signed in as <strong>{account}</strong>.</Typography>
              </Box>
              <Typography color="text.secondary" variant="body2">
                On the next page, review the app and choose the workspaces and permissions you want to share.
              </Typography>
              <div className="mcp-connect-notice">
                <ShieldCheck size={18} aria-hidden="true" />
                <Typography variant="body2">Signing in does not approve the connection.</Typography>
              </div>
            </>
          ) : (
            <Alert severity="info" className="mcp-connect-alert">
              {developmentAuth
                ? 'Connecting an app requires normal Kanban sign-in. Development authentication cannot approve a connection.'
                : 'This connection request is missing, expired or unavailable. Start a new connection from your AI client.'}
            </Alert>
          )}

          <Stack className="mcp-connect-actions" spacing={1}>
            {target && (
              <Button component="a" href={target} referrerPolicy="no-referrer" onClick={onContinue}
                variant="contained" endIcon={<ArrowRight size={17} />} fullWidth>
                Review connection
              </Button>
            )}
            <Button onClick={onCancel} fullWidth>Return to Kanban</Button>
          </Stack>
        </Paper>
      </div>
    </main>
  );
}
