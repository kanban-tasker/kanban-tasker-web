import { useEffect, useReducer, useState } from 'react';
import { Alert, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import type { useDeletionRecovery } from './useDeletionRecovery';

export function DeletionRecoveryNotice({ recovery, signedIn }: {
  recovery: ReturnType<typeof useDeletionRecovery>;
  signedIn: boolean;
}) {
  const [, tick] = useReducer(value => value + 1, 0);
  const now = Date.now();
  const hasMarker = Boolean(recovery.marker);
  const [actionError, setActionError] = useState('');
  useEffect(() => {
    if (!hasMarker) return;
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [hasMarker]);
  const remaining = Math.max(0, Math.ceil(((recovery.marker?.retryAt ?? 0) - now) / 1000));
  const attention = recovery.operation?.state === 'reauthorization_required';
  const manual = recovery.operation?.state === 'reconciliation_required';
  const active = !manual && !attention && !recovery.error && Boolean(recovery.marker)
    && now - recovery.marker!.startedAt < 60_000;
  const automatic = active || (recovery.busy && recovery.operation?.state === 'pending');
  const checkLabel = automatic ? 'Checking automatically…' : recovery.busy ? 'Checking status…'
    : remaining ? `Check status (${remaining}s)` : 'Check status';
  const authorize = () => void recovery.authorizeApple().catch(exception => setActionError(String(exception)));
  if (!signedIn && recovery.marker) return <Alert severity="info" sx={{ m: 2 }} action={
    <Button disabled={automatic || recovery.busy || remaining > 0} onClick={() => void recovery.check()}>
      {checkLabel}
    </Button>
  }>
    {manual ? 'Account deletion needs support review. Do not submit another deletion.'
      : 'Account deletion is not yet confirmed. You can check the saved receipt, or sign in to the same account to finish recovery.'}
    {(recovery.error || actionError) && <Typography>{recovery.error || actionError}</Typography>}
  </Alert>;
  return <Dialog open={signedIn && Boolean(recovery.marker)} fullWidth maxWidth="sm" aria-labelledby="deletion-recovery-title">
    <DialogTitle id="deletion-recovery-title">{active ? 'Deleting account…' : 'Account deletion'}</DialogTitle>
    <DialogContent><Stack spacing={2}>
      <Typography role="status">{manual ? 'This deletion needs support review. Do not submit another deletion request.'
        : attention ? 'Continue with Apple again to let the existing deletion finish.'
          : active ? 'Deleting your account and cloud data. Please wait for confirmation.'
            : 'Your account deletion is still processing. Your account has not been deleted yet. Check its status below.'}</Typography>
      {active && <CircularProgress size={24} aria-label={recovery.busy ? "Checking deletion status" : "Deleting account"} />}
      {(recovery.error || actionError) && <Alert severity="warning">{recovery.error || actionError}</Alert>}
      {!signedIn && <Typography color="text.secondary">The saved receipt can check this operation after sign-out. Fresh Apple authorization requires signing in to the same account.</Typography>}
    </Stack></DialogContent>
    <DialogActions>
      {attention && signedIn && <Button disabled={recovery.busy} onClick={recovery.appleReady ? () => void recovery.resume() : authorize}>
        {recovery.appleReady ? 'Resume deletion' : 'Continue with Apple'}
      </Button>}
      <Button disabled={automatic || recovery.busy || remaining > 0} onClick={() => void recovery.check()}>
        {checkLabel}
      </Button>
    </DialogActions>
  </Dialog>;
}
