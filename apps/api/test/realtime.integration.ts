import { type AddressInfo } from 'node:net';

import type { INestApplication } from '@nestjs/common';
import { nodeSettings } from '@ros/db';
import { io, type Socket as ClientSocket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DbContext } from '../src/db/db-context.js';
import {
  RealtimeService,
  roomsOf,
} from '../src/modules/realtime/realtime.service.js';
import { api } from './helpers/api.js';
import {
  type AuthFixtures,
  ROLE_PINS,
  seedAuthFixtures,
} from './helpers/auth-fixtures.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';

/**
 * The realtime layer (M0-10): a handshake without a session is closed, a
 * signed-in client joins the rooms its permissions name, and the only send
 * output — `emitToRoom()` — reaches exactly the clients those rooms hold.
 */
describe('the realtime gateway', () => {
  let app: INestApplication | undefined;
  let db: DbContext['db'];
  let fixtures: AuthFixtures;
  let url: string;
  const waitMs = 400;

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DbContext, { strict: false }).db;
    fixtures = await seedAuthFixtures(db);
    // The gateway rides the app's HTTP server: listen once on a random port,
    // and socket.io-client connects to it like the screens will.
    await app.listen(0);
    const address = app.getHttpServer().address() as AddressInfo;
    url = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  /** Signs a role in over HTTP and returns the raw `sid` cookie pair. */
  async function signIn(role: keyof typeof ROLE_PINS): Promise<string> {
    const response = await api(app)
      .post('/api/v1/auth/pin')
      .send({ pin: ROLE_PINS[role] })
      .expect(201);
    const cookies = response.headers['set-cookie'];
    const raw = String(Array.isArray(cookies) ? cookies[0] : cookies);
    return raw.split(';')[0] ?? '';
  }

  interface Client {
    socket: ClientSocket;
    /** Every event the client heard, in order. */
    heard: string[];
  }

  /** Opens a client socket and records what it hears. */
  function connect(cookie?: string): Promise<Client> {
    return new Promise((resolve, reject) => {
      const client = io(url, {
        transports: ['polling'],
        reconnection: false,
        timeout: 4_000,
        ...(cookie === undefined ? {} : { extraHeaders: { cookie } }),
      });
      const heard: string[] = [];
      client.onAny((event: string) => heard.push(event));
      client.once('connect', () => resolve({ socket: client, heard }));
      client.once('connect_error', (error: Error) => {
        client.close();
        reject(new Error(`connect_error: ${error.message}`));
      });
    });
  }

  /** Resolves when the server closes the client — as a disconnect or as a refused handshake. */
  function closed(client: ClientSocket, timeoutMs = 4_000): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('the client was never closed')),
        timeoutMs,
      );
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      client.once('disconnect', done);
      client.once('connect_error', done);
    });
  }

  /** Resolves when the event arrives; fails after the wait, leaving the log to inspect. */
  function event(
    client: Client,
    name: string,
    timeoutMs = 4_000,
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`no ${name} arrived (heard: ${client.heard})`)),
        timeoutMs,
      );
      client.socket.once(name, (payload: unknown) => {
        clearTimeout(timer);
        resolve(payload);
      });
    });
  }

  const delay = (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms));

  /** The realtime service of the running app, for emitting like a module would. */
  function realtime(): RealtimeService {
    return app!.get(RealtimeService, { strict: false });
  }

  it('closes a handshake with no session', async () => {
    const stranger = io(url, {
      transports: ['polling'],
      reconnection: false,
      timeout: 4_000,
    });
    await expect(closed(stranger)).resolves.toBeUndefined();
    expect(stranger.connected).toBe(false);
    stranger.close();
  });

  it('joins a signed-in cashier the POS room only, by its permissions', async () => {
    const cashier = await connect(await signIn('cashier'));

    const arrived = event(cashier, 'availability.changed');
    realtime().emitToRoom(
      roomsOf.pos(fixtures.branchId),
      'availability.changed',
      {
        itemId: 'i-1',
        available: false,
      },
    );
    await expect(arrived).resolves.toEqual({ itemId: 'i-1', available: false });

    // The cashier holds no kds.read: the kitchen rooms stay closed to them.
    realtime().emitToRoom(
      roomsOf.kdsAll(fixtures.branchId),
      'availability.changed',
      {
        itemId: 'i-2',
      },
    );
    await delay(waitMs);
    expect(cashier.heard).toEqual(['availability.changed']);

    cashier.socket.close();
  });

  it('joins a kitchen client the kitchen rooms but not the POS room', async () => {
    const kitchen = await connect(await signIn('kitchen'));

    const arrived = event(kitchen, 'availability.changed');
    realtime().emitToRoom(
      roomsOf.kdsAll(fixtures.branchId),
      'availability.changed',
      {
        itemId: 'i-3',
      },
    );
    await expect(arrived).resolves.toEqual({ itemId: 'i-3' });

    realtime().emitToRoom(
      roomsOf.pos(fixtures.branchId),
      'availability.changed',
      {
        itemId: 'i-4',
      },
    );
    await delay(waitMs);
    expect(kitchen.heard).toEqual(['availability.changed']);

    kitchen.socket.close();
  });

  it('sends nothing to a room nobody joined, and reaches the board through its own room', async () => {
    const manager = await connect(await signIn('branch_manager'));

    const arrived = event(manager, 'shift.updated');
    realtime().emitToRoom(roomsOf.board(fixtures.branchId), 'shift.updated', {
      shiftId: 's-1',
    });
    await expect(arrived).resolves.toEqual({ shiftId: 's-1' });

    realtime().emitToRoom(
      roomsOf.kdsStation(fixtures.branchId, 'no-such-station'),
      'shift.updated',
      {
        shiftId: 's-2',
      },
    );
    await delay(waitMs);
    expect(manager.heard).toEqual(['shift.updated']);

    manager.socket.close();
  });

  it('keeps the database reachable after the sockets close', async () => {
    const [node] = await db
      .select({ tenantId: nodeSettings.tenantId })
      .from(nodeSettings)
      .limit(1);
    expect(node?.tenantId).toBe(fixtures.tenantId);
  });
});
