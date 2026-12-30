export type AzureBlobUploadSession = {
  uploadUrl: string;
  requiredHeaders: Record<string, string>;
  transferMode?: 'single' | 'block';
  blockSizeBytes?: number;
  blockUploadConcurrency?: number;
};

const defaultBlockSizeBytes = 8 * 1024 * 1024;
const defaultBlockUploadConcurrency = 2;
const maxCommittedBlocks = 50_000;
const maxAttempts = 3;

type ProgressCallback = (percent: number) => void;

export class AzureBlobUploadCanceledError extends Error {
  constructor() {
    super('Attachment upload was canceled.');
    this.name = 'AzureBlobUploadCanceledError';
  }
}

export type AzureBlobUploadOptions = {
  onProgress?: ProgressCallback;
  signal?: AbortSignal;
};

export async function uploadAzureBlobDirect(
  session: AzureBlobUploadSession,
  file: File,
  options: AzureBlobUploadOptions = {},
): Promise<string | null> {
  if (session.transferMode === 'block') {
    return uploadBlockBlob(session, file, options);
  }

  return uploadSingleBlob(session, file, options);
}

function uploadSingleBlob(
  session: AzureBlobUploadSession,
  file: File,
  options: AzureBlobUploadOptions,
): Promise<string | null> {
  return sendBlobRequest(session.uploadUrl, file, buildSingleUploadHeaders(session, file), options);
}

async function uploadBlockBlob(
  session: AzureBlobUploadSession,
  file: File,
  options: AzureBlobUploadOptions,
): Promise<string | null> {
  const blockSize = (session.blockSizeBytes ?? 0) > 0 ? session.blockSizeBytes! : defaultBlockSizeBytes;
  const concurrency = clamp(
    (session.blockUploadConcurrency ?? 0) > 0 ? session.blockUploadConcurrency! : defaultBlockUploadConcurrency,
    1,
    4,
  );
  const uploadAbortController = new AbortController();
  const abortUploads = () => uploadAbortController.abort();
  const blockIds: string[] = [];
  const activeUploads: ActiveBlockUpload[] = [];
  const inFlightBytes = new Map<number, number>();
  let uploadedBytes = 0;
  let blockIndex = 0;

  if (options.signal?.aborted) {
    throw new AzureBlobUploadCanceledError();
  }

  // A block list beyond this transport limit can never be committed.
  // Single-request storage providers do not use the Azure block protocol.
  if (!Number.isSafeInteger(blockSize) || Math.ceil(file.size / blockSize) > maxCommittedBlocks) {
    throw new Error('This file needs a larger upload block size. Contact the server administrator.');
  }

  options.signal?.addEventListener('abort', abortUploads, { once: true });

  const reportBlockProgress = (index: number, bytesTransferred: number) => {
    inFlightBytes.set(index, bytesTransferred);
    const inFlightTotal = Array.from(inFlightBytes.values()).reduce((sum, value) => sum + value, 0);
    options.onProgress?.(Math.min(99, Math.round(((uploadedBytes + inFlightTotal) / file.size) * 100)));
  };

  const completeOneUpload = (result: BlockUploadResult) => {
    uploadedBytes += result.bytesUploaded;
    inFlightBytes.delete(result.index);
    options.onProgress?.(Math.min(99, Math.round((uploadedBytes / file.size) * 100)));
  };

  try {
    for (let offset = 0; offset < file.size; offset += blockSize) {
      while (activeUploads.length >= concurrency) {
        const result = await Promise.race(activeUploads.map((upload) => upload.promise));
        const completedIndex = activeUploads.findIndex((upload) => upload.index === result.index);
        if (completedIndex >= 0) {
          activeUploads.splice(completedIndex, 1);
        }
        completeOneUpload(result);
      }

      const chunk = file.slice(offset, Math.min(offset + blockSize, file.size));
      const index = blockIndex;
      const blockId = btoa(`block-${String(index).padStart(8, '0')}`);
      blockIds.push(blockId);
      const blockUrl = appendStorageQuery(session.uploadUrl, { comp: 'block', blockid: blockId });

      const uploadPromise = sendBlobRequestWithRetry(
        blockUrl,
        chunk,
        { 'Content-Type': 'application/octet-stream' },
        (percent) => {
          const chunkLoaded = Math.round((chunk.size * percent) / 100);
          reportBlockProgress(index, chunkLoaded);
        },
        uploadAbortController.signal,
      ).then(() => ({ index, bytesUploaded: chunk.size }));
      activeUploads.push({ index, promise: uploadPromise });
      blockIndex += 1;
    }

    while (activeUploads.length > 0) {
      const result = await Promise.race(activeUploads.map((upload) => upload.promise));
      const completedIndex = activeUploads.findIndex((upload) => upload.index === result.index);
      if (completedIndex >= 0) {
        activeUploads.splice(completedIndex, 1);
      }
      completeOneUpload(result);
    }
  } catch (error) {
    uploadAbortController.abort();
    await Promise.allSettled(activeUploads.map((upload) => upload.promise));
    throw error;
  } finally {
    options.signal?.removeEventListener('abort', abortUploads);
  }

  const blockListXml = buildBlockListXml(blockIds);
  const commitUrl = appendStorageQuery(session.uploadUrl, { comp: 'blocklist' });
  const etag = await sendBlobRequestWithRetry(
    commitUrl,
    new Blob([blockListXml], { type: 'application/xml' }),
    {
      'Content-Type': 'application/xml',
      'x-ms-blob-content-type': file.type || 'application/octet-stream',
    },
    undefined,
    options.signal,
  );
  options.onProgress?.(100);
  return etag;
}

type BlockUploadResult = {
  index: number;
  bytesUploaded: number;
};

type ActiveBlockUpload = {
  index: number;
  promise: Promise<BlockUploadResult>;
};

function buildSingleUploadHeaders(session: AzureBlobUploadSession, file: File) {
  const headers: Record<string, string> = {};
  Object.entries(session.requiredHeaders || {}).forEach(([key, value]) => {
    if (key.toLowerCase() === 'content-type') {
      return;
    }

    headers[key] = value;
  });
  headers['Content-Type'] = file.type || 'application/octet-stream';
  return headers;
}

async function sendBlobRequestWithRetry(
  url: string,
  body: Blob,
  headers: Record<string, string>,
  onProgress?: ProgressCallback,
  signal?: AbortSignal,
): Promise<string | null> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await sendBlobRequest(url, body, headers, { onProgress, signal });
    } catch (error) {
      lastError = error;
      if (attempt === maxAttempts || !isRetryableTransferError(error)) {
        throw error;
      }

      await delay(250 * attempt);
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Attachment upload failed.');
}

function sendBlobRequest(
  url: string,
  body: Blob,
  headers: Record<string, string>,
  options: AzureBlobUploadOptions = {},
): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('PUT', url);
    const abortRequest = () => request.abort();

    if (options.signal?.aborted) {
      reject(new AzureBlobUploadCanceledError());
      return;
    }

    options.signal?.addEventListener('abort', abortRequest, { once: true });

    Object.entries(headers).forEach(([key, value]) => {
      request.setRequestHeader(key, value);
    });

    request.upload.onprogress = (event) => {
      if (!event.lengthComputable || !options.onProgress) {
        return;
      }

      options.onProgress(Math.max(0, Math.min(100, Math.round((event.loaded / event.total) * 100))));
    };

    request.onload = () => {
      options.signal?.removeEventListener('abort', abortRequest);
      if (request.status >= 200 && request.status < 300) {
        resolve(request.getResponseHeader('etag'));
        return;
      }

      reject(new AzureBlobTransferError(`Attachment upload failed: ${request.status} ${request.statusText}`, request.status));
    };

    request.onerror = () => {
      options.signal?.removeEventListener('abort', abortRequest);
      reject(new AzureBlobTransferError('Attachment upload failed before it reached storage.'));
    };
    request.onabort = () => {
      options.signal?.removeEventListener('abort', abortRequest);
      reject(new AzureBlobUploadCanceledError());
    };
    request.ontimeout = () => {
      options.signal?.removeEventListener('abort', abortRequest);
      reject(new AzureBlobTransferError('Attachment upload timed out.'));
    };
    request.timeout = 15 * 60 * 1000;
    request.send(body);
  });
}

function appendStorageQuery(url: string, values: Record<string, string>) {
  const separator = url.includes('?') ? '&' : '?';
  const query = new URLSearchParams(values).toString();
  return `${url}${separator}${query}`;
}

function buildBlockListXml(blockIds: string[]) {
  const entries = blockIds.map((blockId) => `<Latest>${escapeXml(blockId)}</Latest>`).join('');
  return `<?xml version="1.0" encoding="utf-8"?><BlockList>${entries}</BlockList>`;
}

function escapeXml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function isRetryableTransferError(error: unknown) {
  return error instanceof AzureBlobTransferError &&
    (error.status === undefined || error.status === 408 || error.status === 429 || error.status >= 500);
}

function delay(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

class AzureBlobTransferError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'AzureBlobTransferError';
    this.status = status;
  }
}
