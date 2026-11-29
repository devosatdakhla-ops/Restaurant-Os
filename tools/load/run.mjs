#!/usr/bin/env node
// The load gate of M4-9 (`npm run load`): boots a branch server and a cloud
// server the way production boots them, runs the two loads against them,
// and answers with both reports and a single verdict. The full ten-minute
// run is the deployment gate; LOAD_SECONDS shortens it for a quick pass.
//
//   npm run load                 # the full ten minutes, both scripts
//   LOAD_SECONDS=30 npm run load # the same shape, a quick gate
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const entry = new URL('../../apps/api/dist/main.js', import.meta.url);
if (!existsSync(entry.pathname)) {
  console.error(
    'The API is not built yet: run `npm run build` first, then `npm run load`.',
  );
  process.exit(1);
}

const SECONDS = process.env.LOAD_SECONDS ?? '600';
const BRANCH_PORT = 3123;
const CLOUD_PORT = 3124;

function startServer(extraEnv, dataDir) {
  return spawn(process.execPath, [entry.pathname], {
    env: {
      ...process.env,
      LOG_LEVEL: 'silent',
      PORT: String(extraEnv.PORT),
      DATA_DIR: dataDir,
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function waitHealthy(url, label) {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const response = await fetch(`${url}/api/v1/health`);
      if (response.ok) {
        return;
      }
    } catch {
      // not up yet
    }
    await delay(500);
  }
  throw new Error(`the ${label} server never answered healthy at ${url}`);
}

async function runScript(script, url) {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [
        new URL(script, import.meta.url).pathname,
        '--url',
        url,
        '--seconds',
        SECONDS,
      ],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      output += chunk;
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      output += chunk;
    });
    child.on('close', (code) => {
      resolve({ code, output });
    });
  });
}

async function main() {
  const dataDir = await mkdtemp(join(tmpdir(), 'ros-load-'));
  const branchServer = startServer(
    { PORT: BRANCH_PORT },
    join(dataDir, 'branch'),
  );
  const cloudServer = startServer(
    { PORT: CLOUD_PORT, APP_ROLE: 'cloud', CLOUD_PGLITE: 'true' },
    join(dataDir, 'cloud'),
  );
  try {
    await waitHealthy(`http://127.0.0.1:${BRANCH_PORT}`, 'branch');
    await waitHealthy(`http://127.0.0.1:${CLOUD_PORT}`, 'cloud');

    const branchRun = await runScript(
      './branch.mjs',
      `http://127.0.0.1:${BRANCH_PORT}`,
    );
    const cloudRun = await runScript(
      './cloud.mjs',
      `http://127.0.0.1:${CLOUD_PORT}`,
    );
    process.stdout.write(branchRun.output);
    process.stdout.write(cloudRun.output);

    const verdict =
      branchRun.code === 0 && cloudRun.code === 0 ? 'met' : 'missed';
    console.log(`\nload verdict: the targets are ${verdict}.`);
    process.exitCode = verdict === 'met' ? 0 : 1;
  } finally {
    for (const server of [branchServer, cloudServer]) {
      server.kill();
    }
    await rm(dataDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
