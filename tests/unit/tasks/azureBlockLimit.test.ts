import { expect, it, vi } from 'vitest';
import { uploadAzureBlobDirect } from '../../../src/utils/azureBlobUpload';

it('rejects a block list the storage service cannot commit before sending any data', async () => {
  const file = new File(['x'], 'sample.txt');
  const slice = vi.spyOn(file, 'slice');
  Object.defineProperty(file, 'size', { value: 50_001 });
  const session = {
    uploadUrl: 'https://blob.invalid/upload',
    requiredHeaders: {},
    transferMode: 'block' as const,
    blockSizeBytes: 1,
  };
  await expect(uploadAzureBlobDirect(session, file)).rejects.toThrow(/block size/i);
  expect(slice).not.toHaveBeenCalled();
});
