import { useEffect, useState } from 'react';
import { Box, Button, Typography } from '@mui/material';
import { ArrowUpRight, Blocks } from 'lucide-react';
import { apiBaseUrl, type KanbanApi } from '../../services/kanbanApi';

type Availability = { api: KanbanApi; available: boolean };

/** Availability is a presentation hint; the management page rechecks session and access. */
export function ConnectedAppsSection({ api }: { api: KanbanApi }) {
  const [availability, setAvailability] = useState<Availability | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setAvailability(null);
    void api.isMcpConnectionManagementAvailable(controller.signal)
      .then(available => {
        if (active) setAvailability({ api, available });
      })
      .catch(() => {
        if (active) setAvailability({ api, available: false });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [api]);

  if (availability?.api !== api || !availability.available) return null;

  return (
    <Box className="account-card account-connected-apps">
      <Blocks size={24} aria-hidden="true" />
      <div className="billing-card-content">
        <Typography variant="h2">Connected apps</Typography>
        <Typography color="text.secondary" variant="body2">
          Review connected apps and remove access you no longer need.
        </Typography>
      </div>
      <Button component="a" href={`${apiBaseUrl}/mcp/connections`} referrerPolicy="no-referrer"
        variant="outlined" endIcon={<ArrowUpRight size={16} />}>
        Manage connected apps
      </Button>
    </Box>
  );
}
