import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Stack, Typography } from '@mui/material';
import type { KanbanApi } from '../../services/kanbanApi';
import type { AiConversationActionDto } from '../../models/kanban';
import { usePendingActionPages, type ActionPageSeek } from './usePendingActionPages';

/** Saved action IDs, not loaded chat messages, own recovery. Reading never executes a tool. */
export function PendingConversationActions({ api, workspaceId, conversationId, disabled, onApplied }: {
  api: KanbanApi; workspaceId: number; conversationId: number; disabled: boolean;
  onApplied: (action: AiConversationActionDto) => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const [uncertain, setUncertain] = useState<Set<number>>(new Set());
  const mutation = useRef(false);
  const owner = useRef({ api, workspaceId, conversationId });
  const identity = useRef(owner.current);
  if (owner.current.api !== api || owner.current.workspaceId !== workspaceId || owner.current.conversationId !== conversationId)
    owner.current = { api, workspaceId, conversationId };
  useEffect(() => {
    identity.current = owner.current;
    setOpen(false);
    setBusy(null);
    setNotice('');
    setUncertain(new Set());
    mutation.current = false;
    return () => { identity.current = { api, workspaceId: -1, conversationId: -1 }; };
  }, [api, workspaceId, conversationId]);
  const load = useCallback((seek: ActionPageSeek, signal: AbortSignal) =>
    api.getAiPendingActionsPage(conversationId, workspaceId, seek.cursor, signal, seek),
  [api, workspaceId, conversationId]);
  // Discover unfinished actions once when this conversation becomes idle. No polling or execution.
  const page = usePendingActionPages(disabled ? null : load);
  // Keep sent IDs for this owner even when paging or collapsing hides them. An
  // uncertain response must never become resumable merely by revisiting its page.
  const execute = async (action: AiConversationActionDto) => {
    if (disabled || mutation.current || action.status !== 'pending' || uncertain.has(action.id)) return;
    const expected = owner.current;
    const current = () => owner.current === expected && identity.current === expected;
    mutation.current = true;
    setBusy(action.id);
    setNotice('');
    // Do not automatically repeat an uncertain tool call, even if an old page still says pending.
    setUncertain(previous => new Set(previous).add(action.id));
    try {
      const response = await api.executeAiConversationAction(conversationId, action.id, workspaceId);
      if (!current()) return;
      if (response.action.id !== action.id) throw new Error('The saved action result did not match this request.');
      setNotice(response.result.success ? response.result.content || 'Saved action completed.'
        : response.result.content || 'This action could not be completed. Check its saved status.');
      if (response.result.success) await onApplied(response.action);
      if (current()) {
        await page.beginning();
        if (current() && response.result.success) setNotice('');
      }
    } catch (failure) {
      if (current()) setNotice(`${failure instanceof Error ? failure.message : 'The action result is not confirmed.'} Check saved status before taking further action. This request will not be repeated automatically.`);
    } finally {
      if (current()) {
        mutation.current = false;
        setBusy(null);
      }
    }
  };
  const owned = identity.current === owner.current;
  const hasActions = Boolean(page.state?.items.length);
  const hasIssue = Boolean(page.state?.error || notice);
  if (!owned || (!hasActions && !hasIssue)) return null;

  const uncertainAction = page.state?.items.some(action => action.status === 'execution_unknown'
    || (action.id !== busy && uncertain.has(action.id)));
  const summary = busy !== null ? 'Applying this action...' : uncertainAction
    ? "We couldn't confirm whether these changes completed. Check your board before trying again."
    : hasActions ? 'This chat has unfinished actions.'
    : notice || "We couldn't check unfinished actions. Check their status before repeating a request.";

  return <Stack spacing={1}>
    <Alert severity={uncertainAction || page.state?.error ? 'warning' : 'info'}
      action={<Button color="inherit" size="small" aria-expanded={open}
        disabled={disabled || busy !== null} onClick={() => setOpen(value => !value)}>
        {open ? 'Hide details' : 'Review'}
      </Button>}>
      {summary}
    </Alert>
    {open && <>
      <Typography variant="body2">Review unfinished actions from this chat, including older messages. Only Resume runs an action.</Typography>
      {notice && hasActions && <Alert severity="info">{notice}</Alert>}
      {page.state?.error && <Alert severity="warning">{page.state.error}</Alert>}
      {page.state?.loaded && hasActions && <Typography variant="body2" role="status">
        {page.state.items.length} of {page.state.totalCount} unfinished actions shown
      </Typography>}
      {(page.state?.items ?? []).map(action => <Stack key={action.id} data-saved-action-id={action.id} spacing={0.5}>
        <Typography>{action.description || action.name}</Typography>
        <Typography variant="body2">{action.status === 'execution_unknown'
          ? 'We could not confirm whether this change completed. Check your board before trying again.'
          : action.status === 'executing' || action.id === busy ? 'This action is processing. Check its status later.'
          : uncertain.has(action.id) ? 'A request was sent, but its result is not confirmed. Check your board and the action status; do not repeat it.' : 'This action has not started. You can resume it.'}</Typography>
        {action.status === 'pending' && <Button disabled={disabled || busy !== null || page.state?.loading || uncertain.has(action.id)}
          onClick={() => void execute(action)}>Resume saved action {action.id}</Button>}
      </Stack>)}
      {(page.state?.hasPrevious || page.state?.hasMore) && <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }}>
        {page.state.hasPrevious && <Button disabled={disabled || busy !== null || page.state.loading}
          onClick={() => void page.previous()}>Earlier actions</Button>}
        {page.state.hasPrevious && <Button disabled={disabled || busy !== null || page.state.loading}
          onClick={() => void page.beginning()}>First actions</Button>}
        {page.state.hasMore && <Button disabled={disabled || busy !== null || page.state.loading}
          onClick={() => void page.more()}>{page.state.error ? 'Retry actions' : 'More actions'}</Button>}
      </Stack>}
      <Button disabled={disabled || busy !== null || page.state?.loading} onClick={() => void page.refresh()}>Check action status</Button>
    </>}
  </Stack>;
}
