import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const root = resolve(import.meta.dirname, '../..');

export default defineConfig({
  base: './',
  resolve: {
    alias: { '@instance-config': resolve(root, process.env.SWR_CONFIG ?? 'config/instance.json') },
  },
  oxc: {
    jsx: { runtime: 'automatic', importSource: 'preact' },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
  },
  server: { fs: { allow: [ root ] } },
});
