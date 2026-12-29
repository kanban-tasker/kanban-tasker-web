export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function saveUrl(downloadUrl: string, fileName: string) {
  const safeDownloadUrl = normalizeDownloadUrl(downloadUrl);
  const link = document.createElement('a');
  link.href = safeDownloadUrl;
  link.download = fileName;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export async function downloadBlobFromUrl(downloadUrl: string, fileName?: string): Promise<{ blob: Blob; fileName?: string }> {
  const response = await fetch(normalizeDownloadUrl(downloadUrl));
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}`);
  }

  return {
    blob: await response.blob(),
    fileName: fileName || readContentDispositionFileName(response.headers.get('content-disposition')),
  };
}

export function normalizeDownloadUrl(downloadUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(downloadUrl);
  } catch {
    throw new Error('The download link is invalid.');
  }

  if (parsed.protocol !== 'https:' && (parsed.protocol !== 'http:' || !isLoopbackHostname(parsed.hostname))) {
    throw new Error('The download link uses an unsupported protocol.');
  }

  return parsed.href;
}

function isLoopbackHostname(hostname: string) {
  const normalized = hostname.toLowerCase();
  if (normalized === 'localhost' || normalized.endsWith('.localhost') || normalized === '[::1]') {
    return true;
  }

  const ipv4 = normalized.split('.');
  return ipv4.length === 4 &&
    ipv4[0] === '127' &&
    ipv4.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

function readContentDispositionFileName(value: string | null) {
  if (!value) {
    return undefined;
  }

  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(value)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return encoded;
    }
  }

  const quoted = /filename="([^"]+)"/i.exec(value)?.[1];
  if (quoted) {
    return quoted;
  }

  return /filename=([^;]+)/i.exec(value)?.[1]?.trim();
}
