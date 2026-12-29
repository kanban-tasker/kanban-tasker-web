import { useEffect, useId, useState } from 'react';
import { Box, IconButton, Stack, TextField, Typography } from '@mui/material';
import { Minus, Plus } from 'lucide-react';
import { normalizeDescriptionLines, useDescriptionLines, writeDescriptionLines, type DescriptionPreviewScope } from './descriptionPreviewPreference';

function DescriptionLineInput({ scope, label }: { scope: DescriptionPreviewScope; label: string }) {
  const id = useId();
  const value = useDescriptionLines(scope);
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = (number: number) => {
    const normalized = normalizeDescriptionLines(number, value);
    writeDescriptionLines(scope, normalized);
    setDraft(String(normalized));
  };
  return <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 2, py: 1.5 }}>
    <Box sx={{ flex: '1 1 220px', minWidth: 0 }}>
      <Typography component="label" htmlFor={id} sx={{ fontWeight: 600 }}>{scope === 'board' ? 'Board cards' : 'Detailed agenda'}</Typography>
      <Typography id={`${id}-hint`} variant="body2" color="text.secondary">
        {scope === 'board' ? 'Description lines shown on board cards.' : 'Description lines in Overview, Today and Calendar. Hidden in Compact.'}
      </Typography>
    </Box>
    <Box sx={{ display: 'flex', alignItems: 'center', flexShrink: 0, border: 1, borderColor: 'divider', borderRadius: 1.5, overflow: 'hidden' }}>
    <IconButton aria-label={`Decrease ${label.toLowerCase()}`} disabled={value <= 1} onClick={() => commit(value - 1)} sx={{ width: 44, height: 44, borderRadius: 0 }}><Minus size={16} /></IconButton>
    <TextField id={id} type="number" size="small" value={draft}
      slotProps={{ htmlInput: { min: 1, max: 10, step: 1, inputMode: 'numeric', 'aria-label': label, 'aria-describedby': `${id}-hint` } }}
      sx={{ width: 56, '& fieldset': { border: 0 }, '& input': { textAlign: 'center', px: 0.5, MozAppearance: 'textfield' }, '& input::-webkit-inner-spin-button, & input::-webkit-outer-spin-button': { WebkitAppearance: 'none', margin: 0 }, '& .Mui-focused': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 } }}
      onChange={event => {
        const text = event.target.value;
        setDraft(text);
        if (/^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= 10) commit(Number(text));
      }}
      onBlur={() => commit(draft.trim() === '' ? value : Number(draft))}
      onKeyDown={event => { if (event.key === 'Enter') commit(draft.trim() === '' ? value : Number(draft)); }} />
    <IconButton aria-label={`Increase ${label.toLowerCase()}`} disabled={value >= 10} onClick={() => commit(value + 1)} sx={{ width: 44, height: 44, borderRadius: 0 }}><Plus size={16} /></IconButton>
    </Box>
  </Box>;
}

export function DescriptionPreviewSettings() {
  return <Stack>
    <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 600 }}>Description preview</Typography>
    <Typography variant="body2" color="text.secondary">Choose 1–10 lines. Open a task to read its full description.</Typography>
    <DescriptionLineInput scope="board" label="Board card lines" />
    <Box sx={{ borderTop: 1, borderColor: 'divider' }}><DescriptionLineInput scope="agenda" label="Detailed agenda lines" /></Box>
  </Stack>;
}
