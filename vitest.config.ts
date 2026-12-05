import { defineConfig } from 'vitest/config';

/**
 * Single Vitest config for the whole monorepo.
 * Integration tests (`*.int.test.ts`) self-skip unless TEST_DATABASE_URL is set.
 */
export default defineConfig({
  test: {
    include: ['packages/**/src/**/*.test.ts', 'apps/**/src/**/*.test.ts', 'tests/**/*.test.ts'],
    environment: 'node',
    // Integration tests share one database; run files sequentially to avoid cross-test races.
    fileParallelism: false,
  },
});
