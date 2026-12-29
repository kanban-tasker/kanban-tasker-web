// API transport modules read runtime browser configuration at import time.
Object.defineProperty(globalThis, 'window', {
  configurable: true,
  writable: true,
  value: {
    location: { origin: 'http://127.0.0.1:51470' },
    _env_: { VITE_AUTH_MODE: 'local-dev', VITE_API_BASE_URL: 'http://127.0.0.1:51470' },
  },
});
