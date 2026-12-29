import { randomBytes, createHash } from 'node:crypto'
import { chromium } from '@playwright/test'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(process.argv[2] || '../kanban-tasker/.community')
const realm = JSON.parse(
  readFileSync(resolve(root, 'realm.json'), 'utf8').replace(/^\uFEFF/, ''),
)
assert.equal(realm.realm, 'boards')
const web = 'http://127.0.0.1:51472'
const api = 'http://127.0.0.1:51470'
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ serviceWorkers: 'block' })
  const blocked = new Set<string>()
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (
      [web, api, 'http://127.0.0.1:51471', 'http://127.0.0.1:51474'].includes(
        url.origin,
      )
    )
      return route.continue()
    blocked.add(url.hostname)
    return route.abort()
  })
  const nonce = () => randomBytes(32).toString('base64url')
  const request = async (path: string, init?: RequestInit) =>
    fetch(api + '/api/v1/' + path, { redirect: 'error', ...init })
  for (const [platform, scheme] of [
    ['android', 'boards-android'],
    ['ios', 'boards-apple'],
    ['winui', 'kanban-community'],
  ]) {
    // Local default permits ten session requests per minute. Allow a new window.
    if (platform === 'winui')
      await new Promise((resolve) => setTimeout(resolve, 62000))
    const verifier = nonce()
    const state = nonce()
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    await page.context().clearCookies()
    const signIn = await page.goto(
      api +
        '/signin/native?' +
        new URLSearchParams({ platform, challenge, state }),
    )
    assert.equal(signIn?.status(), 200, platform + ' sign-in page status')
    const account = realm.users.find(
      (user: { username: string }) => user.username === 'owner',
    )
    const action = await page.locator('#kc-form-login').getAttribute('action')
    assert(action && new URL(action).origin === 'http://127.0.0.1:51471')
    const auth = await page.request.post(action, {
      form: {
        username: account.username,
        password: account.credentials[0].value,
      },
      maxRedirects: 0,
    })
    assert.equal(auth.status(), 302)
    const local = auth.headers()['location']
    assert(local.startsWith(api + '/signin-oidc?'))
    const response = await page.request.get(local, { maxRedirects: 0 })
    assert.equal(response.status(), 302)
    const redirect = new URL(response.headers()['location'])
    assert.equal(redirect.protocol, scheme + ':')
    assert.equal(redirect.host, 'auth')
    assert.equal(redirect.pathname, '/callback')
    assert(redirect.searchParams.get('state') === state)
    const ticket = redirect.searchParams.get('ticket')
    const exchange = (key: string, clientKind: string) =>
      request('auth/session/exchange-code', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          code: 'native.' + ticket + '.' + key,
          clientKind,
          deviceName: 'Local test',
        }),
      })
    assert.equal((await exchange(nonce(), platform)).status, 401)
    assert.equal(
      (await exchange(verifier, platform === 'ios' ? 'android' : 'ios')).status,
      401,
    )
    const session = await exchange(verifier, platform)
    assert.equal(session.status, 200)
    const { accessToken } = await session.json()
    const headers = { Authorization: 'Bearer ' + accessToken }
    const access = await request('billing/startup-access', { headers })
    assert.equal(access.status, 200)
    const summary = await access.json()
    assert.equal(summary.workspaceAccess, true)
    assert.equal(summary.billingEnabled, process.argv.includes('--connected'))
    const overview = await request('billing/overview', { headers })
    assert.equal(overview.status, 200)
    const data = await overview.json()
    assert.equal(
      data.status.subscriptionStatus === 'disabled',
      !summary.billingEnabled,
    )
    assert.equal(data.entitlements.features.workspace_access, true)
    assert.equal((await exchange(verifier, platform)).status, 401)
    console.log(
      platform,
      'browser exchange, platform and proof isolation, replay, overview passed, billing',
      summary.billingEnabled,
    )
  }
  assert.equal(blocked.size, 0)
} finally {
  await browser.close()
}
