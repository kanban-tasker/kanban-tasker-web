import { afterEach, describe, expect, it, vi } from 'vitest';

async function configuration(values: Record<string, string> = {}, origin = 'https://boards.example.org') {
  vi.resetModules();
  vi.stubGlobal('window', {
    location: { origin },
    _env_: { VITE_AUTH_MODE: 'direct', VITE_API_BASE_URL: 'https://api.example.org', ...values },
  });
  return import('../../../src/config/env');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('independent browser registrations', () => {
  it('enables only the registrations selected by the operator', async () => {
    const { canUseProvider } = await configuration({
      VITE_APPLE_SIGN_IN_ENABLED: 'true',
      VITE_GOOGLE_CLIENT_ID: '10000-test.apps.googleusercontent.com',
    });
    expect(canUseProvider('Apple')).toBe(true);
    expect(canUseProvider('Google')).toBe(false);
    expect(canUseProvider('Microsoft')).toBe(false);
    expect(canUseProvider('unknown')).toBe(false);
  });

  it('does not silently accept missing or placeholder registrations', async () => {
    await expect(configuration({ VITE_MICROSOFT_SIGN_IN_ENABLED: 'true' })).rejects.toThrow('Microsoft sign-in');
    await expect(configuration({ VITE_GOOGLE_SIGN_IN_ENABLED: 'true' })).rejects.toThrow('Google sign-in');
  });

  it.each([
    ['production', 'VITE_APPROVED_GOOGLE_CLIENT_ID'],
    ['staging', 'VITE_APPROVED_TEST_GOOGLE_CLIENT_ID'],
  ])('checks a direct Google public client against the %s pin', async (target, variable) => {
    const id = '10001-fixture.apps.googleusercontent.com';
    const config = {
      VITE_DEPLOYMENT_ENVIRONMENT: target,
      VITE_GOOGLE_SIGN_IN_ENABLED: 'true',
      VITE_GOOGLE_CLIENT_ID: id,
    };
    await expect(configuration(config)).rejects.toThrow('Google sign-in');
    await expect(configuration({ ...config, VITE_DEPLOYMENT_ENVIRONMENT: 'prod' })).rejects.toThrow('VITE_DEPLOYMENT_ENVIRONMENT');
    await expect(configuration({ ...config, [variable]: '10002-wrong.apps.googleusercontent.com' })).rejects.toThrow('Google sign-in');
    const { canUseProvider } = await configuration({ ...config, [variable]: id });
    expect(canUseProvider('google')).toBe(true);
  });

  it.each(['direct', 'oidc'])('requires a secure API origin in %s mode', async mode => {
    for (const origin of ['http://api.example.org', 'https://example.org/path', 'https://example.org?redirect=other']) {
      await expect(configuration({ VITE_AUTH_MODE: mode, VITE_API_BASE_URL: origin })).rejects.toThrow('HTTPS origin');
    }
    const { independent } = await configuration({ VITE_AUTH_MODE: mode, VITE_API_BASE_URL: 'http://127.0.0.1:51470' });
    expect(independent).toBe(true);
  });

  it('limits synthetic development identity to a local page and API', async () => {
    const local = { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: 'http://127.0.0.1:51470' };
    const page = 'http://localhost:51472';
    const { env } = await configuration(local, page);
    expect(env.AUTH_MODE).toBe('local-dev');
    await expect(configuration(local, 'https://boards.example.org')).rejects.toThrow('loopback');
    await expect(configuration({ ...local, VITE_API_BASE_URL: 'https://api.example.org' }, page)).rejects.toThrow('loopback');
    await expect(configuration({ ...local, VITE_DEPLOYMENT_ENVIRONMENT: 'Production' }, page)).rejects.toThrow('Development');
  });

  it('does not fall back to the managed sign-in policy on a misspelled mode', async () => {
    await expect(configuration({ VITE_AUTH_MODE: 'oicd' })).rejects.toThrow('VITE_AUTH_MODE');
  });

  it('separates sign-in markers by API origin and method while preserving the managed browser contract', async () => {
    const direct = await configuration();
    const local = await configuration({ VITE_API_BASE_URL: 'http://127.0.0.1:51788' });
    const oidc = await configuration({ VITE_AUTH_MODE: 'oidc' });
    const managed = await configuration({ VITE_AUTH_MODE: 'providers' });
    const keys = [direct, local, oidc, managed].map(config => config.browserIdentityKey('session'));
    expect(new Set(keys).size).toBe(4);
    expect(managed.browserIdentityKey('session')).toBe('session');
    expect(managed.independent).toBe(false);
    expect(managed.canUseProvider('microsoft')).toBe(true);
    expect(oidc.canUseProvider('microsoft')).toBe(false);
  });
});
