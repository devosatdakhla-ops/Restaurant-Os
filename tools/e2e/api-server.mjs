#!/usr/bin/env node
// The API process of the end-to-end tests: the production bundle, booted on a
// throwaway PGlite directory, seeded with the demo restaurant and its known
// sign-ins (the cashier PIN of the seed is what the tests sign in with).
//
// Playwright starts this script as a webServer, waits for the health route,
// and stops it with SIGTERM when the run ends — the stop handler kills the
// server and removes the throwaway directory.
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const repoRoot = resolve(new URL('../../', import.meta.url).pathname);
const apiDir = join(repoRoot, 'apps', 'api');
const port = process.env.E2E_API_PORT ?? '3210';

const dataDir = await mkdtemp(join(tmpdir(), 'ros-e2e-'));
let server;
let stopping = false;

function run(command, args) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd: apiDir,
      env: { ...process.env, DATA_DIR: dataDir, LOG_LEVEL: 'warn' },
      stdio: 'inherit',
    });
    child.once('exit', (code) => {
      if (code === 0) {
        resolvePromise();
      } else {
        rejectPromise(
          new Error(`${command} ${args.join(' ')} exited with code ${code}`),
        );
      }
    });
    child.once('error', rejectPromise);
  });
}

async function waitForHealth() {
  const url = `http://127.0.0.1:${port}/api/v1/health`;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (stopping || (server !== undefined && server.exitCode !== null)) {
      throw new Error('the API process stopped before answering health');
    }
    try {
      const answer = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (answer.ok) {
        return;
      }
    } catch {
      // Not up yet; try again.
    }
    await delay(200);
  }
  throw new Error('the API did not answer within 30 seconds');
}

// The seed bundle needs the same throwaway directory the server will use.
await run('node', [join(apiDir, 'dist', 'seed.js')]);

server = spawn('node', [join(apiDir, 'dist', 'main.js')], {
  cwd: apiDir,
  env: { ...process.env, DATA_DIR: dataDir, PORT: port, LOG_LEVEL: 'warn' },
  stdio: 'inherit',
});
await waitForHealth();

console.log(`e2e API ready on http://127.0.0.1:${port} (data: ${dataDir})`);

async function stop() {
  if (stopping) {
    return;
  }
  stopping = true;
  if (server !== undefined && server.exitCode === null) {
    server.kill('SIGTERM');
    await new Promise((resolvePromise) => server.once('exit', resolvePromise));
  }
  await rm(dataDir, { recursive: true, force: true });
}

process.on('SIGTERM', () => {
  void stop().then(() => process.exit(0));
});
process.on('SIGINT', () => {
  void stop().then(() => process.exit(0));
});

// Stay alive; Playwright stops this process when the test run ends.
setInterval(() => undefined, 1 << 30);
