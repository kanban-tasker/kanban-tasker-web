import { describe, expect, it } from 'vitest';
import { captureMcpContinuation, clearMcpContinuation, expireMcpContinuation, mcpConsentUrl } from '../../../src/features/auth/mcpContinuation';
import { memoryStorage } from '../../support/storage';

const now = 1_800_000_000_000;
const handle = 'a'.repeat(43);
const entry = { pathname: '/mcp/connect', search: `?kanban_request=${handle}`, hash: '' };

describe('MCP sign-in continuation', () => {
  it('retains only the bounded handle across existing provider returns without extending expiry', () => {
    const storage = memoryStorage();
    const initial = captureMcpContinuation(entry, storage, now);

    expect(initial.request).toEqual({ handle, expiresAt: now + 600_000 });
    expect(captureMcpContinuation(entry, storage, now + 10_000)).toEqual(initial);

    for (const pathname of ['/', '/auth/callback', '/account']) {
      expect(captureMcpContinuation({ pathname, search: '?code=provider-code', hash: '' }, storage, now + 20_000))
        .toEqual(initial);
    }

    expect(storage.getItem(storage.key(0)!)).toBe(JSON.stringify(initial.request));
    expect(captureMcpContinuation({ ...entry, search: '' }, storage, now + 600_000))
      .toEqual({ active: true, request: null });
  });

  it.each([
    '?kanban_request=short',
    `?kanban_request=${handle}&kanban_request=${handle}`,
    `?kanban_request=${handle}&returnUrl=https://attacker.example`,
    '?userId=1',
  ])('rejects unexpected entry parameters: %s', search => {
    const storage = memoryStorage();
    captureMcpContinuation(entry, storage, now);

    expect(captureMcpContinuation({ ...entry, search }, storage, now)).toEqual({ active: true, request: null });
    expect(storage.length).toBe(0);
  });

  it('rejects fragments and does not create a continuation from unrelated routes', () => {
    const storage = memoryStorage();

    expect(captureMcpContinuation({ ...entry, hash: '#return=evil' }, storage, now).request).toBeNull();
    expect(captureMcpContinuation({ ...entry, pathname: '/' }, storage, now).active).toBe(false);

    captureMcpContinuation(entry, storage, now);
    expect(captureMcpContinuation({ ...entry, pathname: '/boards' }, storage, now).active).toBe(false);
    expect(storage.length).toBe(0);
  });

  it('clears only its own pending request', () => {
    const storage = memoryStorage(new Map([['ordinary-session', 'retained']]));
    captureMcpContinuation(entry, storage, now);

    clearMcpContinuation(storage);

    expect(storage.length).toBe(1);
    expect(storage.getItem('ordinary-session')).toBe('retained');
  });

  it('fails the new flow closed when storage is unavailable without failing normal sign-in', () => {
    const storage = memoryStorage();
    storage.getItem = () => { throw new Error('Unavailable'); };
    storage.removeItem = () => { throw new Error('Unavailable'); };

    expect(captureMcpContinuation(entry, storage, now)).toEqual({ active: true, request: null });
    expect(captureMcpContinuation({ ...entry, pathname: '/' }, storage, now))
      .toEqual({ active: false, request: null });
  });

  it.each(['/', '/auth/callback', '/account'])('preserves expired intent on provider return %s and reload without retaining its handle', pathname => {
    const storage = memoryStorage();
    captureMcpContinuation(entry, storage, now);
    const callback = { pathname, search: '?code=provider-code', hash: '' };

    expect(captureMcpContinuation(callback, storage, now + 600_001)).toEqual({ active: true, request: null });
    expect(storage.getItem('kanban-tasker:mcp-continuation:v1')).toBeNull();
    expect([...Array(storage.length)].map((_, index) => storage.getItem(storage.key(index)!)).join('')).not.toContain(handle);
    expect(captureMcpContinuation(callback, storage, now + 610_000)).toEqual({ active: true, request: null });

    clearMcpContinuation(storage);
    expect(captureMcpContinuation(callback, storage, now + 610_000)).toEqual({ active: false, request: null });
  });

  it('keeps timer-expired intent until cancellation, a new request or unrelated navigation', () => {
    const storage = memoryStorage();
    captureMcpContinuation(entry, storage, now);
    expireMcpContinuation(storage);
    expect(captureMcpContinuation({ pathname: '/', search: '', hash: '' }, storage, now)).toEqual({ active: true, request: null });

    const restarted = captureMcpContinuation(entry, storage, now + 610_000);
    expect(restarted.request?.expiresAt).toBe(now + 1_210_000);
    expect(storage.getItem('kanban-tasker:mcp-continuation-expired:v1')).toBeNull();

    expireMcpContinuation(storage);
    expect(captureMcpContinuation({ pathname: '/boards', search: '', hash: '' }, storage, now).active).toBe(false);
    expect(storage.length).toBe(0);
  });

  it('returns only to the configured API authorization path', () => {
    const request = { handle, expiresAt: now + 60_000 };

    expect(mcpConsentUrl('https://api.example', request, now))
      .toBe(`https://api.example/connect/authorize?kanban_request=${handle}`);
    expect(mcpConsentUrl('http://127.0.0.1:5002', request, now))
      .toBe(`http://127.0.0.1:5002/connect/authorize?kanban_request=${handle}`);
    expect(mcpConsentUrl('https://api.example', request, now + 60_000)).toBeNull();
  });

  it.each([
    'http://api.example', 'javascript:alert(1)', 'https://user@api.example',
    'https://api.example?next=evil', 'https://api.example/#evil', 'https://api.example/path',
  ])('rejects an unsafe configured destination: %s', apiBase => {
    expect(mcpConsentUrl(apiBase, { handle, expiresAt: now + 60_000 }, now)).toBeNull();
  });
});
