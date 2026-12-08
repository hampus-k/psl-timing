import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { fileURLToPath } from 'node:url';

const src = (p: string) => fileURLToPath(new URL(`../${p}/src/index.ts`, import.meta.url));

export default defineConfig({
  plugins: [svelte()],
  resolve: { alias: { '@psl/core': src('core'), '@psl/psl': src('psl'), '@psl/alpine': src('alpine') } },
  server: {
    // Under utveckling: vite på 5173, servern på 8080.
    proxy: { '/ws': { target: 'ws://127.0.0.1:8080', ws: true }, '/api': 'http://127.0.0.1:8080' },
  },
  build: { outDir: 'dist', target: 'es2022' },
});
