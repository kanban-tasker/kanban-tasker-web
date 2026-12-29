import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Chip,
  DialogContentText,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { Check, Pencil, Plus, Tags, Trash2 } from 'lucide-react';
import { createContext, memo, useContext, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import type { TaskTagDto } from '../models/kanban';
import { joinTags, splitTags } from '../features/shared/taskUtils';
import { readableTextColor } from '../features/shared/tagColor';
import type { KanbanApi } from '../services/kanbanApi';
import type { TagMutationAdmission } from '../models/tagPaging';
import { useTagAuthorityRetirement, useTagColors } from '../features/tags/TagColors';
import { TagCatalogList, TagWindowActions, useTagViewport, useTagViewportRestore } from '../features/tags/TagCatalogList';
import { useTagWindow, type TagWindowState } from '../features/tags/useTagWindow';

const palette = ['#4F8EF7', '#22C55E', '#F59E0B', '#EF4444', '#A855F7', '#06B6D4', '#EC4899', '#64748B'];

type TagEditorProps = {
  api?: KanbanApi;
  workspaceId?: number;
  catalog: TaskTagDto[];
  onChange: (tags: string) => void;
  onDeleteTag: (tag: TaskTagDto, removeFromTasks: boolean, admission?: TagMutationAdmission) => Promise<void>;
  onSaveTag: (tag: TaskTagDto, admission?: TagMutationAdmission) => Promise<TaskTagDto | void>;
  value?: string;
};

export function TagEditor(props: TagEditorProps) {
  return props.api && props.workspaceId ? <CloudTagEditor {...props} api={props.api} workspaceId={props.workspaceId} /> : <LocalTagEditor {...props} />;
}

function LocalTagEditor({ catalog, onChange, onDeleteTag, onSaveTag, value }: TagEditorProps) {
  const [isManagerOpen, setIsManagerOpen] = useState(false);
  const selectedTags = splitTags(value);
  const tagNames = useMemo(() => catalog.map((tag) => tag.name), [catalog]);
  const colorByName = useMemo(() => new Map(catalog.map((tag) => [tag.name.toLowerCase(), tag.colorHex])), [catalog]);
  const removeSelectedTag = (tagName: string) => {
    onChange(joinTags(selectedTags.filter((tag) => tag.toLowerCase() !== tagName.toLowerCase())));
  };

  return (
    <Stack className="task-tag-editor" spacing={1}>
      <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
        <Typography sx={{ fontWeight: 700 }}>Tags</Typography>
        <Button onClick={() => setIsManagerOpen(true)} size="small" startIcon={<Tags size={15} />} variant="text">
          Manage tags
        </Button>
      </Stack>
      <Autocomplete
        freeSolo
        multiple
        className="tag-autocomplete"
        onChange={(_, nextValue) => onChange(joinTags(nextValue.map((item) => item.trim()).filter(Boolean)))}
        options={tagNames}
        renderValue={() => null}
        renderInput={(params) => <TextField {...params} label="Tags" placeholder={selectedTags.length ? 'Search or create another tag' : 'Search or create tags'} />}
        value={selectedTags}
      />
      {selectedTags.length > 0 ? (
        <Box className="tag-selected-chip-row">
          {selectedTags.map((tagName) => (
            <Chip
              key={tagName}
              label={tagName}
              onDelete={() => removeSelectedTag(tagName)}
              size="small"
              sx={chipSx(colorByName.get(tagName.toLowerCase()))}
            />
          ))}
        </Box>
      ) : (
        <Typography className="tag-empty-helper">No tags selected yet. Search above to add or create one.</Typography>
      )}
      <ManageTagsDialog
        catalog={catalog}
        onClose={() => setIsManagerOpen(false)}
        onDeleteTag={onDeleteTag}
        onSaveTag={onSaveTag}
        open={isManagerOpen}
      />
    </Stack>
  );
}

const TagSuggestions = createContext<ReturnType<typeof useTagWindow> | null>(null);
function TagSuggestionPaper({ children, ...props }: ComponentProps<typeof Paper>) {
  const discovery = useContext(TagSuggestions);
  return <Paper {...props} data-tag-popup>
    {children}
    {discovery && <Box sx={{ p: 1 }} onMouseDown={event => event.preventDefault()}><TagWindowActions discovery={discovery} /></Box>}
  </Paper>;
}

function CloudTagEditor({ api, workspaceId, catalog, onChange, onDeleteTag, onSaveTag, value }: TagEditorProps & { api: KanbanApi; workspaceId: number }) {
  const [isManagerOpen, setIsManagerOpen] = useState(false), [open, setOpen] = useState(false);
  const [query, setQuery] = useState(''), [error, setError] = useState(''), [revision, setRevision] = useState(0);
  const selectedTags = splitTags(value), colorFor = useTagColors(selectedTags, catalog, workspaceId);
  const viewport = useTagViewport();
  const discovery = useTagWindow(api, workspaceId, query.trim(), open, viewport.bookmark, revision);
  useTagViewportRestore(discovery.state, viewport);
  const change = (names: string[]) => {
    const tags = joinTags(names);
    if (tags.length > 2000) {
      setError('Tags must fit within 2,000 characters. Your selection is unchanged.');
      return;
    }
    setError('');
    onChange(tags);
  };
  return <Stack className="task-tag-editor" spacing={1}>
    <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
      <Typography sx={{ fontWeight: 700 }}>Tags</Typography>
      <Button onClick={() => setIsManagerOpen(true)} size="small" startIcon={<Tags size={15} />}>Manage tags</Button>
    </Stack>
    <TagSuggestions.Provider value={discovery}>
      <Autocomplete freeSolo multiple className="tag-autocomplete" value={selectedTags} open={open}
        onOpen={() => setOpen(true)} onClose={() => setOpen(false)}
        inputValue={query} onInputChange={(_, next, reason) => { if (reason !== 'reset') setQuery(next); }}
        options={(discovery.state?.items ?? []).map(tag => tag.name)} filterOptions={options => options}
        onChange={(_, next) => change(next.map(name => name.trim()).filter(Boolean))} renderValue={() => null}
        slots={{ paper: TagSuggestionPaper }} slotProps={{ listbox: { ref: (node: HTMLElement | null) => { viewport.list.current = node; },
          sx: { maxHeight: 240 }, onWheel: viewport.input, onPointerDown: viewport.input, onTouchStart: viewport.input, onKeyDown: viewport.input } }}
        renderOption={(props, name) => <li {...props} data-tag-id={discovery.state?.items.find(tag => tag.name === name)?.id}>{name}</li>}
        renderInput={params => <TextField {...params} label="Tags" placeholder="Search or create tags" />} />
    </TagSuggestions.Provider>
    {(error || discovery.state?.error) && <Alert severity="warning">{error || discovery.state?.error}</Alert>}
    <Box className="tag-selected-chip-row">{selectedTags.map(name => <Chip key={name} label={name} size="small"
      title={colorFor(name) ? undefined : 'No catalog color yet. Saving creates the tag; Manage tags lets you choose its color.'}
      sx={chipSx(colorFor(name))} onDelete={() => change(selectedTags.filter(tag => tag.toLowerCase() !== name.toLowerCase()))} />)}</Box>
    {!selectedTags.length && <Typography className="tag-empty-helper">No tags selected yet. Search above to add or create one.</Typography>}
    <ManageTagsDialog api={api} workspaceId={workspaceId} catalog={[]} open={isManagerOpen} onClose={() => setIsManagerOpen(false)}
      onSaveTag={async (tag, admission) => {
        const saved = await onSaveTag(tag, admission);
        if (!admission || (admission.ownerCurrent ?? admission.current)()) setRevision(current => current + 1);
        return saved;
      }}
      onDeleteTag={async (tag, remove, admission) => {
        await onDeleteTag(tag, remove, admission);
        if (!admission || (admission.ownerCurrent ?? admission.current)()) setRevision(current => current + 1);
      }} />
  </Stack>;
}

type ManageTagsDialogProps = {
  api?: KanbanApi;
  workspaceId?: number;
  catalog: TaskTagDto[];
  onClose: () => void;
  onDeleteTag: (tag: TaskTagDto, removeFromTasks: boolean, admission?: TagMutationAdmission) => Promise<void>;
  onSaveTag: (tag: TaskTagDto, admission?: TagMutationAdmission) => Promise<TaskTagDto | void>;
  open: boolean;
};

function ManageTagsDialog({ api, workspaceId = 0, catalog, onClose, onDeleteTag, onSaveTag, open }: ManageTagsDialogProps) {
  const retireAuthority = useTagAuthorityRetirement();
  const [editing, setEditing] = useState<TaskTagDto | null>(null);
  const [name, setName] = useState('');
  const [colorHex, setColorHex] = useState(palette[0]);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [tagPendingDelete, setTagPendingDelete] = useState<TaskTagDto | null>(null);
  const [page, setPage] = useState<TagWindowState | null>(null), [revision, setRevision] = useState(0);
  const [pending, setPending] = useState(false), [authorityLost, setAuthorityLost] = useState(false);
  const [selectionInvalid, setSelectionInvalid] = useState(false);
  const owner = useMemo(() => ({}), [api, workspaceId, open]);
  const currentOwner = useRef(owner);
  currentOwner.current = owner;
  const editIntent = useRef(0), operation = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!api) return;
    setSelectionInvalid(Boolean(editing) || selectionInvalid);
    setEditing(null);
    setTagPendingDelete(null);
    setStatus('');
    setPage(null);
    setAuthorityLost(false);
    setPending(false);
    return () => {
      operation.current?.abort();
      operation.current = null;
    };
  }, [owner]);

  useEffect(() => {
    if (api && page?.accessDenied) {
      setSelectionInvalid(previous => previous || Boolean(editing));
      setEditing(null);
      setTagPendingDelete(null);
    }
  }, [api, page?.accessDenied]);

  const ready = !api || Boolean(open && page?.loaded && !page.accessDenied && !authorityLost && !selectionInvalid && !pending);

  const filtered = catalog.filter((tag) => !query.trim() || tag.name.toLowerCase().includes(query.trim().toLowerCase()));
  const normalizedColor = normalizeHex(colorHex);

  const startEdit = (tag: TaskTagDto) => {
    setSelectionInvalid(false);
    editIntent.current++;
    setEditing(tag);
    setName(tag.name);
    setColorHex(tag.colorHex || palette[0]);
    setStatus('');
  };

  const startCreate = () => {
    setSelectionInvalid(false);
    editIntent.current++;
    setEditing(null);
    setName(query.trim());
    setColorHex(palette[0]);
    setStatus('');
  };

  const save = async () => {
    if (!name.trim()) {
      setStatus('Enter a tag name.');
      return;
    }
    if (!normalizedColor) {
      setStatus('Choose a valid hex color.');
      return;
    }

    await mutate(async admission => {
      const saved = await onSaveTag({
        colorHex: normalizedColor,
        id: editing?.id ?? 0,
        name: name.trim(),
        normalizedName: editing?.normalizedName,
        workspaceId: editing?.workspaceId,
      }, admission);
      if (admission && !admission.current()) return;
      if (saved) {
        setEditing(saved);
        setName(saved.name);
        setColorHex(saved.colorHex || normalizedColor);
      }
      setStatus('Tag saved.');
    }, editing);
  };

  const deleteTag = async () => {
    if (!editing) {
      return;
    }

    await mutate(async admission => {
      await onDeleteTag(editing, true, admission);
      if (admission && !admission.current()) return;
      setTagPendingDelete(null);
      setEditing(null);
      setName('');
      setStatus('Tag deleted.');
    }, editing);
  };

  const mutate = async (write: (admission?: TagMutationAdmission) => Promise<void>, selected: TaskTagDto | null) => {
    if (!ready || operation.current) return;
    if (!api) {
      await write();
      return;
    }
    const captured = owner, intent = editIntent.current, request = new AbortController();
    operation.current = request;
    const ownerCurrent = () => currentOwner.current === captured && !request.signal.aborted;
    const current = () => ownerCurrent() && editIntent.current === intent;
    setPending(true);
    setStatus('');
    let ambiguous = false;
    try {
      if (selected) {
        let proof;
        try { proof = await api.getTagsPage(workspaceId, '', null, request.signal, { anchorTagId: selected.id }); }
        catch (failure) {
          if ((failure as { status?: number }).status !== 404) throw failure;
          ambiguous = true;
          await api.getTagsPage(workspaceId, '', null, request.signal);
          ambiguous = false;
          if (current()) setSelectionInvalid(true);
          throw new Error('The selected tag no longer exists. Choose a current catalog tag; your draft is preserved.');
        }
        if (!proof.collectionVersion?.trim() || !proof.isAnchoredWindow || proof.items[0]?.id !== selected.id
          || proof.items[0].workspaceId !== workspaceId) throw new Error('The selected tag did not match its current catalog metadata.');
      } else await api.getTagSelection(workspaceId, '', request.signal);
      if (!current()) return;
      await write({ signal: request.signal, current, ownerCurrent });
      if (ownerCurrent()) setRevision(value => value + 1);
    } catch (failure) {
      if (currentOwner.current !== captured || request.signal.aborted) return;
      if (ambiguous || [401, 402, 403, 404].includes((failure as { status?: number }).status ?? 0)) {
        const denied = failure as { status?: number; retryAfterMs?: number };
        retireAuthority(workspaceId, denied.status === 429 ? Date.now() + Math.max(1000, denied.retryAfterMs ?? 60_000) : undefined);
        setSelectionInvalid(Boolean(selected));
        setAuthorityLost(true);
        setEditing(null);
        setTagPendingDelete(null);
        setPage(null);
      }
      if (current()) setStatus(failure instanceof Error ? failure.message : 'Tag operation could not complete.');
    } finally {
      if (operation.current === request) operation.current = null;
      if (currentOwner.current === captured) setPending(false);
    }
  };

  return (
    <>
    <Dialog fullWidth maxWidth="md" onClose={onClose} open={open}>
      <DialogTitle>Manage tags</DialogTitle>
      <DialogContent>
        <Box className="tag-manager">
          <Stack spacing={1.5} className="tag-manager-list">
            {!api && <TextField label="Search tags" onChange={(event) => setQuery(event.target.value)} size="small" value={query} />}
            <Button onClick={startCreate} startIcon={<Plus size={16} />} variant="outlined">
              New tag
            </Button>
            {api ? <TagCatalogList api={api} workspaceId={workspaceId} query={query} onQuery={setQuery} selectedId={editing?.id}
              enabled={open && !authorityLost} revision={revision} onState={setPage} onSelect={startEdit} /> : <Stack spacing={1} className="tag-manager-scroll">
              {filtered.map((tag) => (
                <button className={editing?.id === tag.id ? 'tag-manager-row active' : 'tag-manager-row'} key={tag.id} onClick={() => startEdit(tag)} type="button">
                  <span className="tag-color-dot" style={{ backgroundColor: tag.colorHex }} />
                  <span className="tag-manager-name">{tag.name}</span>
                  <Pencil size={14} />
                </button>
              ))}
              {filtered.length === 0 && <Alert severity="info">No matching tags.</Alert>}
            </Stack>}
            {authorityLost && <Alert severity="warning" action={<Button onClick={() => { setAuthorityLost(false); setRevision(value => value + 1); }}>Retry tags</Button>}>Tag authority could not be confirmed. Your draft is preserved.</Alert>}
          </Stack>

          <Stack spacing={2} className="tag-manager-editor">
            <Typography variant="h2">{editing ? 'Edit catalog tag' : 'Create catalog tag'}</Typography>
            <TextField label="Name" onChange={(event) => { editIntent.current++; setName(event.target.value); }} value={name} />
            <TagColorEditor colorHex={colorHex} name={name} onCommitColor={color => { editIntent.current++; setColorHex(color); }} />
            <Stack direction="row" spacing={1}>
              <Button disabled={!ready || !name.trim() || !normalizedColor} onClick={save} variant="contained">
                Save tag
              </Button>
              <Button color="error" disabled={!ready || !editing} onClick={() => editing && setTagPendingDelete(editing)} startIcon={<Trash2 size={16} />} variant="outlined">
                Delete
              </Button>
            </Stack>
            {status && <Alert severity={status === 'Tag saved.' || status === 'Tag deleted.' ? 'success' : 'warning'}>{status}</Alert>}
          </Stack>
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Done</Button>
      </DialogActions>
    </Dialog>
    <Dialog onClose={() => setTagPendingDelete(null)} open={Boolean(tagPendingDelete)}>
      <DialogTitle>Delete tag?</DialogTitle>
      <DialogContent>
        <DialogContentText>
          Delete "{tagPendingDelete?.name}" and remove it from existing tasks. This will not delete any tasks.
        </DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setTagPendingDelete(null)}>Cancel</Button>
        <Button color="error" disabled={!ready} onClick={deleteTag} startIcon={<Trash2 size={16} />} variant="contained">
          Delete tag
        </Button>
      </DialogActions>
    </Dialog>
    </>
  );
}

type TagColorEditorProps = {
  colorHex: string;
  name: string;
  onCommitColor: (colorHex: string) => void;
};

const TagColorEditor = memo(function TagColorEditor({ colorHex, name, onCommitColor }: TagColorEditorProps) {
  const [draftColor, setDraftColor] = useState(colorHex);
  const frameRef = useRef<number | null>(null);
  const normalizedDraft = normalizeHex(draftColor);
  const colorError = draftColor.trim().length > 0 && !normalizedDraft;

  useEffect(() => {
    setDraftColor(colorHex);
  }, [colorHex]);

  useEffect(
    () => () => {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
      }
    },
    [],
  );

  const updateDraftDuringDrag = (nextColor: string) => {
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
    }

    frameRef.current = requestAnimationFrame(() => {
      setDraftColor(nextColor.toUpperCase());
      frameRef.current = null;
    });
  };

  const commitColor = (nextColor = draftColor) => {
    const normalized = normalizeHex(nextColor);
    if (normalized) {
      setDraftColor(normalized);
      onCommitColor(normalized);
    }
  };

  const commitTextColor = (value: string) => {
    const formatted = formatHexInput(value);
    setDraftColor(formatted);
    onCommitColor(formatted);
  };

  return (
    <Box className="tag-color-editor">
      <Box className="tag-color-editor-head">
        <Box className="tag-native-color-wrap">
          <input
            aria-label="Choose tag color"
            className="tag-native-color-input"
            onBlur={() => commitColor()}
            onChange={(event) => commitColor(event.currentTarget.value)}
            onInput={(event) => updateDraftDuringDrag(event.currentTarget.value)}
            type="color"
            value={normalizedDraft || palette[0]}
          />
        </Box>
        <Stack spacing={0.5} sx={{ minWidth: 0 }}>
          <Typography sx={{ fontWeight: 700 }}>Tag color</Typography>
          <Typography color="text.secondary" variant="body2">
            Drag the picker smoothly, choose a swatch, or enter a hex value.
          </Typography>
        </Stack>
      </Box>

      <Stack className="tag-color-swatch-row" direction="row">
        {palette.map((color) => (
          <IconButton
            aria-label={`Use ${color}`}
            className={(normalizedDraft ?? '').toLowerCase() === color.toLowerCase() ? 'tag-color-swatch active' : 'tag-color-swatch'}
            key={color}
            onClick={() => {
              setDraftColor(color);
              onCommitColor(color);
            }}
            sx={{ backgroundColor: color }}
          >
            {(normalizedDraft ?? '').toLowerCase() === color.toLowerCase() && <Check size={15} />}
          </IconButton>
        ))}
      </Stack>

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { sm: 'center' } }}>
        <TextField
          error={colorError}
          helperText={colorError ? 'Use a valid color like #4F8EF7.' : ' '}
          label="Color hex"
          onBlur={() => commitColor()}
          onChange={(event) => commitTextColor(event.target.value)}
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <span className="tag-color-dot" style={{ backgroundColor: normalizedDraft || '#E7F0FF' }} />
                </InputAdornment>
              ),
            },
          }}
          value={draftColor}
        />
        <Box className="tag-preview">
          <Typography color="text.secondary" variant="caption">
            Preview
          </Typography>
          <Chip label={name.trim() || 'Tag name'} size="small" sx={chipSx(normalizedDraft || palette[0])} />
        </Box>
      </Stack>
    </Box>
  );
});

export function chipSx(colorHex?: string) {
  const textColor = colorHex ? readableTextColor(colorHex) : 'text.primary';
  return {
    backgroundColor: colorHex || 'action.selected',
    borderColor: colorHex || 'divider',
    color: textColor,
    fontWeight: 650,
    maxWidth: 210,
    '& .MuiChip-deleteIcon': {
      color: colorHex ? colorMix(textColor, colorHex) : 'text.secondary',
      '&:hover': {
        color: textColor,
      },
    },
    '& .MuiChip-label': {
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    },
  };
}

function normalizeHex(value: string) {
  const trimmed = value.trim();
  const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  return /^#[0-9a-fA-F]{6}$/.test(withHash) ? withHash.toUpperCase() : '';
}

function formatHexInput(value: string) {
  const trimmed = value.trim().replace(/[^#a-fA-F0-9]/g, '');
  if (!trimmed) {
    return '';
  }

  const withoutHash = trimmed.replaceAll('#', '').slice(0, 6).toUpperCase();
  return `#${withoutHash}`;
}

function colorMix(foreground: string, background: string) {
  return foreground === '#ffffff'
    ? 'rgba(255, 255, 255, 0.72)'
    : background;
}
