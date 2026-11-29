import { type AddressInfo } from 'node:net';

import type { INestApplication } from '@nestjs/common';
import {
  branchSettings,
  categories,
  type Db,
  items,
  kdsDevices,
  orderLines,
  orders as ordersTable,
  stations,
  taxRates,
  tenderTypes,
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

const KDS_URL = '/api/v1/kds';
const ORDERS_URL = '/api/v1/orders';

/** أسعار عيّنات هذا الملف، لحساب الدفع الكامل عند الإرسال. */
const PRICES: Record<string, number> = {};

/**
 * The kitchen API of M2-8: the hands of the kitchen — a line starts cooking
 * and the order prepares, the last line ready makes the order ready, the bump
 * clears a whole order or a whole counter, and the recall brings the last
 * bump back to work. The state machine of `@ros/shared` rules every line,
 * and nothing sent to the kitchen is ever edited by anything else.
 */
describe('the kitchen API: line states, bump and recall', () => {
  let app: INestApplication | undefined;
  let db: Db;
  let fixtures: AuthFixtures;
  let url: string;
  let kitchenCookie: string;
  let cashierCookie: string;

  let stationA: { id: string };
  let stationB: { id: string };
  let grill: { id: string };
  let drinks: { id: string };
  let cash: { id: string };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DbContext, { strict: false }).db;
    fixtures = await seedAuthFixtures(db);
    kitchenCookie = await signInByPin(ROLE_PINS.kitchen);
    cashierCookie = await signInByPin(ROLE_PINS.cashier);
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
    stationA = { id: uuidv7() };
    await db.insert(stations).values({
      id: stationA.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      name: { ar: 'الشوّاية' },
    });
    stationB = { id: uuidv7() };
    await db.insert(stations).values({
      id: stationB.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      name: { ar: 'المشروبات' },
    });
    const category = { id: uuidv7() };
    await db.insert(categories).values({
      id: category.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      name: { ar: 'الأساسية' },
    });
    grill = { id: uuidv7() };
    PRICES[grill.id] = 4500;
    await db.insert(items).values({
      id: grill.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      categoryId: category.id,
      name: { ar: 'سندويش مشوي' },
      price: PRICES[grill.id]!,
      taxRateId: vat20.id,
      stationId: stationA.id,
      prepSeconds: 480,
    });
    drinks = { id: uuidv7() };
    PRICES[drinks.id] = 1500;
    await db.insert(items).values({
      id: drinks.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      categoryId: category.id,
      name: { ar: 'عصير' },
      price: PRICES[drinks.id]!,
      taxRateId: vat20.id,
      stationId: stationB.id,
      prepSeconds: 60,
    });
    cash = { id: uuidv7() };
    await db.insert(tenderTypes).values({
      id: cash.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      key: 'cash',
      name: { ar: 'نقداً' },
      kind: 'cash',
      opensDrawer: true,
    });
  }

  /** يرسل طلباً مدفوعاً كاملاً بالمسارات الحقيقية ويعيد معرفه. */
  async function sentOrder(
    lines: Array<{ itemId: string; quantity: number }>,
  ): Promise<string> {
    const total = lines.reduce(
      (sum, line) => sum + PRICES[line.itemId]! * line.quantity,
      0,
    );
    const placed = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'place',
        cart: { lines, orderType: 'takeaway' },
        payments: [{ tenderTypeId: cash.id, amountMinor: total }],
      })
      .expect(201);
    return placed.body.id as string;
  }

  /** معرفات أسطر الطلب الحقيقية من القاعدة، بالصنف. */
  async function lineIdsOf(orderId: string): Promise<Record<string, string>> {
    const rows = await db
      .select({ id: orderLines.id, itemId: orderLines.itemId })
      .from(orderLines)
      .where(eq(orderLines.orderId, orderId));
    const lineIds: Record<string, string> = {};
    for (const row of rows) {
      if (row.itemId === grill.id) lineIds.grill = row.id;
      if (row.itemId === drinks.id) lineIds.drinks = row.id;
    }
    return lineIds;
  }

  function connect(
    cookie: string,
    stationId?: string,
  ): Promise<{ socket: ClientSocket; heard: string[] }> {
    return new Promise((resolve, reject) => {
      const client = io(url, {
        transports: ['polling'],
        reconnection: false,
        timeout: 4_000,
        extraHeaders: { cookie },
        ...(stationId === undefined ? {} : { auth: { stationId } }),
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

  it('refuses a recall before anything was bumped', async () => {
    const response = await api(app)
      .post(`${KDS_URL}/recall`)
      .set('Cookie', kitchenCookie)
      .expect(404);
    expect(response.body.error.code).toBe('kds.nothing_to_recall');
  });

  it('answers the kitchen screen its own identity from its device (M2-17)', async () => {
    // شاشةٌ مسمّاة على عدّة الشوّاية، وأخرى بلا عدّة = عرض كل المحطات.
    const grillScreen = uuidv7();
    const allScreen = uuidv7();
    await db.insert(kdsDevices).values([
      {
        id: grillScreen,
        tenantId: fixtures.tenantId,
        branchId: fixtures.branchId,
        name: 'شاشة الشوّاية',
        stationId: stationA.id,
      },
      {
        id: allScreen,
        tenantId: fixtures.tenantId,
        branchId: fixtures.branchId,
        name: 'شاشة الطابور',
        stationId: null,
      },
    ]);

    const screen = await api(app)
      .get(`${KDS_URL}/devices/${grillScreen}`)
      .set('Cookie', kitchenCookie)
      .expect(200);
    expect(screen.body).toEqual({
      id: grillScreen,
      name: 'شاشة الشوّاية',
      stationId: stationA.id,
    });

    const all = await api(app)
      .get(`${KDS_URL}/devices/${allScreen}`)
      .set('Cookie', kitchenCookie)
      .expect(200);
    expect(all.body.stationId).toBeNull();

    // الغائب والأجنبي والمعطوب: رفضٌ واحد يخفي المعرّفات.
    const missing = await api(app)
      .get(`${KDS_URL}/devices/${uuidv7()}`)
      .set('Cookie', kitchenCookie)
      .expect(404);
    expect(missing.body.error.code).toBe('kds.device_unknown');

    await api(app)
      .get(`${KDS_URL}/devices/not-a-uuid`)
      .set('Cookie', kitchenCookie)
      .expect(400);
  });

  it('starts a line cooking and the order prepares with it', async () => {
    const orderId = await sentOrder([
      { itemId: grill.id, quantity: 1 },
      { itemId: drinks.id, quantity: 1 },
    ]);
    const lineIds = await lineIdsOf(orderId);

    const response = await api(app)
      .patch(`${ORDERS_URL}/${orderId}/lines/${lineIds.grill}`)
      .set('Cookie', kitchenCookie)
      .send({ lineStatus: 'cooking' })
      .expect(200);

    expect(response.body).toMatchObject({ status: 'preparing' });
    expect(
      response.body.lines.find(
        (line: { id: string }) => line.id === lineIds.grill,
      ),
    ).toMatchObject({ lineStatus: 'cooking' });
    expect(
      response.body.lines.find(
        (line: { id: string }) => line.id === lineIds.drinks,
      ),
    ).toMatchObject({ lineStatus: 'pending' });

    // والانتقال نفسه لا يتكرر: سطرٌ على العدّة لا يُطبخ مرتين.
    const again = await api(app)
      .patch(`${ORDERS_URL}/${orderId}/lines/${lineIds.grill}`)
      .set('Cookie', kitchenCookie)
      .send({ lineStatus: 'cooking' })
      .expect(409);
    expect(again.body.error.code).toBe('order.invalid_transition');
  });

  it('makes the order ready when its last line is, and announces it to the board', async () => {
    const preparing = await db
      .select({ id: ordersTable.id })
      .from(ordersTable)
      .where(eq(ordersTable.status, 'preparing'));
    const orderId = preparing[preparing.length - 1]!.id;
    const lineIds = await lineIdsOf(orderId);

    const stationClient = await connect(kitchenCookie);
    const boardClient = await connect(kitchenCookie);
    // الانتظار قبل الفعل: حدثُ السطر الأول ثم الثاني، ثم بثُّ الجهوز.
    // والعميل بلا محطة: في kds:all يسمع سطرَي العدّتين معاً.
    const firstLine = event(stationClient, 'line.updated');
    const boardReady = event(boardClient, 'order.ready');

    // السطر الأول يجوز: الطلب ما يزال قيد التحضير.
    const first = await api(app)
      .patch(`${ORDERS_URL}/${orderId}/lines/${lineIds.drinks}`)
      .set('Cookie', kitchenCookie)
      .send({ lineStatus: 'ready' })
      .expect(200);
    expect(first.body.status).toBe('preparing');

    const firstPayload = (await firstLine) as { orderLineIds: string[] };
    expect(firstPayload.orderLineIds).toEqual([lineIds.drinks]);

    // وآخر سطر يجوز: الطلب جاهز، والنداء تسمع بثّ الجهوز.
    const secondLine = event(stationClient, 'line.updated');
    const second = await api(app)
      .patch(`${ORDERS_URL}/${orderId}/lines/${lineIds.grill}`)
      .set('Cookie', kitchenCookie)
      .send({ lineStatus: 'ready' })
      .expect(200);
    expect(second.body.status).toBe('ready');

    const secondPayload = (await secondLine) as { orderLineIds: string[] };
    expect(secondPayload.orderLineIds).toEqual([lineIds.grill]);
    const readyPayload = (await boardReady) as {
      orderId: string;
      status: string;
    };
    expect(readyPayload).toMatchObject({ orderId, status: 'ready' });

    const [row] = await db
      .select({ readyAt: ordersTable.readyAt })
      .from(ordersTable)
      .where(eq(ordersTable.id, orderId));
    expect(row?.readyAt).not.toBeNull();

    stationClient.socket.close();
    boardClient.socket.close();
  });

  it('refuses kitchen work on a parked cart and on a foreign line', async () => {
    const parked = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'park',
        cart: {
          lines: [{ itemId: grill.id, quantity: 1 }],
          orderType: 'takeaway',
        },
      })
      .expect(201);
    const parkedLines = await db
      .select({ id: orderLines.id })
      .from(orderLines)
      .where(eq(orderLines.orderId, parked.body.id));

    const parkedPatch = await api(app)
      .patch(`${ORDERS_URL}/${parked.body.id}/lines/${parkedLines[0]!.id}`)
      .set('Cookie', kitchenCookie)
      .send({ lineStatus: 'cooking' })
      .expect(409);
    expect(parkedPatch.body.error.code).toBe('order.invalid_transition');

    const orderId = await sentOrder([{ itemId: grill.id, quantity: 1 }]);
    const foreign = await api(app)
      .patch(`${ORDERS_URL}/${orderId}/lines/${uuidv7()}`)
      .set('Cookie', kitchenCookie)
      .send({ lineStatus: 'cooking' })
      .expect(400);
    expect(foreign.body.error.code).toBe('validation.failed');

    // والكاشير لا يد للمطبخ: kds.write ليست له.
    const lineIds = await lineIdsOf(orderId);
    await api(app)
      .patch(`${ORDERS_URL}/${orderId}/lines/${lineIds.grill}`)
      .set('Cookie', cashierCookie)
      .send({ lineStatus: 'cooking' })
      .expect(403);
  });

  it('bumps a whole order at once, and the order readies with its lines', async () => {
    const orderId = await sentOrder([
      { itemId: grill.id, quantity: 1 },
      { itemId: drinks.id, quantity: 1 },
    ]);

    const response = await api(app)
      .post(`${KDS_URL}/bump`)
      .set('Cookie', kitchenCookie)
      .send({ target: 'order', orderId })
      .expect(200);

    const bumped = (
      response.body.orders as Array<{
        id: string;
        status: string;
        lines: Array<{ lineStatus: string }>;
      }>
    )[0]!;
    expect(bumped).toMatchObject({ id: orderId, status: 'ready' });
    expect(bumped.lines.every((line) => line.lineStatus === 'ready')).toBe(
      true,
    );
  });

  it('bumps a whole counter, and the order readies only when its last counter does', async () => {
    const orderId = await sentOrder([
      { itemId: grill.id, quantity: 1 },
      { itemId: drinks.id, quantity: 1 },
    ]);

    const grillBump = await api(app)
      .post(`${KDS_URL}/bump`)
      .set('Cookie', kitchenCookie)
      .send({ target: 'station', stationId: stationA.id })
      .expect(200);
    const afterGrill = (
      grillBump.body.orders as Array<{ id: string; status: string }>
    ).find((candidate) => candidate.id === orderId)!;
    // الشوّاية أسقطت سطرها، والمشروبات ما يزال ينتظر: الطلب قيد التحضير.
    expect(afterGrill.status).toBe('preparing');

    const drinksBump = await api(app)
      .post(`${KDS_URL}/bump`)
      .set('Cookie', kitchenCookie)
      .send({ target: 'station', stationId: stationB.id })
      .expect(200);
    const afterDrinks = (
      drinksBump.body.orders as Array<{ id: string; status: string }>
    ).find((candidate) => candidate.id === orderId)!;
    expect(afterDrinks.status).toBe('ready');
  });

  it('shows the per-station state of an order in the all-stations view', async () => {
    const orderId = await sentOrder([
      { itemId: grill.id, quantity: 1 },
      { itemId: drinks.id, quantity: 1 },
    ]);
    const lineIds = await lineIdsOf(orderId);
    await api(app)
      .patch(`${ORDERS_URL}/${orderId}/lines/${lineIds.grill}`)
      .set('Cookie', kitchenCookie)
      .send({ lineStatus: 'ready' })
      .expect(200);

    const all = await api(app)
      .get(`${KDS_URL}/orders?stationId=all`)
      .set('Cookie', kitchenCookie)
      .expect(200);
    const found = (
      all.body as Array<{
        id: string;
        lines: Array<{
          id: string;
          lineStatus: string;
          stationId: string | null;
        }>;
      }>
    ).find((candidate) => candidate.id === orderId)!;
    // حالة كل محطة ظاهرة: سطر الشوّاية جاهز وسطر المشروبات ينتظر.
    expect(found.lines.find((line) => line.id === lineIds.grill)).toMatchObject(
      {
        stationId: stationA.id,
        lineStatus: 'ready',
      },
    );
    expect(
      found.lines.find((line) => line.id === lineIds.drinks),
    ).toMatchObject({
      stationId: stationB.id,
      lineStatus: 'pending',
    });
  });

  it('recalls the last bump back to work, and corrects the order it readied', async () => {
    const orderId = await sentOrder([
      { itemId: grill.id, quantity: 1 },
      { itemId: drinks.id, quantity: 1 },
    ]);
    const lineIds = await lineIdsOf(orderId);

    // إسقاطان متتاليان بسطرين، ووقتُ كل إسقاط أحدث مما قبله — فالاسترجاع
    // يعود بالأحدث ثم بالأقدم، وهو ما يطلبه يدُ المطبخ.
    await api(app)
      .patch(`${ORDERS_URL}/${orderId}/lines/${lineIds.grill}`)
      .set('Cookie', kitchenCookie)
      .send({ lineStatus: 'ready' })
      .expect(200);
    const readied = await api(app)
      .patch(`${ORDERS_URL}/${orderId}/lines/${lineIds.drinks}`)
      .set('Cookie', kitchenCookie)
      .send({ lineStatus: 'ready' })
      .expect(200);
    expect(readied.body.status).toBe('ready');

    const first = await api(app)
      .post(`${KDS_URL}/recall`)
      .set('Cookie', kitchenCookie)
      .expect(200);
    expect(first.body).toMatchObject({ id: orderId, status: 'preparing' });
    expect(
      first.body.lines.find(
        (line: { id: string }) => line.id === lineIds.drinks,
      ),
    ).toMatchObject({ lineStatus: 'cooking' });
    expect(
      first.body.lines.find(
        (line: { id: string }) => line.id === lineIds.grill,
      ),
    ).toMatchObject({ lineStatus: 'ready' });

    const second = await api(app)
      .post(`${KDS_URL}/recall`)
      .set('Cookie', kitchenCookie)
      .expect(200);
    expect(second.body.id).toBe(orderId);
    expect(
      (second.body.lines as Array<{ id: string; lineStatus: string }>).every(
        (line) => line.lineStatus !== 'ready',
      ),
    ).toBe(true);
  });
});
