import { defineConfig } from '@playwright/test';

const apiPort = process.env.E2E_API_PORT ?? '3210';
const webPort = process.env.E2E_WEB_PORT ?? '5174';
const apiOrigin = `http://127.0.0.1:${apiPort}`;
// The cloud composition of M4-7: its own API process and its own preview,
// so the branches screen runs against the server that serves its routes.
const cloudApiPort = process.env.E2E_CLOUD_API_PORT ?? '3211';
const cloudWebPort = process.env.E2E_CLOUD_WEB_PORT ?? '5175';
const cloudApiOrigin = `http://127.0.0.1:${cloudApiPort}`;

export default defineConfig({
  testDir: './e2e',
  // The house convention: end-to-end files end in `.e2e.ts`, like the API's
  // `*.integration.ts`.
  testMatch: '**/*.e2e.ts',
  // One restaurant, one sequence: the tests share one seeded server, and the
  // login throttler counts attempts per address, so they run one after another.
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: `http://127.0.0.1:${webPort}`,
    actionTimeout: 10_000,
  },
  projects: [
    {
      name: 'branch',
      use: { baseURL: `http://127.0.0.1:${webPort}` },
      testIgnore: '**/cloud-branches.e2e.ts',
    },
    {
      name: 'cloud',
      use: { baseURL: `http://127.0.0.1:${cloudWebPort}` },
      testMatch: '**/cloud-branches.e2e.ts',
    },
  ],
  webServer: [
    {
      command: 'node ../../tools/e2e/api-server.mjs',
      url: `${apiOrigin}/api/v1/health`,
      env: { E2E_API_PORT: apiPort },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `npm run preview -- --host 127.0.0.1 --port ${webPort} --strictPort --bypass-lock`,
      url: `http://127.0.0.1:${webPort}`,
      env: { E2E_API_ORIGIN: apiOrigin },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: 'node ../../tools/e2e/cloud-server.mjs',
      url: `${cloudApiOrigin}/api/v1/health`,
      env: { E2E_CLOUD_API_PORT: cloudApiPort },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `npm run preview -- --host 127.0.0.1 --port ${cloudWebPort} --strictPort --bypass-lock`,
      url: `http://127.0.0.1:${cloudWebPort}`,
      env: { E2E_API_ORIGIN: cloudApiOrigin },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
