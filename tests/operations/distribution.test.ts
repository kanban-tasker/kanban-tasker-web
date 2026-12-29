import { readFile } from 'node:fs/promises';
import { build } from 'vite';
import { expect, it } from 'vitest';

it('emits the original license and third-party notices with the static site', async () => {
  const result = await build({
    envDir: false,
    logLevel: 'silent',
    build: { write: false, rollupOptions: { input: 'msal-popup.html' } },
  });
  const output = (Array.isArray(result) ? result : [result]).flatMap(
    (bundle) => 'output' in bundle ? bundle.output : [],
  );
  for (const fileName of ['LICENSE.txt', 'THIRD_PARTY_LICENSES.txt', 'THIRD_PARTY_NOTICES.md']) {
    const asset = output.find((item) => item.fileName === fileName);
    if (asset?.type !== 'asset') throw new Error('Missing distribution asset ' + fileName);
    expect(Buffer.from(asset.source).equals(await readFile(fileName))).toBe(true);
  }
});
