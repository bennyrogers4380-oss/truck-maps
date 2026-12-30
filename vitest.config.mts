import { defineConfig } from 'vitest/config';

// Runs the check-engine unit tests and QA's release-blocking safety specs (tests/safety).
export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts', 'apps/api/src/**/*.test.ts', 'tests/safety/**/*.test.ts'],
  },
});
