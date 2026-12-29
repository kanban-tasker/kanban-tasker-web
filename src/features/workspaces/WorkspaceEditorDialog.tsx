import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField } from '@mui/material';
import { useId } from 'react';
import { useDialogInputFocus } from '../shared/useDialogInputFocus';

export interface WorkspaceDraft {
  name: string;
  description: string;
}

export function WorkspaceEditorDialog({
  draft,
  error,
  isBusy,
  saveDisabled = false,
  mode,
  onChange,
  onClose,
  onSave,
  open,
}: {
  draft: WorkspaceDraft;
  error: string;
  isBusy: boolean;
  saveDisabled?: boolean;
  mode: 'create' | 'edit';
  onChange: (draft: WorkspaceDraft) => void;
  onClose: () => void;
  onSave: () => void;
  open: boolean;
}) {
  const formId = useId();
  const nameInput = useDialogInputFocus();
  const canSave = !isBusy && !saveDisabled && Boolean(draft.name.trim());

  return (
    <Dialog fullWidth maxWidth="sm" onClose={onClose} open={open} slotProps={{ transition: { onEntered: nameInput.onEntered } }}>
      <DialogTitle>{mode === 'edit' ? 'Edit workspace' : 'Create workspace'}</DialogTitle>
      <DialogContent>
        <Box className="workspace-dialog-fields" component="form" id={formId} onSubmit={(event) => {
          event.preventDefault();
          if (canSave) onSave();
        }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField
            disabled={isBusy}
            inputRef={nameInput.inputRef}
            error={Boolean(error)}
            fullWidth
            label="Workspace name"
            onChange={(event) => onChange({ ...draft, name: event.target.value })}
            placeholder="e.g. Studio projects"
            slotProps={{ htmlInput: { 'aria-required': true, maxLength: 160 } }}
            value={draft.name}
          />
          <TextField
            disabled={isBusy}
            fullWidth
            label="Description"
            minRows={3}
            multiline
            onChange={(event) => onChange({ ...draft, description: event.target.value })}
            placeholder="What belongs in this workspace? (optional)"
            slotProps={{ htmlInput: { maxLength: 500 } }}
            value={draft.description}
          />
        </Box>
      </DialogContent>
      <DialogActions>
        <Button disabled={isBusy} onClick={onClose}>Cancel</Button>
        <Button disabled={!canSave} form={formId} type="submit" variant="contained">
          {mode === 'edit' ? 'Save' : 'Create'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
