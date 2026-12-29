import { googleEnvironmentErrors } from './googleEnvironmentPolicy';

type RuntimeEnv = Record<string, string | undefined>;

declare global {
  interface Window {
    _env_?: RuntimeEnv;
  }
}

const placeholderPattern = /^\$[A-Z0-9_]+$/;

function readValue(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed || placeholderPattern.test(trimmed)) {
    return undefined;
  }

  return trimmed;
}

function getEnvValue(key: string, fallback = ''): string {
  return readValue(window._env_?.[key]) ?? readValue(import.meta.env[key] as string | undefined) ?? fallback;
}

function getBooleanEnvValue(key: string, fallback = false): boolean {
  const value = getEnvValue(key);
  if (!value) {
    return fallback;
  }

  return value.toLowerCase() === 'true';
}

const authMode = getEnvValue('VITE_AUTH_MODE', import.meta.env.MODE === 'test' ? 'providers' : 'oidc');
if (!['oidc', 'direct', 'providers', 'browser-session'].includes(authMode) &&
    !(import.meta.env.DEV && authMode === 'local-dev')) {
  throw new Error('Unsupported VITE_AUTH_MODE. Choose oidc or direct for an independent installation.');
}
// Direct registrations belong to the operator. The managed build keeps its
// pinned provider contract and OIDC continues to use the server's /signin.
export const independent = authMode === 'oidc' || authMode === 'direct';
const direct = authMode === 'direct';

export const env = {
  USE_HTTPS_FOR_LOCAL_API: getBooleanEnvValue('VITE_USE_HTTPS_FOR_LOCAL_API', false),
  API_BASE_URL: getEnvValue('VITE_API_BASE_URL', import.meta.env.MODE === 'development' ? 'http://127.0.0.1:51470' : window.location.origin),
  ENTRA_CLIENT_ID: getEnvValue('VITE_ENTRA_CLIENT_ID', '00000000-0000-0000-0000-000000000000'),
  ENTRA_TENANT_ID: getEnvValue('VITE_ENTRA_TENANT_ID', 'common'),
  API_SCOPE: getEnvValue('VITE_API_SCOPE', 'api://00000000-0000-0000-0000-000000000000/access_as_user'),
  GOOGLE_CLIENT_ID: getEnvValue('VITE_GOOGLE_CLIENT_ID'),
  GOOGLE_SIGN_IN_ENABLED: getBooleanEnvValue('VITE_GOOGLE_SIGN_IN_ENABLED', false),
  AUTH_MODE: authMode,
  LOCAL_DEV_USER: getEnvValue('VITE_LOCAL_DEV_USER', 'local-dev@example.invalid'),
  KANBAN_SURFACE: getEnvValue('VITE_KANBAN_SURFACE', 'custom'),
  DEPLOYMENT_ENVIRONMENT: getEnvValue('VITE_DEPLOYMENT_ENVIRONMENT', 'development'),
  APP_VERSION: getEnvValue('VITE_APP_VERSION', 'development'),
};

function validateSignInOrigin(value: string, loopbackOnly: boolean): void {
  const url = new URL(value);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (loopbackOnly && !loopback) {
    throw new Error('Local development authentication requires a loopback page and API.');
  }
  if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Sign-in requires an HTTPS origin or a loopback HTTP origin.');
  }
}

const microsoftEnabled = !direct || getBooleanEnvValue('VITE_MICROSOFT_SIGN_IN_ENABLED');
const appleEnabled = !direct || getBooleanEnvValue('VITE_APPLE_SIGN_IN_ENABLED');
const localDev = authMode === 'local-dev';
if (localDev && env.DEPLOYMENT_ENVIRONMENT.toLowerCase() !== 'development') {
  throw new Error('Local development authentication requires the Development environment.');
}
if (independent || localDev) {
  validateSignInOrigin(window.location.origin, localDev);
  validateSignInOrigin(env.API_BASE_URL, localDev);
}
if (direct) {
  if (env.GOOGLE_SIGN_IN_ENABLED && !['development', 'play-local', 'staging', 'production'].includes(env.DEPLOYMENT_ENVIRONMENT.toLowerCase())) {
    throw new Error('Unknown Google sign-in deployment environment. Check VITE_DEPLOYMENT_ENVIRONMENT.');
  }
  if (microsoftEnabled) {
    const guid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
    const placeholder = '00000000-0000-0000-0000-000000000000';
    if (!guid.test(env.ENTRA_CLIENT_ID) || env.ENTRA_CLIENT_ID === placeholder ||
        !/^[a-z0-9][a-z0-9.-]*$/i.test(env.ENTRA_TENANT_ID) ||
        !/^(?:api|https):\/\/[^\s?#]+\/[a-z0-9._-]+$/i.test(env.API_SCOPE) || env.API_SCOPE.includes(placeholder)) {
      throw new Error('Microsoft sign-in requires your public SPA client ID, tenant and delegated API scope.');
    }
  }
}

export function browserIdentityKey(key: string): string {
  // Browser storage is already isolated by web origin. Also isolate API
  // origins when the same installation is reconfigured to another server.
  return independent ? key + ':' + authMode + ':' + new URL(env.API_BASE_URL).origin : key;
}

export function canUseProvider(provider: string): boolean {
  if (authMode === 'oidc') return false;
  if (!direct) return true;
  switch (provider.toLowerCase()) {
    case 'microsoft': return microsoftEnabled;
    case 'apple': return appleEnabled;
    case 'google': return env.GOOGLE_SIGN_IN_ENABLED;
    default: return false;
  }
}

const googleConfigurationErrors = googleEnvironmentErrors({
  approvedClientIds: {
    staging: getEnvValue('VITE_APPROVED_TEST_GOOGLE_CLIENT_ID'),
    production: getEnvValue('VITE_APPROVED_GOOGLE_CLIENT_ID'),
  },
  enabled: env.GOOGLE_SIGN_IN_ENABLED,
  clientId: env.GOOGLE_CLIENT_ID,
  deploymentEnvironment: env.DEPLOYMENT_ENVIRONMENT,
  apiBaseUrl: env.API_BASE_URL,
  browserOrigin: window.location.origin,
});
if (googleConfigurationErrors.length > 0) {
  throw new Error(googleConfigurationErrors.join(' '));
}
