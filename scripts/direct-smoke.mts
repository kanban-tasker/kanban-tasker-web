// Loopback only. Check the packaged site, including headers the Vite server does not serve.
import { strict as assert } from 'node:assert'
import { chromium, expect } from '@playwright/test'

const enabled = new Set(process.argv.slice(2))
const providers = ['microsoft', 'google', 'apple']
assert(enabled.size && [...enabled].every(name => providers.includes(name)),
  'Pass the enabled providers, for example microsoft google apple')
const web = 'http://127.0.0.1:51472'
const api = 'http://127.0.0.1:51470'
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ serviceWorkers: 'block' })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.name))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if ([web, api].includes(url.origin)) return route.continue()
    if (url.href === 'https://accounts.google.com/gsi/client') {
      // Exercise the real API challenge and same-origin frame. Never contact Google.
      return route.fulfill({
        contentType: 'application/javascript',
        body: `window.google = { accounts: { id: {
          initialize(options) {
            if (!options.client_id || !options.nonce) throw new Error('Missing public ID or challenge')
          },
          renderButton(element) {
            const button = document.createElement('button')
            button.textContent = 'Test Google button'
            element.appendChild(button)
          }
        } } }`,
      })
    }
    return route.abort()
  })
  for (const path of ['/', '/boards', '/google-button.html']) {
    const response = await page.request.get(web + path, { maxRedirects: 0 })
    assert.equal(response.status(), 200)
    assert.equal(response.headers()['x-frame-options'],
      path === '/google-button.html' ? 'SAMEORIGIN' : 'DENY')
  }
  for (const reload of [false, true]) {
    if (reload) await page.reload()
    else await page.goto(web)
    await expect(page.getByRole('button', { name: /Continue with single sign-on/ })).toHaveCount(0)
    for (const label of ['Microsoft', 'Apple']) {
      const button = page.getByRole('button', { name: 'Continue with ' + label })
      if (enabled.has(label.toLowerCase())) await expect(button).toBeVisible()
      else await expect(button).toHaveCount(0)
    }
    const frame = page.locator('iframe[title="Google sign-in"]')
    if (enabled.has('google')) {
      await expect(frame.contentFrame().getByText('Test Google button')).toBeVisible({ timeout: 15_000 })
    } else {
      await expect(frame).toHaveCount(0)
    }
    assert.deepEqual(errors, [])
  }
  console.log('Direct sign-in choices and frame policy passed before and after reload.')
} finally {
  await browser.close()
}
