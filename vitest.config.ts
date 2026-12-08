import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const src = (p: string) => fileURLToPath(new URL(`./packages/${p}/src/index.ts`, import.meta.url));

export default defineConfig({
  resolve: { alias: { '@psl/core': src('core'), '@psl/psl': src('psl'), '@psl/alpine': src('alpine'), '@psl/fds': src('fds'), '@psl/server': src('server'), '@psl/bridge': src('bridge') } },
  test: { include: ['packages/*/test/**/*.test.ts'] },
});
