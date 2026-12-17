import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: { globals: true, root: './', include: ['perf/**/*.perf.ts'], testTimeout: 600_000, hookTimeout: 300_000, fileParallelism: false },
});
