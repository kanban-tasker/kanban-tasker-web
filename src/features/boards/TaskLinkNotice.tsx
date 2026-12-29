import { Alert, Box, Button } from '@mui/material';
import type { TaskLinkFailure } from './taskLinkFailure';

type Props = {
  failure: TaskLinkFailure;
  onDismiss: () => void;
  onRetry: () => void;
};

export function TaskLinkNotice({ failure, onDismiss, onRetry }: Props) {
  return (
    <Alert severity="warning" sx={{ m: 2, flexShrink: 0 }}>
      {failure.message}
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 1 }}>
        {failure.canRetry && <Button color="inherit" size="small" onClick={onRetry}>Retry task link</Button>}
        <Button color="inherit" size="small" onClick={onDismiss}>Return to boards</Button>
      </Box>
    </Alert>
  );
}
