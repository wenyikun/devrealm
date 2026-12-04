import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['tests/{unit,scenarios,integration}/**/*.test.ts'], testTimeout: 15000 },
});
