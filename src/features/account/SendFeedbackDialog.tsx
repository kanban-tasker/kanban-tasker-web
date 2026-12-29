import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DeleteIcon from '@mui/icons-material/Delete';
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import { Alert, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, FormControlLabel, IconButton, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { env } from '../../config/env';
import type { FeedbackScreenshotConfigDto } from '../../models/kanban';
import { KanbanApiError, type KanbanApi } from '../../services/kanbanApi';
import { uploadAzureBlobDirect } from '../../utils/azureBlobUpload';

const feedbackCategories = [
  { label: 'Bug', value: 'bug' },
  { label: 'Feature request', value: 'feature_request' },
  { label: 'Billing/account', value: 'billing_account' },
  { label: 'Question/help', value: 'question_help' },
  { label: 'Other', value: 'other' },
];
const maxFeedbackLength = 8000;
const defaultConfig: FeedbackScreenshotConfigDto = {
  acceptedContentTypes: ['image/png', 'image/jpeg', 'image/webp'], available: false,
  enabled: true, maxImageSizeBytes: 5_242_880, maxImages: 3, maxTotalSizeBytes: 15_728_640,
};

type ScreenshotDraft = { id: string; file: File; hash: string; previewUrl: string; error?: string };

export function SendFeedbackDialog({ accountEmail, billingDisabled, api, currentPage, onClose, onSent, open, selectedWorkspaceId }: {
  accountEmail: string; billingDisabled: boolean; api: KanbanApi; currentPage: string; onClose: () => void; onSent: () => void;
  open: boolean; selectedWorkspaceId?: number;
}) {
  const [category, setCategory] = useState('bug');
  const [message, setMessage] = useState('');
  const [canContact, setCanContact] = useState(true);
  const [screenshots, setScreenshots] = useState<ScreenshotDraft[]>([]);
  const [config, setConfig] = useState(defaultConfig);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [fileNotice, setFileNotice] = useState('');
  const [progress, setProgress] = useState('');
  const [submissionId, setSubmissionId] = useState(() => crypto.randomUUID());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const screenshotsRef = useRef(screenshots);
  screenshotsRef.current = screenshots;

  const trimmedMessage = message.trim();
  const isValid = trimmedMessage.length > 0 && trimmedMessage.length <= maxFeedbackLength;
  const characterHelp = useMemo(() => `${message.length.toLocaleString()} / ${maxFeedbackLength.toLocaleString()} characters`, [message.length]);
  const resetSubmissionIdentity = () => { if (!isSubmitting) setSubmissionId(crypto.randomUUID()); };

  useEffect(() => {
    if (!open) return;
    setError('');
    setFileNotice('');
    void api.getFeedbackConfig().then(setConfig).catch(() => setConfig(defaultConfig));
  }, [api, open]);

  useEffect(() => () => {
    abortRef.current?.abort();
    screenshotsRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
  }, []);

  const addFiles = useCallback(async (files: File[]) => {
    if (!config.available || isSubmitting) return;
    const notices: string[] = [];
    const next: ScreenshotDraft[] = [];
    let total = screenshots.reduce((sum, item) => sum + item.file.size, 0);
    const knownHashes = new Set(screenshots.map((item) => item.hash));
    for (const file of files) {
      if (screenshots.length + next.length >= config.maxImages) { notices.push(`${file.name}: only ${config.maxImages} screenshots are allowed.`); continue; }
      if (!config.acceptedContentTypes.includes(file.type)) { notices.push(`${file.name}: choose a PNG, JPG, or WebP image.`); continue; }
      if (file.size > config.maxImageSizeBytes) { notices.push(`${file.name}: exceeds the 5 MB limit.`); continue; }
      if (total + file.size > config.maxTotalSizeBytes) { notices.push(`${file.name}: would exceed the 15 MB total limit.`); continue; }
      const hash = await sha256(file);
      if (knownHashes.has(hash)) { notices.push(`${file.name}: this screenshot is already selected.`); continue; }
      knownHashes.add(hash); total += file.size;
      next.push({ file, hash, id: crypto.randomUUID(), previewUrl: URL.createObjectURL(file) });
    }
    if (next.length > 0) { setScreenshots((current) => [...current, ...next]); resetSubmissionIdentity(); }
    setFileNotice(notices.join(' '));
  }, [config, isSubmitting, screenshots]);

  useEffect(() => {
    if (!open) return;
    const paste = (event: ClipboardEvent) => {
      const images = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith('image/'));
      if (images.length) { event.preventDefault(); void addFiles(images); }
    };
    document.addEventListener('paste', paste);
    return () => document.removeEventListener('paste', paste);
  }, [addFiles, open]);

  const removeScreenshot = (id: string) => {
    setScreenshots((current) => {
      const removed = current.find((item) => item.id === id);
      if (removed) URL.revokeObjectURL(removed.previewUrl);
      return current.filter((item) => item.id !== id);
    });
    resetSubmissionIdentity();
  };

  const close = () => {
    if (isSubmitting) {
      abortRef.current?.abort();
      return;
    }
    onClose();
  };

  const submit = async () => {
    if (!isValid) { setError(trimmedMessage.length === 0 ? 'Write a short message before sending feedback.' : 'Feedback must be 8,000 characters or fewer.'); return; }
    setIsSubmitting(true); setError(''); setProgress('Preparing feedback...');
    const abortController = new AbortController(); abortRef.current = abortController;
    let feedbackId: number | undefined;
    try {
      const submission = await api.createFeedbackSubmission({
        appVersion: env.APP_VERSION || null,
        canContact, category, clientKind: 'react', clientSubmissionId: submissionId, message: trimmedMessage,
        osOrBrowser: navigator.userAgent.slice(0, 500), pageOrView: currentPage.slice(0, 200),
        screenshots: screenshots.map((item, index) => ({ clientAttachmentId: item.id, contentType: item.file.type,
          displayOrder: index + 1, fileName: item.file.name, sha256: item.hash, sizeBytes: item.file.size })),
        workspaceId: selectedWorkspaceId && selectedWorkspaceId > 0 ? selectedWorkspaceId : null,
      });
      feedbackId = submission.feedbackId;
      for (let index = 0; index < submission.uploads.length; index += 1) {
        const upload = submission.uploads[index];
        const item = screenshots.find((candidate) => candidate.id === upload.clientAttachmentId);
        if (!item) throw new Error('A selected screenshot could not be matched to its upload session.');
        setProgress(`Uploading screenshot ${index + 1} of ${submission.uploads.length}...`);
        await uploadAzureBlobDirect(upload, item.file, { signal: abortController.signal });
      }
      setProgress(screenshots.length ? 'Verifying screenshots...' : 'Sending feedback...');
      await api.completeFeedbackSubmission(submission.feedbackId);
      screenshots.forEach((item) => URL.revokeObjectURL(item.previewUrl));
      setCategory('bug'); setMessage(''); setCanContact(true); setScreenshots([]); setProgress('');
      setSubmissionId(crypto.randomUUID()); onSent();
    } catch (exception) {
      if (abortController.signal.aborted) {
        if (feedbackId) await api.cancelFeedbackSubmission(feedbackId).catch(() => undefined);
        setSubmissionId(crypto.randomUUID());
      } else if (exception instanceof KanbanApiError && isTerminalSubmissionError(exception.code)) {
        setSubmissionId(crypto.randomUUID());
      }
      setError(abortController.signal.aborted ? 'Feedback upload was canceled. Your draft is still here.' : exception instanceof Error ? exception.message : 'Feedback could not be sent.');
    } finally { abortRef.current = null; setIsSubmitting(false); setProgress(''); }
  };

  return (
    <Dialog fullWidth maxWidth="sm" onClose={close} open={open}>
      <DialogTitle>Send feedback</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <DialogContentText>Tell us what happened or what would make Kanban Tasker better.</DialogContentText>
          <TextField disabled={isSubmitting} fullWidth label="Category" onChange={(event) => { setCategory(event.target.value); resetSubmissionIdentity(); }} select value={category}>
            {feedbackCategories.map((option) => <MenuItem key={option.value} value={option.value}>{billingDisabled && option.value === 'billing_account' ? 'Account' : option.label}</MenuItem>)}
          </TextField>
          <TextField disabled={isSubmitting} error={message.length > maxFeedbackLength} fullWidth helperText={characterHelp} label="Message" maxRows={10} minRows={5} multiline onChange={(event) => { setMessage(event.target.value); resetSubmissionIdentity(); }} placeholder="What should we know?" value={message} />

          <Box>
            <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap' }}>
              <Typography sx={{ fontWeight: 700 }}>Screenshots <Box component="span" sx={{ color: 'text.secondary', fontSize: '0.875rem', fontWeight: 400 }}>(optional)</Box></Typography>
              {config.available && (
                <Typography color="text.secondary" variant="caption" role="status">
                  {screenshots.length} of {config.maxImages}
                </Typography>
              )}
            </Stack>
            {!config.available && <Alert severity="info" sx={{ mt: 1 }}>Screenshot uploads are unavailable right now. You can still send text-only feedback.</Alert>}
            {config.available && <Box component="button" type="button" aria-label="Add feedback screenshots" disabled={isSubmitting}
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => { event.preventDefault(); void addFiles(Array.from(event.dataTransfer.files)); }}
              sx={{
                display: 'grid', justifyItems: 'center', gap: 0.5, width: '100%', mt: 1, p: 2,
                border: '1px dashed', borderColor: 'divider', borderRadius: 1.5, bgcolor: 'var(--kt-surface-soft)',
                color: 'text.primary', cursor: 'pointer', textAlign: 'center',
                '&:hover, &:focus-visible': { borderColor: 'primary.main', bgcolor: 'var(--kt-soft-chip)' },
                '&:disabled': { cursor: 'default', opacity: 0.6 },
              }}>
              <UploadFileOutlinedIcon color="primary" />
              <Typography component="span" variant="body2">Drop screenshots here, paste, or choose files</Typography>
              <Typography color="text.secondary" variant="caption">PNG, JPG, or WebP · up to 5 MB each</Typography>
            </Box>}
            <input ref={fileInputRef} hidden multiple accept="image/png,image/jpeg,image/webp" type="file" onChange={(event) => { void addFiles(Array.from(event.target.files ?? [])); event.target.value = ''; }} />
            {screenshots.length > 0 && <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, minmax(0, 1fr))' }, mt: 1 }}>
              {screenshots.map((item, index) => <Box key={item.id} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1.5, minWidth: 0, p: 1 }}>
                <Box alt="" component="img" src={item.previewUrl} sx={{ aspectRatio: '16/9', borderRadius: 1, objectFit: 'cover', width: '100%' }} />
                <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', mt: 0.5 }}>
                  <ImageOutlinedIcon fontSize="small" /><Typography noWrap sx={{ minWidth: 0 }} title={item.file.name} variant="caption">{index + 1}. {item.file.name}</Typography>
                  <IconButton aria-label={`Remove ${item.file.name}`} disabled={isSubmitting} onClick={() => removeScreenshot(item.id)} size="small"><DeleteIcon fontSize="small" /></IconButton>
                </Stack>
                <Typography color="text.secondary" variant="caption">{formatBytes(item.file.size)}</Typography>
              </Box>)}
            </Box>}
            {fileNotice && <Alert severity="warning" sx={{ mt: 1 }}>{fileNotice}</Alert>}
          </Box>

          <FormControlLabel control={<Checkbox checked={canContact} disabled={isSubmitting} onChange={(_, checked) => { setCanContact(checked); resetSubmissionIdentity(); }} />} label="You may contact me about this feedback." />
          <Typography color="text.secondary" variant="body2">{canContact ? `If we follow up, we will use ${accountEmail || 'your Kanban account email'}.` : 'We will not reply directly, but your account is still stored for abuse prevention and support context.'}</Typography>
          {progress && <Stack role="status" direction="row" spacing={1} sx={{ alignItems: 'center' }}><CircularProgress size={18} /><Typography variant="body2">{progress}</Typography></Stack>}
          {error && <Alert severity="warning">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap' }}>
        <Button onClick={close}>{isSubmitting ? 'Cancel upload' : 'Cancel'}</Button>
        <Button disabled={isSubmitting || !isValid} onClick={() => void submit()} variant="contained">{isSubmitting ? 'Sending...' : 'Send feedback'}</Button>
      </DialogActions>
    </Dialog>
  );
}

function isTerminalSubmissionError(code?: string) {
  return code === 'feedback_submission_closed'
    || code === 'feedback_upload_expired'
    || code === 'invalid_feedback_image'
    || code === 'duplicate_feedback_image'
    || code === 'feedback_image_too_large';
}

async function sha256(file: File) {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest)).map((value) => value.toString(16).padStart(2, '0')).join('');
}

function formatBytes(value: number) { return value < 1024 * 1024 ? `${Math.ceil(value / 1024)} KB` : `${(value / 1024 / 1024).toFixed(1)} MB`; }
