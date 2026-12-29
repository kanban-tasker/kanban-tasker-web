import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';

type MicrosoftTodoConnectionDialogsProps = {
  accountName: string;
  connectionOpen: boolean;
  disconnectOpen: boolean;
  error: string;
  isConnected: boolean;
  isDisconnecting: boolean;
  onCloseConnection: () => void;
  onCloseDisconnect: () => void;
  onConfirmDisconnect: () => void;
  onDisconnect: () => void;
};

export function MicrosoftTodoConnectionDialogs({
  accountName,
  connectionOpen,
  disconnectOpen,
  error,
  isConnected,
  isDisconnecting,
  onCloseConnection,
  onCloseDisconnect,
  onConfirmDisconnect,
  onDisconnect,
}: MicrosoftTodoConnectionDialogsProps) {
  return (
    <>
      <Dialog onClose={onCloseConnection} open={connectionOpen}>
        <DialogTitle>Microsoft To Do connection</DialogTitle>
        <DialogContent>
          <Stack spacing={1.5}>
            <Typography color="text.secondary">
              <Box component="span" sx={{ color: 'text.primary', fontWeight: 700 }}>
                {accountName || 'Microsoft To Do'}
              </Box>{' '}
              {isConnected ? 'is linked to your Kanban account.' : 'needs to be reconnected before importing tasks.'}
            </Typography>
            <Typography color="text.secondary" variant="body2">
              Disconnecting only stops this integration. Imported Kanban tasks and Kanban sign-in methods are not changed.
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onCloseConnection}>Close</Button>
          <Button color="warning" disabled={isDisconnecting} onClick={onConfirmDisconnect} variant="outlined">
            Disconnect
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog onClose={isDisconnecting ? undefined : onCloseDisconnect} open={disconnectOpen}>
        <DialogTitle>Disconnect Microsoft To Do?</DialogTitle>
        <DialogContent>
          {error && <Alert severity="warning" sx={{ mb: 1.5 }}>{error}</Alert>}
          <Typography color="text.secondary">
            Kanban Tasker will stop accessing this Microsoft To Do account for imports. Imported Kanban tasks stay in Kanban.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button disabled={isDisconnecting} onClick={onCloseDisconnect}>Cancel</Button>
          <Button color="warning" disabled={isDisconnecting} onClick={onDisconnect} variant="contained">
            Disconnect
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
