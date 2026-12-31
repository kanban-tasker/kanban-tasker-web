import { strict as assert } from 'node:assert'
import { lstatSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// The caller chooses the installation (often a sibling checkout or a symlink).
// Only use its own fixture files, never a redirected realm or archive target.
export function openSmokeFixture(directory?: string) {
  const root = realpathSync(directory || '../kanban-tasker/.community')
  const input = join(root, 'realm.json')
  assert.ok(lstatSync(input).isFile(), 'Expected a regular realm.json in the fixture directory')
  const realm = JSON.parse(readFileSync(input, 'utf8').replace(/^\uFEFF/, ''))
  assert.equal(realm.realm, 'boards')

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
