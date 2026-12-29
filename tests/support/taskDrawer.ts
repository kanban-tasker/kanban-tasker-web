import type { ComponentProps } from 'react';
import type { TaskDrawer } from '../../src/components/TaskDrawer';

const names = [
  'onArchive',
  'onClose',
  'onCopyToList',
  'onDelete',
  'onCancelAttachmentUpload',
  'onDeleteAttachment',
  'onDeleteActivity',
  'onDownloadAttachment',
  'onDeleteStep',
  'onDeleteTag',
  'onRemoveAttachmentUpload',
  'onRetryAttachmentUpload',
  'onSave',
  'onSaveActivity',
  'onSaveStep',
  'onSaveTag',
  'onUploadAttachments',
  'onOpenWorkspace',
] as const;

type CallbackName = (typeof names)[number];

export function taskDrawerCallbacks(
  record: (name: CallbackName, args: unknown[]) => void = () => {},
): Pick<ComponentProps<typeof TaskDrawer>, CallbackName> {
  return Object.fromEntries(
    names.map((name) => [
      name,
      async (...args: unknown[]) => {
        record(name, args);
      },
    ]),
  ) as Record<CallbackName, (...args: unknown[]) => Promise<void>>;
}
