import { cpSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';

// pdf.js needs its character maps and standard fonts at run time: served from node_modules in
// development and copied next to the build.
const PDFJS = path.resolve(import.meta.dirname, 'node_modules/pdfjs-dist');
function pdfjsAssets(): Plugin {
  return {
    name: 'pdfjs-assets',
    configureServer(server) {
      server.middlewares.use('/pdfjs', (req, res, next) => {
        const file = path.join(PDFJS, decodeURIComponent((req.url ?? '').split('?')[0]));
        if (!file.startsWith(PDFJS) || !existsSync(file)) return next();
        res.setHeader('Content-Type', 'application/octet-stream');
        res.end(readFileSync(file));
      });
    },
    writeBundle(opts) {
      for (const dir of ['cmaps', 'standard_fonts']) cpSync(path.join(PDFJS, dir), path.join(opts.dir!, 'pdfjs', dir), { recursive: true });
    }
  };
}

/** The integration tests' own database, search index and file folder; they send no mail. */
export const TEST_ENV = {
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://fumibako@localhost:5439/fumibako_test',
  MEILI_INDEX: 'fumibako_test',
  FUMIBAKO_VAR_DIR: 'var/test',
  FUMIBAKO_SCHEDULER: '0',
  FUMIBAKO_TODAY: '2026-12-30',
  MAIL_MODE: 'off'
};

export default defineConfig({
  root: 'web',
  plugins: [react(), pdfjsAssets()],
  build: { outDir: '../dist/web', emptyOutDir: true, chunkSizeWarningLimit: 2000 },
  server: {
    host: '127.0.0.1',
    port: 5181,
    proxy: { '/api': 'http://127.0.0.1:8011' }
  },
  test: {
    root: '.',
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    fileParallelism: false,
    env: TEST_ENV,
    globalSetup: ['tests/setup/seed.ts'],
    testTimeout: 30_000,
    hookTimeout: 120_000
  }
});
