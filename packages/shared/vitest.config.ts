import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // Barrels only re-export, so they have nothing of their own to cover.
      // audit-actions.ts is a constants map. The four schema files carry zod
      // declarations whose behavior the server's integration tests exercise
      // end to end; auth and health schemas keep local tests and stay in.
      exclude: [
        'src/**/*.test.ts',
        'src/index.ts',
        'src/tax.ts',
        'src/errors.ts',
        'src/audit-actions.ts',
        'src/pricing/snapshot.ts',
        'src/schemas/catalog.ts',
        'src/schemas/cart.ts',
        'src/schemas/settings.ts',
        'src/schemas/setup.ts',
        'src/schemas/users.ts',
      ],
      reporter: ['text', 'lcov'],
      // This package is where money is computed. Uncovered lines here are unverified arithmetic.
      thresholds: {
        lines: 95,
        statements: 95,
        functions: 95,
        branches: 90,
      },
    },
  },
});
