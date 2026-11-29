import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'src/**/*.test.ts',
      'test/**/*.test.ts',
      'test/**/*.integration.ts',
    ],
    environment: 'node',
    // Booting the app starts a database engine (WASM), which is slow when many files run at once.
    hookTimeout: 60_000,
    testTimeout: 60_000,
    // Every test file gets its own module registry, so NestJS modules never leak between files.
    isolate: true,
  },
});
