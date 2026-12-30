import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// G9 route set only: needs local data (data/local, never in CI), so it is not in the main config or the safety gate.
// ROUTE_RUN_DIR=data/local/route-runs/<date> npx vitest run --config tests/routes/vitest.config.ts
export default defineConfig({
  test: { root: fileURLToPath(new URL('../..', import.meta.url)), include: ['tests/routes/**/*.test.ts'] },
});
