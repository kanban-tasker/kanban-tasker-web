import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'distribution-notices',
      apply: 'build',
      generateBundle() {
        for (const fileName of ['LICENSE.txt', 'THIRD_PARTY_LICENSES.txt', 'THIRD_PARTY_NOTICES.md']) {
          this.emitFile({
            type: 'asset',
            fileName,
            source: readFileSync(new URL(fileName, import.meta.url)),
          });
        }
      },
    },
  ],
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        msalPopup: resolve(__dirname, 'msal-popup.html'),
      },
    },
  },
});
