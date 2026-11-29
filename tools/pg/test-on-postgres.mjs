#!/usr/bin/env node
// Runs the whole test suite against a real PostgreSQL server (`npm run test:pg`).
//
// PGlite is PostgreSQL compiled to WebAssembly, but it is still a different build.
// This is how the repository proves that the SQL written against it behaves the
// same on the server the cloud runs on.
//
// The server is PostgreSQL itself, started from the binaries of the
// `embedded-postgres` package in a temporary directory, on a free port, and
// removed afterwards. Nothing has to be installed or started by hand.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import os from 'node:os';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import EmbeddedPostgres from 'embedded-postgres';

const require = createRequire(import.meta.url);

/** Lets the operating system pick a port nothing else is using. */
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function main() {
  const directory = mkdtempSync(join(tmpdir(), 'ros-postgres-'));
  const port = await freePort();
  // The server's own output is kept out of the way and shown only if something goes wrong.
  const serverLog = [];
  const server = new EmbeddedPostgres({
    databaseDir: join(directory, 'data'),
    user: 'ros',
    password: 'ros',
    port,
    persistent: false,
    initdbFlags: ['--no-locale', '--encoding=UTF8'],
    // Durability is irrelevant to a server that lives for one test run. Speed is not.
    postgresFlags: [
      '-c',
      'fsync=off',
      '-c',
      'synchronous_commit=off',
      '-c',
      'full_page_writes=off',
      '-c',
      'max_connections=100',
    ],
    onLog: (message) => serverLog.push(message),
    onError: (message) => serverLog.push(String(message)),
  });

  let exitCode;
  try {
    await server.initialise();
    await server.start();
    console.log(
      `PostgreSQL is running on 127.0.0.1:${port}. Running the test suite against it...`,
    );

    const vitest = join(
      dirname(require.resolve('vitest/package.json')),
      'vitest.mjs',
    );
    // Every worker loads PGlite into memory; more workers than the machine has
    // CPUs makes the operating system kill them, so the cap follows the machine.
    const maxWorkers = Math.max(1, Math.min(6, os.cpus().length));
    const child = spawn(
      process.execPath,
      [vitest, 'run', `--maxWorkers=${maxWorkers}`],
      {
        stdio: 'inherit',
        env: {
          ...process.env,
          DATABASE_URL: `postgres://ros:ros@127.0.0.1:${port}/postgres`,
        },
      },
    );
    exitCode = await new Promise((resolve) =>
      child.once('exit', (code) => resolve(code ?? 1)),
    );
  } finally {
    await server.stop();
    rmSync(directory, { recursive: true, force: true });
  }

  if (exitCode !== 0) {
    console.error(
      `\nLast lines of the PostgreSQL server log:\n${serverLog.slice(-30).join('\n')}`,
    );
  }
  process.exitCode = exitCode;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
