import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts', 'apps/*/src/**/*.test.tsx'],
    exclude: ['**/node_modules/**', 'apps/web/e2e/**'],
    testTimeout: 30000,
  },
});
