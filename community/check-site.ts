import assert from 'node:assert/strict';

// Run against the standalone container, before adding any external proxy or identity gate.
const port = Number(process.argv[2] ?? 51472);
assert(Number.isInteger(port) && port > 0 && port <= 65535, 'Expected a loopback port');
const get = (path: string) =>
  fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual', signal: AbortSignal.timeout(5000) });

const index = await get('/');
assert.equal(index.status, 200);
const app = await index.text();
assert.match(app, /<html\b/i);

for (const path of ['/boards', '/account', '/auth/callback?code=fixture']) {
  const response = await get(path);
  assert.equal(response.status, 200, path);
  assert.equal(await response.text(), app, path);
}

for (const path of [
  '/signin',
  '/signin/native',
  '/mobile/callback?code=fixture',
  '/api/v1/unknown',
  '/signin-oidc?code=fixture',
]) {
  const response = await get(path);
  assert.equal(response.status, 404, path);
  assert.notEqual(await response.text(), app, path);
  assert.match(response.headers.get('cache-control') ?? '', /no-store/, path);
}
