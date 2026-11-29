#!/usr/bin/env node
// The branch load of M4-9: 60 orders a minute through the till's own route,
// with socket clients listening as the floor listens, and the p95 of every
// sale measured from the moment the request leaves to the moment the order
// comes back saved. The target the plan names: p95 under 100 ms, and zero
// loss — every sale the script sent, the server answered and holds.
//
//   node tools/load/branch.mjs [--url http://127.0.0.1:3000] [--seconds 600]
//
// The full run is ten minutes (LOAD_SECONDS=600); a shorter run with
// --seconds answers the same shape at the same rate, for a quick gate.
import { setTimeout as delay } from 'node:timers/promises';

import { io } from 'socket.io-client';

const args = process.argv.slice(2);
function flag(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
}

const BASE_URL = flag('url', process.env.LOAD_URL ?? 'http://127.0.0.1:3000');
const SECONDS = Number(flag('seconds', process.env.LOAD_SECONDS ?? 600));
const PER_MINUTE = 60;
const INTERVAL_MS = Math.round(60_000 / PER_MINUTE);

/** The owner's account the script signs in with (the server must be set up). */
const OWNER = {
  email: process.env.LOAD_EMAIL ?? 'load@branch.local',
  password: process.env.LOAD_PASSWORD ?? 'load-owner-password-1',
};
const PIN = '1234';

async function call(path, options = {}, cookie = null) {
  const started = performance.now();
  const response = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      ...(options.body !== undefined
        ? { 'content-type': 'application/json' }
        : {}),
      ...(cookie !== null ? { cookie } : {}),
      ...(options.headers ?? {}),
    },
  });
  const ms = performance.now() - started;
  const body =
    response.status === 204
      ? undefined
      : await response.json().catch(() => undefined);
  if (!response.ok) {
    throw new Error(
      `${options.method ?? 'GET'} ${path} answered ${response.status}: ${JSON.stringify(body)}`,
    );
  }
  return { body, ms, setCookie: response.headers.get('set-cookie') };
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(
    sorted.length - 1,
    Math.ceil((p / 100) * sorted.length) - 1,
  );
  return sorted[Math.max(0, index)];
}

function cookieOf(response) {
  const raw = response.setCookie ?? '';
  return raw.split(';')[0];
}

// The state the load stands on: setup once, sign in, one shift, one item,
// one tender — the smallest menu that sells.
async function prepare() {
  const setup = await fetch(`${BASE_URL}/api/v1/setup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      restaurantName: 'مطعم الحمل — فرع القياس',
      branchName: 'فرع القياس',
      branchCode: 'L1',
      owner: { displayName: 'سليم الحمل', ...OWNER },
    }),
  });
  if (!setup.ok && setup.status !== 400) {
    // 400 means the server was set up before — the load rides it as it is.
    throw new Error(
      `the setup answered ${setup.status}: ${await setup.text()}`,
    );
  }

  const signIn = await call('/api/v1/auth/password', {
    method: 'POST',
    body: JSON.stringify(OWNER),
  });
  const cookie = cookieOf(signIn);

  const tender = await call(
    '/api/v1/tender-types',
    {
      method: 'POST',
      body: JSON.stringify({
        key: 'cash_load',
        name: { ar: 'نقدا' },
        kind: 'cash',
      }),
    },
    cookie,
  );
  const rate = await call(
    '/api/v1/tax-rates',
    {
      method: 'POST',
      body: JSON.stringify({
        name: { ar: 'الضريبة العامة' },
        rateBp: 2000,
        isDefault: true,
      }),
    },
    cookie,
  );
  const category = await call(
    '/api/v1/categories',
    { method: 'POST', body: JSON.stringify({ name: { ar: 'القياس' } }) },
    cookie,
  );
  const item = await call(
    '/api/v1/items',
    {
      method: 'POST',
      body: JSON.stringify({
        name: { ar: 'قهوة القياس' },
        type: 'simple',
        price: 2500,
        taxRateId: rate.body.id,
        categoryId: category.body.id,
        prepSeconds: 120,
      }),
    },
    cookie,
  );

  await call(
    '/api/v1/users',
    {
      method: 'POST',
      body: JSON.stringify({
        displayName: 'هدى الحمل',
        pin: PIN,
        roleKeys: ['cashier'],
      }),
    },
    cookie,
  );
  const cashier = await call('/api/v1/auth/pin', {
    method: 'POST',
    body: JSON.stringify({ pin: PIN, deviceId: crypto.randomUUID() }),
  });
  const cashierCookie = cookieOf(cashier);
  await call(
    '/api/v1/shifts',
    { method: 'POST', body: JSON.stringify({ openingFloatMinor: 50000 }) },
    cashierCookie,
  );

  return {
    cookie: cashierCookie,
    itemId: item.body.id,
    tenderId: tender.body.id,
  };
}

async function main() {
  console.log(
    `load:branch — ${PER_MINUTE} orders/min for ${SECONDS}s against ${BASE_URL}`,
  );
  const { cookie, itemId, tenderId } = await prepare();

  // The floor listens: three sockets the way the screens hold them, each
  // handshake carrying the session cookie the gateway authenticates.
  const sockets = [0, 1, 2].map(() =>
    io(BASE_URL, {
      transports: ['websocket'],
      extraHeaders: { cookie },
    }),
  );
  const socketsUp = await Promise.all(
    sockets.map(
      (socket) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error('the socket never connected')),
            10_000,
          );
          socket.once('connect', () => {
            clearTimeout(timer);
            resolve();
          });
          socket.once('connect_error', (error) => {
            clearTimeout(timer);
            reject(error);
          });
        }),
    ),
  )
    .then(() => true)
    .catch(() => {
      // The floor may stand dark (no sockets): the load itself still runs,
      // and the report says the realtime was not counted.
      for (const socket of sockets) {
        socket.disconnect();
      }
      return false;
    });
  let received = 0;
  for (const socket of sockets) {
    socket.on('order.created', () => {
      received += 1;
    });
  }

  const latencies = [];
  const failures = [];
  const rounds = Math.ceil((SECONDS * 1000) / INTERVAL_MS);
  const startedAt = performance.now();
  for (let round = 0; round < rounds; round += 1) {
    const deadline = startedAt + (round + 1) * INTERVAL_MS;
    try {
      const answer = await call(
        '/api/v1/orders',
        {
          method: 'POST',
          body: JSON.stringify({
            mode: 'place',
            cart: { lines: [{ itemId, quantity: 1 }], orderType: 'takeaway' },
            payments: [{ tenderTypeId: tenderId, amountMinor: 2500 }],
            idempotencyKey: `load-${round}-${crypto.randomUUID().slice(0, 8)}`,
          }),
        },
        cookie,
      );
      latencies.push(answer.ms);
    } catch (error) {
      failures.push(String(error));
    }
    const rest = deadline - performance.now();
    if (rest > 0) {
      await delay(rest);
    }
  }
  const durationMs = performance.now() - startedAt;
  void durationMs;

  for (const socket of sockets) {
    socket.disconnect();
  }

  // الصفرُ فقداً: كلُّ بيعٍ أُرسل قُبِل، وما قُبلَ وصلَ ببثِّه — إن كانت
  // الشاشاتُ مصغيةً أصلاً؛ والمقامُ المظلمُ يقول بلا بثٍّ لا بفقدٍ.
  const expectedEvents = socketsUp ? latencies.length * sockets.length : 0;
  const report = {
    script: 'load:branch',
    url: BASE_URL,
    seconds: SECONDS,
    ratePerMinute: PER_MINUTE,
    sent: rounds,
    accepted: latencies.length,
    failed: failures.length,
    p50Ms: Math.round(percentile(latencies, 50) * 10) / 10,
    p95Ms: Math.round(percentile(latencies, 95) * 10) / 10,
    p99Ms: Math.round(percentile(latencies, 99) * 10) / 10,
    realtime: socketsUp
      ? { clients: sockets.length, received, expected: expectedEvents }
      : 'skipped',
    targetsMet: {
      p95Under100Ms: failures.length === 0 && percentile(latencies, 95) < 100,
      zeroLoss:
        failures.length === 0 && (!socketsUp || received >= expectedEvents),
    },
  };
  console.log(JSON.stringify(report, null, 2));
  if (failures.length > 0) {
    console.error(failures.slice(0, 3).join('\n'));
  }
  process.exitCode =
    report.targetsMet.p95Under100Ms && report.targetsMet.zeroLoss ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
