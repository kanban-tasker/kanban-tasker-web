import { Box, Button, Chip, Stack, Typography } from '@mui/material';
import { ArrowRight, ListChecks } from 'lucide-react';
import { Link } from 'react-router';

export function AccountImportSection() {
  return (
    <Box className="account-card account-section-wide account-jump-target" id="account-imports" tabIndex={-1} role="region" aria-labelledby="account-imports-heading">
      <ListChecks aria-hidden="true" size={24} />
      <div>
        <Typography id="account-imports-heading" variant="h2">Import &amp; integrations</Typography>
        <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Typography component="h3" sx={{ fontSize: '1rem', fontWeight: 650 }}>Microsoft To Do</Typography>
          <Chip label="Beta" size="small" variant="outlined" />
        </Stack>
        <Typography color="text.secondary" variant="body2">
          Bring selected tasks into your Kanban boards. Imported tasks are independent copies, not an ongoing sync.
        </Typography>
        <Typography color="text.secondary" variant="body2">
          Import is included with Personal. You can also manage an existing connection here.
        </Typography>
        <Button component={Link} to="/microsoft-todo" endIcon={<ArrowRight aria-hidden="true" size={17} />} sx={{ alignSelf: 'flex-start', maxWidth: '100%', whiteSpace: 'normal' }} variant="outlined">
          Import from Microsoft To Do
        </Button>
      </div>
    </Box>
  );
}
