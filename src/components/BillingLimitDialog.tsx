import { useEffect, useState } from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from '@mui/material';

export type BillingLimitDialogState = {
  billingState?: string;
  feature?: string;
  managementMode?: string;
  message: string;
  provider?: string;
} | null;

type BillingLimitDialogProps = {
  denied: BillingLimitDialogState;
  onClose: () => void;
  onViewPlans?: () => void;
  open: boolean;
};

export function BillingLimitDialog({ denied, onClose, onViewPlans, open }: BillingLimitDialogProps) {
  const [displayedDenied, setDisplayedDenied] = useState(denied);
  useEffect(() => {
    if (denied) {
      setDisplayedDenied(denied);
    }
  }, [denied]);
  const renderedDenied = denied ?? displayedDenied;

  return (
    <Dialog
      fullWidth
      maxWidth="xs"
      onClose={onClose}
      open={open}
      slotProps={{ transition: { onExited: () => setDisplayedDenied(null) } }}
    >
      <DialogTitle>{onViewPlans ? billingDeniedTitle(renderedDenied) : 'Server limit reached'}</DialogTitle>
      <DialogContent>
        <DialogContentText>{onViewPlans ? billingDeniedMessage(renderedDenied) : 'This action exceeds a limit set by your server administrator.'}</DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{onViewPlans ? 'Not now' : 'Close'}</Button>
        {onViewPlans && <Button onClick={onViewPlans} variant="contained">
          View plans
        </Button>}
      </DialogActions>
    </Dialog>
  );
}

function billingDeniedTitle(denied: BillingLimitDialogState) {
  switch (denied?.feature) {
    case 'max_workspaces':
      return 'Workspace limit reached';
    case 'max_boards':
      return 'Board limit reached';
    case 'max_tasks':
      return 'Task limit reached';
    case 'max_lists':
      return 'List limit reached';
    case 'max_list_items':
      return 'List item limit reached';
    case 'attachments.enabled':
    case 'attachments.storage_bytes':
      return 'Attachments require Personal';
    case 'ai_assistant':
    case 'ai_credits':
      return 'Kora AI requires Personal';
    default:
      return denied?.billingState === 'unavailable' ? 'Billing unavailable' : 'Upgrade required';
  }
}

function billingDeniedMessage(denied: BillingLimitDialogState) {
  const message = denied?.message?.trim();
  switch (denied?.feature) {
    case 'max_workspaces':
      return `${message || 'You have reached your workspace limit.'} Subscribe to the Personal plan for higher limits.`;
    case 'max_boards':
      return `${message || 'You have reached your board limit.'} Subscribe to the Personal plan for higher limits.`;
    case 'max_tasks':
      return `${message || 'You have reached your task limit.'} Subscribe to the Personal plan for higher limits.`;
    case 'max_lists':
      return `${message || 'Free Cloud includes up to 3 lists.'} Subscribe to the Personal plan for unlimited lists.`;
    case 'max_list_items':
      return `${message || 'Free Cloud includes up to 30 list items.'} Subscribe to the Personal plan for unlimited list items.`;
    case 'attachments.enabled':
      return `${message || 'Attachments are not included on Free Cloud.'} Subscribe to the Personal plan to upload files.`;
    case 'attachments.storage_bytes':
      return `${message || 'Attachment storage is full.'} Subscribe to the Personal plan or delete attachments to free storage.`;
    case 'ai_assistant':
    case 'ai_credits':
      return `${message || 'Kora AI is not included on Free Cloud.'} Subscribe to the Personal plan to use AI.`;
    default:
      return message || 'Subscribe to the Personal plan to continue.';
  }
}
