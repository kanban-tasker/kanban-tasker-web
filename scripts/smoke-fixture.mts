import { strict as assert } from 'node:assert'
import {
  closeSync, constants, fstatSync, lstatSync, mkdtempSync, openSync, readFileSync,
  realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'

const sibling = resolve(import.meta.dirname, '../../kanban-tasker/.community')

// A CLI argument can select a trusted directory, never introduce a new one.
// Compare paths lexically before any filesystem access, including realpath.
function fixtureDirectory(directory?: string) {
  const custom = process.env.KANBAN_SMOKE_FIXTURE_DIR
  if (custom && !isAbsolute(custom)) throw new Error('KANBAN_SMOKE_FIXTURE_DIR must be absolute.')
  const trusted = custom ? [resolve(custom)] : [sibling, join(sibling, 'compose')]
  if (!directory) return trusted[0]
  const requested = resolve(directory)
  for (const root of trusted) {
    if (relative(root, requested) === '') return root
  }
  throw new Error('This is not a trusted fixture directory. Check the disposable integration instructions.')
}

function readRealm(root: string) {
  const input = join(root, 'realm.json')
  const expected = lstatSync(input, { bigint: true })
  const invalidFile = 'Expected a regular realm.json with a single link in the fixture directory.'
  assert.ok(expected.isFile() && expected.nlink === 1n, invalidFile)
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
  const fd = openSync(input, flags)
  try {
    const actual = fstatSync(fd, { bigint: true })
    assert.ok(actual.isFile() && actual.nlink === 1n &&
      actual.dev === expected.dev && actual.ino === expected.ino, invalidFile)
    return readFileSync(fd, 'utf8')
  } finally {
    closeSync(fd)
  }
}

export function smokeDirectory(args: string[], allowedFlags: readonly string[]) {
  const directory = args[0]?.startsWith('--') ? undefined : args[0]
  const flags = args.slice(directory === undefined ? 0 : 1)
  if (flags.some(flag => !allowedFlags.includes(flag))) {
    throw new Error('Unexpected smoke argument. Pass an optional directory before supported flags.')
  }
  return directory
}

export function openSmokeFixture(directory?: string) {
  const root = realpathSync(fixtureDirectory(directory))
  const text = readRealm(root)
  let realm
  try {
    realm = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    // JSON parser diagnostics can include private credential text.
    throw new Error('Invalid smoke fixture JSON.')
  }
  assert.ok(realm?.realm === 'boards' && Array.isArray(realm.users), 'Invalid smoke fixture realm.')

  function saveExport(bytes: Uint8Array) {
    const temp = mkdtempSync(join(root, '.smoke-'))
    try {
      const archive = join(temp, 'smoke.zip')
      writeFileSync(archive, bytes, { flag: 'wx', mode: 0o600 })
      renameSync(archive, join(root, 'smoke.zip'))
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  }

  return { realm, saveExport }
}
