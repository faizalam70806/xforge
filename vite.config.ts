import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { serviceWorker } from './src/offline/build.ts';

/**
 * The built page may only load its own files. Nothing can call eval or reach another server,
 * whatever a program does. The development server needs more, so it goes without this.
 */
const contentSecurityPolicy: Plugin = {
  name: 'content-security-policy',
  apply: 'build',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      injectTo: 'head-prepend',
      attrs: {
        'http-equiv': 'Content-Security-Policy',
        content:
          "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; manifest-src 'self'; base-uri 'none'; form-action 'none'",
      },
    },
  ],
};

/** Without internet, the page comes from the service worker. It has to know the files of the build. */
const offline: Plugin = {
  name: 'offline',
  apply: 'build',
  writeBundle({ dir }, bundle) {
    const files = new Map<string, string | Uint8Array>(Object.values(bundle).map((file) => [file.fileName, file.type === 'chunk' ? file.code : file.source]));
    for (const name of readdirSync('public')) files.set(name, readFileSync(join('public', name)));
    writeFileSync(join(dir!, 'sw.js'), serviceWorker(files));
  },
};

export default defineConfig({
  base: '/xforge/',
  plugins: [contentSecurityPolicy, offline],
  worker: { format: 'es' },
  build: { target: 'es2023', chunkSizeWarningLimit: 5000 },
});
