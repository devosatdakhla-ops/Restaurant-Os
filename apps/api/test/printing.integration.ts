import { type AddressInfo, createServer, type Server } from 'node:net';

import type { INestApplication } from '@nestjs/common';
import {
  auditLogs,
  branchSettings,
  categories,
  type Db,
  items,
  printers,
  printJobs,
  taxRates,
  tenderTypes,
} from '@ros/db';
import { and, eq } from 'drizzle-orm';
import { io, type Socket as ClientSocket } from 'socket.io-client';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DbContext } from '../src/db/db-context.js';
import { PrintingService } from '../src/modules/printing/printing.service.js';
import { api } from './helpers/api.js';
import {
  type AuthFixtures,
  OWNER_EMAIL,
  OWNER_PASSWORD,
  ROLE_PINS,
  seedAuthFixtures,
} from './helpers/auth-fixtures.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';

const ORDERS_URL = '/api/v1/orders';
const PRINT_JOBS_URL = '/api/v1/print-jobs';

/**
 * The printing of M2-12: every sale leaves a permanent invoice job, the one
 * worker prints in order through a real TCP printer (the test's own server
 * collects the bytes), the cash sale kicks the drawer after its receipt, a
 * dead printer is retried with an exponential backoff until it fails loudly,
 * and the reprint carries its approval and its audit line.
 */
describe('the printing module: the queue and the worker', () => {
  let app: INestApplication | undefined;
  let db: Db;
  let fixtures: AuthFixtures;
  let url: string;
  let ownerCookie: string;
  let cashierCookie: string;
  let kitchenCookie: string;
  let managerCookie: string;

  let grill: { id: string };
  let cash: { id: string };
  let printerServer: Server;

  beforeAll(async () => {
    // العامل بلا حلقةٍ في هذه الملف: الاختبارات تدفع runOnce بيدها.
    process.env.PRINTING_POLL_MS = '0';
    app = await createTestApp();
    db = app.get(DbContext, { strict: false }).db;
    fixtures = await seedAuthFixtures(db);
    ownerCookie = await signInByPassword();
    cashierCookie = await signInByPin(ROLE_PINS.cashier);
    kitchenCookie = await signInByPin(ROLE_PINS.kitchen);
    managerCookie = await signInByPin(ROLE_PINS.branch_manager);
    printerServer = await collectingServer();
    await seedCatalog(printerPort());
    await app.listen(0);
    const address = app.getHttpServer().address() as AddressInfo;
    url = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    delete process.env.PRINTING_POLL_MS;
    await closeTestApp(app);
    await new Promise<void>((resolve) => printerServer.close(() => resolve()));
  });

  function printerPort(): number {
    return (printerServer.address() as AddressInfo).port;
  }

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
      .send({ email: OWNER_EMAIL, password: OWNER_PASSWORD })
      .expect(201);
    return cookieOf(response);
  }

  async function seedCatalog(printerPortValue: number): Promise<void> {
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
    // طابعةُ الفواتير الافتراضية: TCP إلى مخدم الاختبار، فالبايتات تُلتقط.
    await db.insert(printers).values({
      id: uuidv7(),
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      name: 'طابعة الكاشير',
      channel: 'tcp',
      address: `127.0.0.1:${printerPortValue}`,
      purpose: 'receipt',
      isDefault: true,
    });
  }

  /** يرسل طلباً نقدياً مدفوعاً عبر المسارات الحقيقية ويعيد معرفه. */
  async function payOrder(): Promise<string> {
    const placed = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'place',
        cart: {
          lines: [{ itemId: grill.id, quantity: 1 }],
          orderType: 'takeaway',
        },
        payments: [
          { tenderTypeId: cash.id, amountMinor: 4500, tenderedMinor: 5000 },
        ],
        idempotencyKey: `print-${uuidv7()}`,
      })
      .expect(201);
    return placed.body.id as string;
  }

  function connect(
    cookie: string,
  ): Promise<{ socket: ClientSocket; heard: string[] }> {
    return new Promise((resolve, reject) => {
      const client = io(url, {
        transports: ['websocket'],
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

  /**
   * يعالج المهام المستحقة كلها، ويقف عند أول تراجعٍ مُجدول: رسمُ الفاتورة
   * بـcanvas أبطأ من أقصر تراجع، فالدوران عليه يعيد معالجة ما عُالج.
   */
  async function drainQueue(): Promise<void> {
    const printing = app!.get(PrintingService, { strict: false });
    for (let round = 0; round < 10; round += 1) {
      const processed = await printing.runOnce();
      if (processed === undefined) {
        return;
      }
      if (processed.status === 'queued' && processed.attempts > 0) {
        return;
      }
    }
  }

  it('queues the receipt and the drawer kick for a cash sale, and prints both in order', async () => {
    const posClient = await connect(cashierCookie);
    const statusHeard = event(posClient, 'print.status');

    const orderId = await payOrder();

    const queuedPayload = (await statusHeard) as {
      kind: string;
      status: string;
      orderId: string;
    };
    expect(queuedPayload).toMatchObject({
      kind: 'receipt',
      status: 'queued',
      orderId,
    });
    posClient.socket.close();

    const jobs = await db
      .select()
      .from(printJobs)
      .where(eq(printJobs.orderId, orderId))
      .orderBy(printJobs.createdAt);
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({
      kind: 'receipt',
      status: 'queued',
      printerId: null,
    });
    expect(jobs[1]).toMatchObject({ kind: 'drawer', status: 'queued' });

    // العامل يطبع الفاتورة ثم يفتح الدرج: المهلتان تُنجزان بالترتيب.
    await drainQueue();
    await drainQueue();
    const [afterReceipt, afterDrawer] = jobs;
    const [receiptRow] = await db
      .select()
      .from(printJobs)
      .where(eq(printJobs.id, afterReceipt!.id));
    expect(receiptRow).toMatchObject({ status: 'done', attempts: 0 });
    expect(receiptRow?.printedAt).not.toBeNull();
    const [drawerRow] = await db
      .select()
      .from(printJobs)
      .where(eq(printJobs.id, afterDrawer!.id));
    expect(drawerRow).toMatchObject({ status: 'done' });
  });

  it('answers the queue read latest first, and hides it from the kitchen', async () => {
    const listed = await api(app)
      .get(PRINT_JOBS_URL)
      .set('Cookie', cashierCookie)
      .expect(200);
    expect(listed.body.length).toBeGreaterThanOrEqual(2);
    const created = (listed.body as Array<{ createdAt: string }>).map(
      (job) => job.createdAt,
    );
    expect(created[0]! >= created[created.length - 1]!).toBe(true);

    // المطبخ ليس له طابور كاشير: orders.read ليست له.
    await api(app).get(PRINT_JOBS_URL).set('Cookie', kitchenCookie).expect(403);
  });

  it('prints a test page on the printer the route names', async () => {
    const [printer] = await db
      .select()
      .from(printers)
      .where(
        and(
          eq(printers.tenantId, fixtures.tenantId),
          eq(printers.isDefault, true),
        ),
      );

    const response = await api(app)
      .post(`/api/v1/printers/${printer!.id}/test`)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(response.body).toMatchObject({ kind: 'test', status: 'queued' });

    await drainQueue();
    const [after] = await db
      .select()
      .from(printJobs)
      .where(eq(printJobs.id, response.body.id));
    expect(after).toMatchObject({ status: 'done' });
  });

  it('reprints an invoice with its approval and its audit line', async () => {
    const orderId = await payOrder();

    // رمزٌ خاطئ: لا مهمةً ولا سطراً.
    const wrong = await api(app)
      .post(`${ORDERS_URL}/${orderId}/reprint`)
      .set('Cookie', ownerCookie)
      .send({ approval: { pin: '9999' } })
      .expect(403);
    expect(wrong.body.error.code).toBe('approval.denied');

    const response = await api(app)
      .post(`${ORDERS_URL}/${orderId}/reprint`)
      .set('Cookie', ownerCookie)
      .send({ approval: { pin: ROLE_PINS.branch_manager } })
      .expect(200);
    expect(response.body).toMatchObject({
      kind: 'receipt',
      status: 'queued',
      orderId,
    });

    const auditRows = await db
      .select({ action: auditLogs.action, approver: auditLogs.approverUserId })
      .from(auditLogs)
      .where(eq(auditLogs.entityId, orderId));
    expect(
      auditRows.some(
        (row) =>
          row.action === 'orders.reprinted' &&
          row.approver === fixtures.userIds.branch_manager,
      ),
    ).toBe(true);

    // والكاشير لا يعيد الطباعة: orders.reprint ليست له.
    await api(app)
      .post(`${ORDERS_URL}/${orderId}/reprint`)
      .set('Cookie', cashierCookie)
      .send({ approval: { pin: ROLE_PINS.branch_manager } })
      .expect(403);
  });

  it('retries a dead printer with backoff, then fails it loudly', async () => {
    // الطابعة الافتراضية تموت: منفذٌ محلي لا أحد يصغي عليه.
    await db
      .update(printers)
      .set({ isDefault: false })
      .where(
        and(
          eq(printers.tenantId, fixtures.tenantId),
          eq(printers.isDefault, true),
        ),
      );
    await db.insert(printers).values({
      id: uuidv7(),
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      name: 'الطابعة الميتة',
      channel: 'tcp',
      address: '127.0.0.1:1',
      purpose: 'receipt',
      isDefault: true,
    });

    const orderId = await payOrder();
    const posClient = await connect(cashierCookie);

    const printing = app!.get(PrintingService, { strict: false });
    /** يدفع العامل حتى تُعالج مهمةُ هذا الطلب تحديدًا، ويعيد محاولاتها. */
    const runUntilOrderProcessed = async (): Promise<number> => {
      for (let round = 0; round < 15; round += 1) {
        const processed = await printing.runOnce();
        if (processed?.orderId === orderId) {
          return processed.attempts;
        }
      }
      throw new Error('The order receipt job was never reached');
    };

    // المحاولة الأولى: الرفض يعيد المهمة للطابور بمحاولةٍ واستحقاقٍ لاحق.
    expect(await runUntilOrderProcessed()).toBe(1);
    const rows = await db
      .select()
      .from(printJobs)
      .where(eq(printJobs.orderId, orderId));
    const receiptJob = rows.find((job) => job.kind === 'receipt')!;
    expect(receiptJob.status).toBe('queued');
    expect(receiptJob.nextAttemptAt).not.toBeNull();
    expect(receiptJob.lastError).not.toBeNull();

    // انتظارُ حدث الفشل لهذه المهمة تحديدًا: بقيةُ الطابور تُساق معها.
    const failedHeard = (async () => {
      for (;;) {
        const payload = (await event(posClient, 'print.status')) as {
          jobId: string;
          status: string;
          attempts: number;
        };
        if (payload.jobId === receiptJob.id && payload.status === 'failed') {
          return payload;
        }
      }
    })();

    // الاستحقاق يُقدَّم بالقوة، والمحاولات تُستهلك واحداً تلو الآخر.
    for (let attempt = 2; attempt <= 5; attempt += 1) {
      await db
        .update(printJobs)
        .set({ nextAttemptAt: new Date(Date.now() - 1_000) })
        .where(eq(printJobs.id, receiptJob.id));
      expect(await runUntilOrderProcessed()).toBe(attempt);
    }

    const [failed] = await db
      .select()
      .from(printJobs)
      .where(eq(printJobs.id, receiptJob.id));
    expect(failed).toMatchObject({ status: 'failed', attempts: 5 });
    const failedPayload = await failedHeard;
    expect(failedPayload).toMatchObject({
      jobId: receiptJob.id,
      status: 'failed',
      attempts: 5,
    });
    posClient.socket.close();
  });
});

/** مخدمٌ يصغي على منفذٍ عابر؛ الطابعة تقرأ ما يُكتب إليها. */
async function collectingServer(): Promise<Server> {
  const server = createServer((socket) => {
    socket.on('error', () => {});
    socket.resume();
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  return server;
}
