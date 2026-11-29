#!/usr/bin/env node
// Runs the built API as a real process and checks it from the outside.
//
// Vitest transforms the sources with a different compiler than the production
// bundle, so a green test run does not prove the bundle boots. This does.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const entry = new URL('../../apps/api/dist/main.js', import.meta.url);

function startServer(extraEnv) {
  return spawn(process.execPath, [entry.pathname], {
    env: { ...process.env, LOG_LEVEL: 'silent', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function collect(stream) {
  let text = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    text += chunk;
  });
  return () => text;
}

async function waitForHealth(port, child, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`server exited early with code ${child.exitCode}`);
    }
    try {
      return await fetch(`http://127.0.0.1:${port}/api/v1/health`, {
        signal: AbortSignal.timeout(1000),
      });
    } catch {
      await delay(200);
    }
  }
  throw new Error(`server did not answer within ${timeoutMs} ms`);
}

async function stop(child) {
  if (child.exitCode === null) {
    child.kill('SIGTERM');
    await new Promise((resolve) => child.once('exit', resolve));
  }
}

async function checkBundleBoots() {
  // A throwaway location, and a directory that does not exist yet: exactly what a
  // first run on a new machine looks like. The server must create it and never
  // touch whatever the machine already has.
  const root = await mkdtemp(join(tmpdir(), 'ros-smoke-'));
  const dataDir = join(root, 'fresh', 'data');
  const port = 30000 + Math.floor(Math.random() * 20000);
  const child = startServer({ PORT: String(port), DATA_DIR: dataDir });
  const stderr = collect(child.stderr);

  try {
    // The server migrates its database before it listens, so answering at all proves the
    // migrations reached the bundle.
    const health = await waitForHealth(port, child, 20000);
    const body = await health.json();
    if (
      health.status !== 200 ||
      body.status !== 'ok' ||
      body.database?.status !== 'up'
    ) {
      throw new Error(
        `health answered ${health.status} ${JSON.stringify(body)}`,
      );
    }
    if (!existsSync(join(dataDir, 'pglite'))) {
      throw new Error('the server did not create its data directory');
    }

    const unknown = await fetch(
      `http://127.0.0.1:${port}/api/v1/does-not-exist`,
    );
    const unknownBody = await unknown.json();
    if (
      unknown.status !== 404 ||
      unknownBody.error?.code !== 'route.not_found'
    ) {
      throw new Error(
        `unknown route answered ${unknown.status} ${JSON.stringify(unknownBody)}`,
      );
    }

    // The branch LAN opens the screens from the same port (M2-21): the built
    // web bundle rides this process, and its deep links answer the page.
    if (
      existsSync(
        new URL('../../apps/web/dist/index.html', import.meta.url).pathname,
      )
    ) {
      const page = await fetch(`http://127.0.0.1:${port}/`);
      const html = await page.text();
      if (
        page.status !== 200 ||
        !page.headers.get('content-type')?.includes('text/html') ||
        !html.includes('id="root"')
      ) {
        throw new Error(
          `the web page answered ${page.status} ${page.headers.get('content-type')}`,
        );
      }
      const deep = await fetch(`http://127.0.0.1:${port}/pos`);
      const deepHtml = await deep.text();
      if (deep.status !== 200 || !deepHtml.includes('id="root"')) {
        throw new Error(`the deep link answered ${deep.status}`);
      }
    }
  } finally {
    await stop(child);
    await rm(root, { recursive: true, force: true });
  }
  if (stderr().trim()) {
    throw new Error(`server wrote to stderr:\n${stderr()}`);
  }
}

async function checkInvalidEnvStopsStartup() {
  const child = startServer({ APP_ROLE: 'shop' });
  const stderr = collect(child.stderr);

  const exitCode = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('server kept running with an invalid APP_ROLE')),
      10000,
    );
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });

  if (exitCode === 0) {
    throw new Error('server exited cleanly although APP_ROLE was invalid');
  }
  if (
    !/APP_ROLE/.test(stderr()) ||
    !/Invalid environment variables/.test(stderr())
  ) {
    throw new Error(
      `startup error does not name the invalid key:\n${stderr()}`,
    );
  }
}

const checks = [
  [
    'the production bundle boots, migrates its database and answers',
    checkBundleBoots,
  ],
  [
    'an invalid environment variable stops startup',
    checkInvalidEnvStopsStartup,
  ],
];

let failed = false;
for (const [name, check] of checks) {
  try {
    await check();
    console.log(`ok    ${name}`);
  } catch (error) {
    failed = true;
    console.log(
      `FAIL  ${name}\n      ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

process.exit(failed ? 1 : 0);
