import { Button, Stack } from '@mui/material';

export function CatalogWindowActions({ state, previous, start, label }: {
  state: { hasPrevious: boolean; loading: boolean } | null;
  previous: () => unknown;
  start: () => unknown;
  label: string;
}) {
  if (!state?.hasPrevious) return null;
  return <Stack direction="row" spacing={1}>
    <Button disabled={state.loading} onClick={() => void previous()}>Earlier {label}</Button>
    <Button disabled={state.loading} onClick={() => void start()}>Start of {label}</Button>
  </Stack>;
}
