export type GoogleEnvironmentConfiguration = {
  enabled: boolean;
  approvedClientIds?: Readonly<Record<string, string>>;
  clientId: string;
  deploymentEnvironment: string;
  apiBaseUrl: string;
  browserOrigin: string;
};

const googleClientIdPattern = /^\d+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i;
const protectedEnvironments = new Set(['staging', 'production']);
const playLocalEnvironment = 'play-local';


export function googleEnvironmentErrors(configuration: GoogleEnvironmentConfiguration): string[] {
  if (!configuration.enabled) return [];

  const expectedClientIds = configuration.approvedClientIds ?? {};
  const errors: string[] = [];
  if (!googleClientIdPattern.test(configuration.clientId.trim())) {
    errors.push('Google sign-in requires a valid public web client ID.');
  }

  const environment = configuration.deploymentEnvironment.trim().toLowerCase();
  if (environment === playLocalEnvironment) {
    if (configuration.clientId.trim() !== expectedClientIds.staging) {
      errors.push('Google sign-in play-local mode must use the staging web client ID.');
    }

    validatePlayLocalUrl(configuration.apiBaseUrl, 'Kanban API', errors);
    validatePlayLocalUrl(configuration.browserOrigin, 'browser origin', errors);
    return errors;
  }

  if (!protectedEnvironments.has(environment)) return errors;

  if (configuration.clientId.trim() !== expectedClientIds[environment]) {
    errors.push('Google sign-in must use the ' + environment + ' web client ID.');
  }
  validateProtectedUrl(configuration.apiBaseUrl, 'Kanban API', errors);
  validateProtectedUrl(configuration.browserOrigin, 'browser origin', errors);
  return errors;
}

function validatePlayLocalUrl(value: string, label: string, errors: string[]): void {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    errors.push(`Google sign-in play-local ${label} must be an absolute URL.`);
    return;
  }

  const hostname = url.hostname.toLowerCase();
  if (url.protocol !== 'http:' || (hostname !== 'localhost' && hostname !== '127.0.0.1')) {
    errors.push(`Google sign-in play-local ${label} must use loopback HTTP.`);
  }
}

function validateProtectedUrl(value: string, label: string, errors: string[]): void {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    errors.push(`Google sign-in ${label} must be an absolute HTTPS URL.`);
    return;
  }

  const hostname = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' ||
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '0.0.0.0' ||
      hostname.endsWith('.ngrok.dev')) {
    errors.push(`Google sign-in ${label} must use a non-development HTTPS host.`);
  }
}
