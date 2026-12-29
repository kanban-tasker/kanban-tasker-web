import { Button, Popover, Stack } from '@mui/material';
import { useState } from 'react';
import type { ScheduleOccurrenceDto } from '../../../models/kanban';
import { ScheduleEventBlock } from './ScheduleEventBlock';

type SchedulerOverflowButtonProps = {
  label: string;
  occurrences: ScheduleOccurrenceDto[];
  onOpen: (occurrence: ScheduleOccurrenceDto) => void;
};

export function SchedulerOverflowButton({ label, occurrences, onOpen }: SchedulerOverflowButtonProps) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  return (
    <>
      <Button className="scheduler-more-button" onClick={(event) => setAnchor(event.currentTarget)} size="small" variant="text">
        {label}
      </Button>
      <Popover
        anchorEl={anchor}
        anchorOrigin={{ horizontal: 'left', vertical: 'bottom' }}
        onClose={() => setAnchor(null)}
        open={Boolean(anchor)}
      >
        <Stack className="scheduler-overflow-list" spacing={0.5}>
          {occurrences.map((occurrence) => (
            <ScheduleEventBlock
              compact
              key={occurrence.id}
              occurrence={occurrence}
              onOpen={(item) => {
                setAnchor(null);
                onOpen(item);
              }}
            />
          ))}
        </Stack>
      </Popover>
    </>
  );
}
