import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';
import { loadEnv } from 'vite';

// Every key here is public in a browser. Never pass through a whole .env file.
const fields = [
  'VITE_USE_HTTPS_FOR_LOCAL_API',
  'VITE_API_BASE_URL',
  'VITE_ENTRA_CLIENT_ID',
  'VITE_ENTRA_TENANT_ID',
  'VITE_API_SCOPE',
  'VITE_GOOGLE_CLIENT_ID',
  'VITE_GOOGLE_SIGN_IN_ENABLED',
  'VITE_AUTH_MODE',
  'VITE_LOCAL_DEV_USER',
  'VITE_KANBAN_SURFACE',
  'VITE_DEPLOYMENT_ENVIRONMENT',
  'VITE_APP_VERSION',
  'VITE_MICROSOFT_SIGN_IN_ENABLED',
  'VITE_APPLE_SIGN_IN_ENABLED',
  'VITE_APPROVED_TEST_GOOGLE_CLIENT_ID',
  'VITE_APPROVED_GOOGLE_CLIENT_ID',
];

function readMode(file: string, mode: string): Record<string, string> {
  if (!isAbsolute(file)) throw new Error('Browser settings require an absolute path.');
  let document: unknown;
  try {
    const path = realpathSync(file);
    const localPath = relative(realpathSync(process.cwd()), path);
    if (!isAbsolute(localPath) && !localPath.startsWith('..' + sep)) {
      throw new Error('Keep the settings file outside the web checkout.');
    }
    document = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('Cannot load browser settings. Use a JSON file outside the web checkout.');
  }
  if (!document || typeof document !== 'object' || !Object.hasOwn(document, mode)) {
    throw new Error('Missing browser settings for the selected mode.');
  }
  const values = (document as Record<string, unknown>)[mode];
  if (
    !values || typeof values !== 'object' || Array.isArray(values) ||
    !Object.keys(values).length ||
    Object.entries(values).some(([key, value]) => !fields.includes(key) || typeof value !== 'string')
  ) {
    throw new Error('Invalid browser settings. Use only documented keys and string values.');
  }
  const result = values as Record<string, string>;
  if (result.VITE_DEPLOYMENT_ENVIRONMENT && result.VITE_DEPLOYMENT_ENVIRONMENT.toLowerCase() !== mode) {
    throw new Error('Browser settings deployment environment differs from the selected mode.');
  }
  return result;
}

export function publicSettings(mode: string) {
  const env = loadEnv(mode, process.cwd(), ['VITE_', 'KANBAN_SETTINGS_FILE']);
  const file = env.KANBAN_SETTINGS_FILE?.trim();
  if (file && (process.env.CI || process.env.GITHUB_ACTIONS)) {
    throw new Error('Local browser settings are not allowed in CI.');
  }
  // A selected profile is complete. Never mix in a local registration from another environment.
  const source = file ? readMode(file, mode) : env;
  return Object.fromEntries(
    fields.filter((key) => Object.hasOwn(source, key))
      .map((key) => ['import.meta.env.' + key, JSON.stringify(source[key])]),
  );
}
