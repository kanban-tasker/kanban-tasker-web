import { execFileSync, spawnSync } from 'node:child_process';
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openSmokeFixture, smokeDirectory } from '../../scripts/smoke-fixture.mts';

let root: string;
let fixture: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'kanban-smoke-'));
  fixture = join(root, 'custom fixture');
  mkdirSync(fixture);
  vi.stubEnv('KANBAN_SMOKE_FIXTURE_DIR', fixture);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

it('selects a trusted directory before looking up any fixture files', () => {
  writeFileSync(join(fixture, 'realm.json'), '{"realm":"boards","users":[]}');
  const other = join(root, 'another valid fixture');
  mkdirSync(other);
  writeFileSync(join(other, 'realm.json'), '{"realm":"boards","users":[]}');
  expect(() => openSmokeFixture(other)).toThrow(/not a trusted fixture/);
  expect(() => openSmokeFixture(relative(process.cwd(), other))).toThrow(/not a trusted fixture/);
  expect(() => openSmokeFixture(join(fixture, 'missing'))).toThrow(/not a trusted fixture/);
  expect(openSmokeFixture().realm.users).toEqual([]);
  expect(openSmokeFixture(fixture).realm.users).toEqual([]);
  vi.stubEnv('KANBAN_SMOKE_FIXTURE_DIR', undefined);
  expect(() => openSmokeFixture(fixture)).toThrow(/not a trusted fixture/);
  vi.stubEnv('KANBAN_SMOKE_FIXTURE_DIR', '../custom');
  expect(() => openSmokeFixture(fixture)).toThrow(/absolute/);
});

it('rejects multiple names for the same input file', () => {
  const outside = join(root, 'other.json');
  writeFileSync(outside, '{"realm":"boards","users":[]}');
  linkSync(outside, join(fixture, 'realm.json'));
  expect(() => openSmokeFixture(fixture)).toThrow(/Expected a regular realm\.json/);
});

it.each([
  ['local', '--static', '--demo'],
  ['local', '--capped'],
  ['native', '--connected'],
])('uses the configured fixture without a path for %s %s', (name, ...flags) => {
  writeFileSync(join(fixture, 'realm.json'), 'invalid');
  const run = (...args: string[]) => spawnSync(process.execPath,
    [`scripts/${name}-smoke.mts`, ...args], { encoding: 'utf8' });
  expect(run(...flags).stderr).toContain('Invalid smoke fixture JSON');
  expect(smokeDirectory([fixture, ...flags], flags)).toBe(fixture);
  expect(() => smokeDirectory([...flags, 'unexpected-path'], flags)).toThrow(/Unexpected smoke argument/);
  expect(() => smokeDirectory(['--unknown'], flags)).toThrow(/Unexpected smoke argument/);
});

it.each(['local', 'native'])('keeps malformed %s realm content out of errors', name => {
  for (const content of ['PRIVATE-FIXTURE bad json', '{"realm":"PRIVATE-FIXTURE","users":[]}']) {
    writeFileSync(join(fixture, 'realm.json'), content);
    const result = spawnSync(process.execPath, [`scripts/${name}-smoke.mts`, fixture],
      { encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Invalid smoke fixture');
    expect(result.stdout + result.stderr).not.toContain('PRIVATE-FIXTURE');
  }
});

for (const name of ['local', 'native']) it(`rejects a redirected ${name} fixture before starting a browser`, ({ skip }) => {
  const outside = join(root, 'other.json');
  writeFileSync(outside, '{"realm":"not-boards"}');
  try {
    symlinkSync(outside, join(fixture, 'realm.json'));
  } catch (error) {
    if (process.platform === 'win32' && (error as NodeJS.ErrnoException).code === 'EPERM')
      return skip('File symlink creation needs Windows Developer Mode or an elevated token.');
    throw error;
  }
  expect(() => execFileSync(process.execPath, [`scripts/${name}-smoke.mts`, fixture],
    { stdio: 'pipe' })).toThrow(/Expected a regular realm\.json/);
});

it('permits a linked custom fixture directory and replaces an export without following links', () => {
  const alias = join(root, 'fixture alias');
  symlinkSync(fixture, alias, 'junction');
  vi.stubEnv('KANBAN_SMOKE_FIXTURE_DIR', alias);
  writeFileSync(join(fixture, 'realm.json'), '\uFEFF{"realm":"boards","users":[]}');
  const outside = join(root, 'other.zip');
  writeFileSync(outside, 'preserve');
  const archive = join(fixture, 'smoke.zip');
  linkSync(outside, archive);

  const { realm, saveExport } = openSmokeFixture(alias);
  expect(realm.users).toEqual([]);
  saveExport(Buffer.from('first'));
  expect(readFileSync(archive, 'utf8')).toBe('first');
  saveExport(Buffer.from('next'));
  expect(readFileSync(archive, 'utf8')).toBe('next');
  expect(readFileSync(outside, 'utf8')).toBe('preserve');
});
