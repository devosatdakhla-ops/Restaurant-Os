import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Each file starts its own database engine (WASM), which is slow when many files run at once.
    hookTimeout: 60_000,
    testTimeout: 60_000,
    // Each test file owns a database, so nothing may leak from one file to the next.
    isolate: true,
  },
});
