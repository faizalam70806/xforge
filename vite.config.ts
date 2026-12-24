import { defineConfig, type Plugin } from 'vite';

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
          "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; base-uri 'none'; form-action 'none'",
      },
    },
  ],
};

export default defineConfig({
  base: '/xpp-playground/',
  plugins: [contentSecurityPolicy],
  worker: { format: 'es' },
  build: { target: 'es2023', chunkSizeWarningLimit: 5000 },
});
