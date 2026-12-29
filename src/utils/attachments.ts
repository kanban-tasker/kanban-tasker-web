export const maxAttachmentSizeBytes = 150 * 1024 * 1024;
export const maxAttachmentSizeLabel = '150 MB';

import { createClientId } from './clientIds';

export function createClientUploadId() {
  return createClientId('upload');
}
