import { type AddressInfo } from 'node:net';

import type { INestApplication } from '@nestjs/common';
import {
  auditLogs,
  branchSettings,
  categories,
  type Db,
  itemModifierGroups,
  items,
  modifierGroups,
  modifierOptions,
  stations,
  taxRates,
} from '@ros/db';
import { eq } from 'drizzle-orm';
import { io, type Socket as ClientSocket } from 'socket.io-client';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DbContext } from '../src/db/db-context.js';
import { api } from './helpers/api.js';
import {
  type AuthFixtures,
  ROLE_PINS,
  seedAuthFixtures,
} from './helpers/auth-fixtures.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';

const CATALOG_URL = '/api/v1';
const QUOTE_URL = '/api/v1/orders/quote';

/**
 * The sold-out toggle of M2-9: the item's own flag rides the route M1-6 gave
 * it, the modifier option joins it with a column and a route of its own, the
 * change reaches the floor's screens as `availability.changed`, the pricing
 * refuses what sold out, and the audit trail holds every flip.
 */
describe('the availability toggle: items and options', () => {
  let app: INestApplication | undefined;
  let db: Db;
  let fixtures: AuthFixtures;
  let url: string;
  let cashierCookie: string;
  let kitchenCookie: string;
  let ownerCookie: string;

  let grill: { id: string };
  let extrasGroup: { id: string };
  let cheese: { id: string };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DbContext, { strict: false }).db;
    fixtures = await seedAuthFixtures(db);
    cashierCookie = await signInByPin(ROLE_PINS.cashier);
    kitchenCookie = await signInByPin(ROLE_PINS.kitchen);
    ownerCookie = await signInByPassword();
    await seedCatalog();
    await app.listen(0);
    const address = app.getHttpServer().address() as AddressInfo;
    url = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  function cookieOf(response: { headers: Record<string, unknown> }): string {
    const raw = response.headers['set-cookie'];
    const first = Array.isArray(raw) ? raw[0] : raw;
    return String(first);
  }

  async function signInByPin(pin: string): Promise<string> {
    const response = await api(app)
      .post('/api/v1/auth/pin')
      .send({ pin })
      .expect(201);
    return cookieOf(response);
  }

  async function signInByPassword(): Promise<string> {
    const response = await api(app)
      .post('/api/v1/auth/password')
      .send({ email: 'owner@test.local', password: 'owner-password-1' })
      .expect(201);
    return cookieOf(response);
  }

  async function seedCatalog(): Promise<void> {
    await db.insert(branchSettings).values({
      id: uuidv7(),
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
    });
    const vat20 = { id: uuidv7() };
    await db.insert(taxRates).values({
      id: vat20.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      name: { ar: 'الضريبة العامة' },
      rateBp: 2000,
      isDefault: true,
    });
    const station = { id: uuidv7() };
    await db.insert(stations).values({
      id: station.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      name: { ar: 'الشوّاية' },
    });
    const category = { id: uuidv7() };
    await db.insert(categories).values({
      id: category.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      name: { ar: 'الأساسية' },
    });
    grill = { id: uuidv7() };
    await db.insert(items).values({
      id: grill.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      categoryId: category.id,
      name: { ar: 'سندويش مشوي' },
      price: 4500,
      taxRateId: vat20.id,
      prepSeconds: 480,
    });
    extrasGroup = { id: uuidv7() };
    await db.insert(modifierGroups).values({
      id: extrasGroup.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      name: { ar: 'إضافات' },
      minSelections: 0,
    });
    cheese = { id: uuidv7() };
    await db.insert(modifierOptions).values({
      id: cheese.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      modifierGroupId: extrasGroup.id,
      name: { ar: 'جبن' },
      priceDelta: 300,
      isAvailable: true,
    });
    await db.insert(itemModifierGroups).values({
      itemId: grill.id,
      modifierGroupId: extrasGroup.id,
    });
  }

  function connect(
    cookie: string,
  ): Promise<{ socket: ClientSocket; heard: string[] }> {
    return new Promise((resolve, reject) => {
      const client = io(url, {
        transports: ['polling'],
        reconnection: false,
        timeout: 4_000,
        extraHeaders: { cookie },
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

  function event(
    client: { socket: ClientSocket; heard: string[] },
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

  it('flips an option to sold out with its audit line, and back', async () => {
    const response = await api(app)
      .patch(`${CATALOG_URL}/modifier-options/${cheese.id}/availability`)
      .set('Cookie', cashierCookie)
      .send({ isAvailable: false })
      .expect(200);
    expect(response.body).toMatchObject({ id: cheese.id, isAvailable: false });

    const auditRows = await db
      .select({
        action: auditLogs.action,
        diff: auditLogs.diff,
        actor: auditLogs.actorUserId,
      })
      .from(auditLogs)
      .where(eq(auditLogs.entityId, cheese.id));
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({
      action: 'catalog.option_availability_changed',
      actor: fixtures.userIds.cashier,
    });
    expect(auditRows[0]?.diff).toMatchObject({
      before: { isAvailable: true },
      after: { isAvailable: false },
    });

    const restored = await api(app)
      .patch(`${CATALOG_URL}/modifier-options/${cheese.id}/availability`)
      .set('Cookie', cashierCookie)
      .send({ isAvailable: true })
      .expect(200);
    expect(restored.body.isAvailable).toBe(true);
  });

  it('lets the kitchen flip too, and refuses a stranger and a foreign id', async () => {
    await api(app)
      .patch(`${CATALOG_URL}/modifier-options/${cheese.id}/availability`)
      .set('Cookie', kitchenCookie)
      .send({ isAvailable: false })
      .expect(200);
    await api(app)
      .patch(`${CATALOG_URL}/modifier-options/${cheese.id}/availability`)
      .set('Cookie', kitchenCookie)
      .send({ isAvailable: true })
      .expect(200);

    // المستخدم بلا جلسة لا يقلب شيئاً.
    await api(app)
      .patch(`${CATALOG_URL}/modifier-options/${cheese.id}/availability`)
      .send({ isAvailable: false })
      .expect(401);

    const foreign = await api(app)
      .patch(`${CATALOG_URL}/modifier-options/${uuidv7()}/availability`)
      .set('Cookie', ownerCookie)
      .send({ isAvailable: false })
      .expect(404);
    expect(foreign.body.error.code).toBe('catalog.not_found');
  });

  it('refuses the sold-out item and the sold-out option in the pricing', async () => {
    await api(app)
      .patch(`${CATALOG_URL}/items/${grill.id}/availability`)
      .set('Cookie', cashierCookie)
      .send({ isAvailable: false })
      .expect(200);
    const soldOut = await api(app)
      .post(QUOTE_URL)
      .set('Cookie', cashierCookie)
      .send({
        lines: [{ itemId: grill.id, quantity: 1 }],
        orderType: 'takeaway',
      })
      .expect(409);
    expect(soldOut.body.error.code).toBe('order.item_unavailable');
    await api(app)
      .patch(`${CATALOG_URL}/items/${grill.id}/availability`)
      .set('Cookie', cashierCookie)
      .send({ isAvailable: true })
      .expect(200);

    await api(app)
      .patch(`${CATALOG_URL}/modifier-options/${cheese.id}/availability`)
      .set('Cookie', cashierCookie)
      .send({ isAvailable: false })
      .expect(200);
    const soldOutOption = await api(app)
      .post(QUOTE_URL)
      .set('Cookie', cashierCookie)
      .send({
        lines: [
          { itemId: grill.id, quantity: 1, modifierOptionIds: [cheese.id] },
        ],
        orderType: 'takeaway',
      })
      .expect(409);
    expect(soldOutOption.body.error.code).toBe('order.item_unavailable');

    // والسطر بلا الخيار النافد يسعّر كما كان.
    const withoutIt = await api(app)
      .post(QUOTE_URL)
      .set('Cookie', cashierCookie)
      .send({
        lines: [{ itemId: grill.id, quantity: 1 }],
        orderType: 'takeaway',
      })
      .expect(201);
    expect(withoutIt.body.totalMinor).toBe(4500);
    await api(app)
      .patch(`${CATALOG_URL}/modifier-options/${cheese.id}/availability`)
      .set('Cookie', cashierCookie)
      .send({ isAvailable: true })
      .expect(200);
  });

  it('announces the change to the POS and the kitchen', async () => {
    const posClient = await connect(cashierCookie);
    const kitchenClient = await connect(kitchenCookie);
    const posHeard = event(posClient, 'availability.changed');
    const kitchenHeard = event(kitchenClient, 'availability.changed');

    await api(app)
      .patch(`${CATALOG_URL}/items/${grill.id}/availability`)
      .set('Cookie', cashierCookie)
      .send({ isAvailable: false })
      .expect(200);

    const posPayload = (await posHeard) as {
      kind: string;
      id: string;
      isAvailable: boolean;
    };
    const kitchenPayload = (await kitchenHeard) as { kind: string; id: string };
    expect(posPayload).toMatchObject({
      kind: 'item',
      id: grill.id,
      isAvailable: false,
    });
    expect(kitchenPayload).toMatchObject({ kind: 'item', id: grill.id });

    const optionHeard = event(posClient, 'availability.changed');
    await api(app)
      .patch(`${CATALOG_URL}/modifier-options/${cheese.id}/availability`)
      .set('Cookie', cashierCookie)
      .send({ isAvailable: false })
      .expect(200);
    const optionPayload = (await optionHeard) as {
      kind: string;
      id: string;
      isAvailable: boolean;
    };
    expect(optionPayload).toMatchObject({
      kind: 'option',
      id: cheese.id,
      isAvailable: false,
    });

    posClient.socket.close();
    kitchenClient.socket.close();
  });
});
