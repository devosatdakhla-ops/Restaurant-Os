import { type AddressInfo } from 'node:net';

import type { INestApplication } from '@nestjs/common';
import {
  branchSettings,
  categories,
  type Db,
  items,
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

const ORDERS_URL = '/api/v1/orders';
const KDS_URL = '/api/v1/kds/orders';
const BOARD_URL = '/api/v1/board';

/**
 * The realtime events of the order route (M2-7): an order sent to the kitchen
 * reaches the stations it touches and no other, the status changes reach the
 * rooms the route map names, and the fetch points — the kitchen queue and the
 * board — answer from the same state the events announce.
 */
describe('the order events and the fetch points of the kitchen', () => {
  let app: INestApplication | undefined;
  let db: Db;
  let fixtures: AuthFixtures;
  let url: string;
  let cashierCookie: string;
  let kitchenCookie: string;
  let managerCookie: string;

  let stationA: { id: string };
  let stationB: { id: string };
  let grill: { id: string };
  let drinks: { id: string };
  let cash: { id: string };

  /** الطلبان اللذان تُنشئهما الاختبارات الأولى، بترتيب الإنشاء. */
  let firstOrderId: string;
  let secondOrderId: string;

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DbContext, { strict: false }).db;
    fixtures = await seedAuthFixtures(db);
    cashierCookie = await signInByPin(ROLE_PINS.cashier);
    kitchenCookie = await signInByPin(ROLE_PINS.kitchen);
    managerCookie = await signInByPin(ROLE_PINS.branch_manager);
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
    await db.insert(items).values({
      id: grill.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      categoryId: category.id,
      name: { ar: 'سندويش مشوي' },
      price: 4500,
      taxRateId: vat20.id,
      stationId: stationA.id,
      prepSeconds: 480,
    });
    drinks = { id: uuidv7() };
    await db.insert(items).values({
      id: drinks.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      categoryId: category.id,
      name: { ar: 'عصير' },
      price: 1500,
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

  interface Client {
    socket: ClientSocket;
    heard: string[];
  }

  /** Opens an authenticated socket, naming its station when it has one. */
  function connect(cookie: string, stationId?: string): Promise<Client> {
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

  /** Resolves with the payload when the event arrives; fails after the wait. */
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

  /** Resolves after the wait — the proof that an event did NOT arrive. */
  function silence(ms = 600): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  it('sends order.created to the touched station alone, and to the POS and the all view', async () => {
    const grillClient = await connect(kitchenCookie, stationA.id);
    const drinksClient = await connect(kitchenCookie, stationB.id);
    const posClient = await connect(cashierCookie);
    const allViewClient = await connect(kitchenCookie);

    const grillCreated = event(grillClient, 'order.created');
    const posCreated = event(posClient, 'order.created');
    // الانتظار قبل الطلب: الحدثُ قد يسبق تسجيلَ المستمع إن سُجّل بعده.
    const allViewCreated = event(allViewClient, 'order.created');

    const response = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'place',
        cart: {
          lines: [{ itemId: grill.id, quantity: 1 }],
          orderType: 'takeaway',
        },
        payments: [{ tenderTypeId: cash.id, amountMinor: 4500 }],
      })
      .expect(201);
    firstOrderId = response.body.id as string;

    const payload = (await grillCreated) as {
      orderId: string;
      stations: string[];
      invoiceValue: number;
    };
    await posCreated;
    expect(payload.orderId).toBe(firstOrderId);
    expect(payload.stations).toEqual([stationA.id]);
    expect(payload.invoiceValue).toBe(1);

    // عرض «كل المحطات» يسمع كل شيء بغرفة kds:all، فليس اختبارُ صمتٍ هنا.
    await allViewCreated;

    // محطة المشروبات وحدها لا تسمع شيئاً عن طلبٍ لا يلمسها.
    await silence();
    expect(drinksClient.heard).toEqual([]);

    for (const client of [
      grillClient,
      drinksClient,
      posClient,
      allViewClient,
    ]) {
      client.socket.close();
    }
  });

  it('reaches every station the order touches, its lines spread across counters', async () => {
    const grillClient = await connect(kitchenCookie, stationA.id);
    const drinksClient = await connect(kitchenCookie, stationB.id);

    const grillHeard = event(grillClient, 'order.created');
    const drinksHeard = event(drinksClient, 'order.created');

    const response = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'place',
        cart: {
          lines: [
            { itemId: grill.id, quantity: 1 },
            { itemId: drinks.id, quantity: 1 },
          ],
          orderType: 'takeaway',
        },
        payments: [{ tenderTypeId: cash.id, amountMinor: 6000 }],
      })
      .expect(201);
    secondOrderId = response.body.id as string;

    const grillPayload = (await grillHeard) as { stations: string[] };
    const drinksPayload = (await drinksHeard) as { stations: string[] };
    // الحمولة تحمل محطات الطلب كلها: أسطره على العدتين معاً.
    expect(grillPayload.stations).toEqual([stationA.id, stationB.id]);
    expect(drinksPayload.stations).toEqual([stationA.id, stationB.id]);

    grillClient.socket.close();
    drinksClient.socket.close();
  });

  it('answers the kitchen queue for the station that asks, and all for the one that names all', async () => {
    const forGrill = await api(app)
      .get(`${KDS_URL}?stationId=${stationA.id}`)
      .set('Cookie', kitchenCookie)
      .expect(200);
    // الطلبان كلاهما يلمس الشوّاية، فكلاهما في طابورها.
    expect(forGrill.body).toHaveLength(2);
    expect(
      (
        forGrill.body as Array<{ lines: Array<{ stationId: string | null }> }>
      ).every((order) =>
        order.lines.some((line) => line.stationId === stationA.id),
      ),
    ).toBe(true);

    // ومحطة المشروبات ترى طلبها وحده: لا يصل طلبٌ إلا إلى محطاته المعنية.
    const forDrinks = await api(app)
      .get(`${KDS_URL}?stationId=${stationB.id}`)
      .set('Cookie', kitchenCookie)
      .expect(200);
    expect(forDrinks.body).toHaveLength(1);
    expect(
      (forDrinks.body as Array<{ id: string }>).every(
        (order) => order.id === secondOrderId,
      ),
    ).toBe(true);

    // والعرض الكامل يجمعهما، الأقدم أولاً بأسبقية الوصول.
    const all = await api(app)
      .get(KDS_URL)
      .set('Cookie', kitchenCookie)
      .expect(200);
    expect(all.body).toHaveLength(2);
    const sentAt = (all.body as Array<{ sentAt: string }>).map(
      (order) => order.sentAt,
    );
    expect(sentAt[0]! <= sentAt[1]!).toBe(true);

    // والكاشير ليس له طابور مطبخ: kds.read ليست له.
    await api(app).get(KDS_URL).set('Cookie', cashierCookie).expect(403);
  });

  it('announces the void to the kitchen stations and the board and the POS', async () => {
    const grillClient = await connect(kitchenCookie, stationA.id);
    const drinksClient = await connect(kitchenCookie, stationB.id);
    const boardClient = await connect(kitchenCookie);
    const posClient = await connect(cashierCookie);

    const grillVoid = event(grillClient, 'order.voided');
    const boardVoid = event(boardClient, 'order.voided');
    const posVoid = event(posClient, 'order.voided');

    // الطلب الثاني يلمس المحطتين فكلاهما تسمع إلغاءه.
    await api(app)
      .post(`${ORDERS_URL}/${secondOrderId}/void`)
      .set('Cookie', managerCookie)
      .send({
        reason: 'منتهي المكونات',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(200);

    const payload = (await grillVoid) as { orderId: string; status: string };
    await boardVoid;
    await posVoid;
    expect(payload).toMatchObject({ orderId: secondOrderId, status: 'voided' });

    grillClient.socket.close();
    drinksClient.socket.close();
    boardClient.socket.close();
    posClient.socket.close();
  });

  it('shows the ready numbers on the board with the preparing count', async () => {
    // طلب الشوّاية يوجه إلى الجهوز من القاعدة مباشرة: طريقُ M2-8 لا هذه المهمة.
    await db
      .update(ordersTable)
      .set({ status: 'ready' })
      .where(eq(ordersTable.id, firstOrderId));
    await db
      .update(orderLines)
      .set({ lineStatus: 'ready' })
      .where(eq(orderLines.orderId, firstOrderId));

    const response = await api(app)
      .get(BOARD_URL)
      .set('Cookie', kitchenCookie)
      .expect(200);
    expect(response.body.ready).toHaveLength(1);
    expect(response.body.ready[0]).toMatchObject({ orderId: firstOrderId });
    // الباقي قيد التحضير: الطلب الثاني أُلغي، فلا شيء يُعدّ الآن.
    expect(response.body.preparingCount).toBe(0);
  });
});
