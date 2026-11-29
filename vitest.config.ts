import { defineConfig } from 'vitest/config';

// One run covers every workspace. Each workspace keeps its own config file next to its source.
export default defineConfig({
  test: {
    projects: [
      'packages/*',
      'apps/api',
      'apps/web',
      // Repository-level tooling, such as the ESLint rules written in this repository.
      {
        test: {
          name: 'tooling',
          include: ['eslint-rules/**/*.test.ts'],
          environment: 'node',
        },
      },
    ],
  },
});
