import { execFileSync } from 'node:child_process';
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openSmokeFixture } from '../../scripts/smoke-fixture.mts';

let root: string;
let fixture: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'kanban-smoke-'));
  fixture = join(root, 'custom fixture');
  mkdirSync(fixture);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it.each(['local', 'native'])('rejects a redirected %s fixture before starting a browser', (name) => {
  const outside = join(root, 'other.json');
  writeFileSync(outside, '{"realm":"not-boards"}');
  symlinkSync(outside, join(fixture, 'realm.json'));
  expect(() => execFileSync(process.execPath, [`scripts/${name}-smoke.mts`, fixture],
    { stdio: 'pipe' })).toThrow(/Expected a regular realm\.json/);
});

it('permits a linked custom fixture directory and replaces an export without following links', () => {
  const alias = join(root, 'fixture alias');
  symlinkSync(fixture, alias, 'junction');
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
