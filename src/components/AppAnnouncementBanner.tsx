import { Alert, Box, Button } from '@mui/material';
import type { AppAnnouncementDto } from '../models/kanban';

type AppAnnouncementBannerProps = {
  announcement: AppAnnouncementDto;
  onDismiss: () => void;
};

export function AppAnnouncementBanner({ announcement, onDismiss }: AppAnnouncementBannerProps) {
  const severity = announcement.severity === 'critical'
    ? 'error'
    : announcement.severity === 'warning'
      ? 'warning'
      : 'info';
  const actionUrl = normalizeAnnouncementActionUrl(announcement.actionUrl);

  return (
    <Alert
      className="app-announcement-banner"
      onClose={announcement.dismissible ? onDismiss : undefined}
      severity={severity}
      variant="filled"
    >
      <Box className="app-announcement-content">
        <Box className="app-announcement-copy">
          <strong>{announcement.title}</strong>
          <span>{announcement.body}</span>
        </Box>
        {announcement.actionText && actionUrl ? (
          <Button
            className="app-announcement-action"
            component="a"
            href={actionUrl}
            rel="noopener noreferrer"
            size="small"
            target="_blank"
            variant="outlined"
          >
            {announcement.actionText}
          </Button>
        ) : null}
      </Box>
    </Alert>
  );
}

function normalizeAnnouncementActionUrl(value?: string | null) {
  const candidate = value?.trim();
  if (!candidate) {
    return null;
  }

  if (candidate.startsWith('/') && !candidate.startsWith('//')) {
    return candidate;
  }

  try {
    const url = new URL(candidate);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}
