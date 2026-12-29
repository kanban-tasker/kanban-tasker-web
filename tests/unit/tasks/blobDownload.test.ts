import { expect, test } from 'vitest';
import { normalizeDownloadUrl } from '../../../src/utils/blobDownload.ts';

test.each([
  'https://storage.example.test/container/export.zip?sig=redacted',
  'http://127.0.0.1:10000/devstoreaccount1/container/export.zip?sig=redacted',
  'http://localhost:10000/devstoreaccount1/container/export.zip',
  'http://storage.localhost:10000/devstoreaccount1/container/export.zip',
  'http://127.255.255.254:10000/devstoreaccount1/container/export.zip',
  'http://[::1]:10000/devstoreaccount1/container/export.zip',
])('preserves a safe HTTPS or loopback development download URL: %s', (url) => {
  expect(normalizeDownloadUrl(url)).toBe(url);
});

test.each([
  'http://storage.example.test/container/export.zip',
  'http://10.0.0.4/container/export.zip',
  'http://0.0.0.0/container/export.zip',
  'javascript:alert(1)',
  'data:text/html,unsafe',
  'blob:https://cloud.example.invalid/opaque',
  '/relative/download.zip',
  'not a url',
])('rejects an unsafe download URL: %s', (url) => {
  expect(() => normalizeDownloadUrl(url)).toThrow();
});
