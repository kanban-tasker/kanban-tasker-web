import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { resolveConfig } from 'vite';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'config-fixture-'));
  vi.stubEnv('CI', '');
  vi.stubEnv('GITHUB_ACTIONS', '');
  vi.stubEnv('KANBAN_SETTINGS_FILE', '');
  vi.stubEnv('VITE_UNUSED_BUILD_MARKER', 'never-in-the-browser');
  vi.stubEnv('VITE_API_BASE_URL', 'https://ambient.example.invalid');
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

async function browserSettings(mode = 'production') {
  const config = await resolveConfig({ root, configFile: resolve('vite.config.ts'), mode }, 'build');
  return { ...config.env, ...config.define };
}

test('arbitrary shell variables are excluded and approved environment fields still work', async () => {
  const config = JSON.stringify(await browserSettings());
  expect(config).not.toContain('never-in-the-browser');
  expect(config).toContain('https://ambient.example.invalid');
});

test('one local pointer selects only this mode without inheriting shell settings', async () => {
  const path = join(root, 'settings.json');
  writeFileSync(path, JSON.stringify({
    production: { VITE_API_BASE_URL: 'https://example.invalid' },
    development: { VITE_API_BASE_URL: 'http://localhost:6452' },
  }));
  vi.stubEnv('KANBAN_SETTINGS_FILE', path);
  const config = JSON.stringify(await browserSettings());
  expect(config).toContain('https://example.invalid');
  expect(config).not.toContain('ambient.example.invalid');
  expect(config).not.toContain('localhost:6452');
  expect(config).not.toContain('settings.json');
  expect(JSON.stringify(await browserSettings('development'))).toContain('localhost:6452');
  await expect(browserSettings('staging')).rejects.toThrow(/settings/i);
  vi.stubEnv('CI', 'true');
  await expect(browserSettings()).rejects.toThrow(/CI/);
});

test('reject unrecognized keys in a settings file without echoing input', async () => {
  const path = join(root, 'settings.json');
  writeFileSync(path, JSON.stringify({ production: { VITE_UNUSED_BUILD_MARKER: 'never-in-the-browser' } }));
  vi.stubEnv('KANBAN_SETTINGS_FILE', path);
  await expect(browserSettings()).rejects.toThrow(/invalid browser settings/i);
});

test('settings cannot point back into the checkout or mix deployment environments', async () => {
  vi.stubEnv('KANBAN_SETTINGS_FILE', resolve('package.json'));
  await expect(browserSettings()).rejects.toThrow(/outside the web checkout/);
  const path = join(root, 'mixed.json');
  writeFileSync(path, JSON.stringify({ production: { VITE_DEPLOYMENT_ENVIRONMENT: 'Staging' } }));
  vi.stubEnv('KANBAN_SETTINGS_FILE', path);
  await expect(browserSettings()).rejects.toThrow(/selected mode/);
});
