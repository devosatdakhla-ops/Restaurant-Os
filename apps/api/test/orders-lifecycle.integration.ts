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
  orderLines,
  orders as ordersTable,
  refunds,
  stations,
  taxRates,
  tenderTypes,
} from '@ros/db';
import { and, asc, eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DbContext } from '../src/db/db-context.js';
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

/**
 * The order lifecycle (M2-5): the parked cart paid and sent to the kitchen,
 * the void with its reason and its approval and its refund, the split that
 * loses nothing and duplicates nothing, and the completion from readiness.
 * The state machine of `@ros/shared` rules every transition, and a sent
 * order's lines are only ever touched by a void or a refund.
 */
describe('the order lifecycle: pay, void, split, complete', () => {
  let app: INestApplication | undefined;
  let db: Db;
  let fixtures: AuthFixtures;
  let ownerCookie: string;
  let cashierCookie: string;
  let kitchenCookie: string;
  let managerCookie: string;

  let sandwich: { id: string };
  let fries: { id: string };
  let cash: { id: string };
  let card: { id: string };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DbContext, { strict: false }).db;
    fixtures = await seedAuthFixtures(db);
    ownerCookie = await signInByPassword();
    cashierCookie = await signInByPin(ROLE_PINS.cashier);
    kitchenCookie = await signInByPin(ROLE_PINS.kitchen);
    managerCookie = await signInByPin(ROLE_PINS.branch_manager);
    await seedCatalog();
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  function cookieOf(response: { headers: Record<string, unknown> }): string {
    const raw = response.headers['set-cookie'];
    const first = Array.isArray(raw) ? raw[0] : raw;
    return String(first);
  }

  async function signInByPassword(): Promise<string> {
    const response = await api(app)
      .post('/api/v1/auth/password')
      .send({ email: OWNER_EMAIL, password: OWNER_PASSWORD })
      .expect(201);
    return cookieOf(response);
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
    sandwich = { id: uuidv7() };
    await db.insert(items).values({
      id: sandwich.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      categoryId: category.id,
      name: { ar: 'سندويش مشوي' },
      price: 4500,
      taxRateId: vat20.id,
      stationId: station.id,
      prepSeconds: 480,
    });
    fries = { id: uuidv7() };
    await db.insert(items).values({
      id: fries.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      categoryId: category.id,
      name: { ar: 'بطاطس' },
      price: 1200,
      taxRateId: vat20.id,
      stationId: station.id,
      prepSeconds: 240,
    });
    const toppings = { id: uuidv7() };
    await db.insert(modifierGroups).values({
      id: toppings.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      name: { ar: 'إضافات' },
      minSelections: 0,
    });
    await db.insert(modifierOptions).values({
      id: uuidv7(),
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      modifierGroupId: toppings.id,
      name: { ar: 'جبن' },
      priceDelta: 300,
    });
    await db.insert(itemModifierGroups).values({
      itemId: sandwich.id,
      modifierGroupId: toppings.id,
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
    card = { id: uuidv7() };
    await db.insert(tenderTypes).values({
      id: card.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      key: 'card',
      name: { ar: 'بطاقة' },
      kind: 'card',
    });
  }

  /** يوقف سلةً مؤجلة عبر المسار الحقيقي ويعيدها. */
  async function parkCart(
    lines: unknown[],
    overrides: Record<string, unknown> = {},
  ) {
    const response = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'park',
        cart: { lines, orderType: 'takeaway', ...overrides },
      })
      .expect(201);
    return response.body as {
      id: string;
      totalMinor: number;
      lines: Array<{ id: string }>;
    };
  }

  /** يوجه الطلب إلى الجهوز من القاعدة مباشرة: طريقُ M2-8 لا هذه المهمة. */
  async function forceReady(orderId: string): Promise<void> {
    await db
      .update(ordersTable)
      .set({ status: 'ready' })
      .where(eq(ordersTable.id, orderId));
    await db
      .update(orderLines)
      .set({ lineStatus: 'ready' })
      .where(eq(orderLines.orderId, orderId));
  }

  it('pays the parked cart, sends it to the kitchen and gives it its invoice number', async () => {
    const parked = await parkCart([{ itemId: sandwich.id, quantity: 1 }]);

    const response = await api(app)
      .post(`${ORDERS_URL}/${parked.id}/pay`)
      .set('Cookie', cashierCookie)
      .send({
        payments: [
          { tenderTypeId: cash.id, amountMinor: 4500, tenderedMinor: 5000 },
        ],
      })
      .expect(200);

    expect(response.body).toMatchObject({
      id: parked.id,
      status: 'pending',
      invoiceNumber: expect.stringMatching(/A1-\d{8}-00001$/),
      invoiceValue: 1,
      totalMinor: 4500,
      paidMinor: 4500,
      paymentStatus: 'paid',
    });
    expect(response.body.sentAt).toEqual(expect.any(String));
    expect(response.body.payments[0]).toMatchObject({
      kind: 'cash',
      amountMinor: 4500,
      tenderedMinor: 5000,
      changeMinor: 500,
      opensDrawer: true,
    });
    expect(response.body.lines[0]).toMatchObject({
      itemId: sandwich.id,
      lineNo: 1,
    });
  });

  it('re-prices the parked cart at pay time: a price change follows, and a sold-out item refuses', async () => {
    const parked = await parkCart([{ itemId: sandwich.id, quantity: 1 }]);

    await db
      .update(items)
      .set({ price: 5000 })
      .where(
        and(eq(items.id, sandwich.id), eq(items.tenantId, fixtures.tenantId)),
      );
    const repriced = await api(app)
      .post(`${ORDERS_URL}/${parked.id}/pay`)
      .set('Cookie', cashierCookie)
      .send({ payments: [{ tenderTypeId: cash.id, amountMinor: 5000 }] })
      .expect(200);
    // ما تغير في المنيو ليلةً يظهر عند الدفع: الخادم يسعّر لا يصدّق.
    expect(repriced.body).toMatchObject({ totalMinor: 5000, paidMinor: 5000 });
    expect(repriced.body.lines[0].unitPriceMinor).toBe(5000);
    await db
      .update(items)
      .set({ price: 4500 })
      .where(
        and(eq(items.id, sandwich.id), eq(items.tenantId, fixtures.tenantId)),
      );

    const parkedAgain = await parkCart([{ itemId: sandwich.id, quantity: 1 }]);
    await db
      .update(items)
      .set({ isAvailable: false })
      .where(
        and(eq(items.id, sandwich.id), eq(items.tenantId, fixtures.tenantId)),
      );
    const soldOut = await api(app)
      .post(`${ORDERS_URL}/${parkedAgain.id}/pay`)
      .set('Cookie', cashierCookie)
      .send({ payments: [{ tenderTypeId: cash.id, amountMinor: 4500 }] })
      .expect(409);
    expect(soldOut.body.error.code).toBe('order.item_unavailable');
    await db
      .update(items)
      .set({ isAvailable: true })
      .where(
        and(eq(items.id, sandwich.id), eq(items.tenantId, fixtures.tenantId)),
      );
  });

  it('refuses payments that do not cover the re-priced total, and a second pay', async () => {
    const parked = await parkCart([{ itemId: sandwich.id, quantity: 1 }]);

    const short = await api(app)
      .post(`${ORDERS_URL}/${parked.id}/pay`)
      .set('Cookie', cashierCookie)
      .send({ payments: [{ tenderTypeId: cash.id, amountMinor: 4000 }] })
      .expect(409);
    expect(short.body.error.code).toBe('order.payment_incomplete');

    await api(app)
      .post(`${ORDERS_URL}/${parked.id}/pay`)
      .set('Cookie', cashierCookie)
      .send({ payments: [{ tenderTypeId: card.id, amountMinor: 4500 }] })
      .expect(200);

    const again = await api(app)
      .post(`${ORDERS_URL}/${parked.id}/pay`)
      .set('Cookie', cashierCookie)
      .send({ payments: [{ tenderTypeId: cash.id, amountMinor: 4500 }] })
      .expect(409);
    expect(again.body.error.code).toBe('order.invalid_transition');
  });

  it('voids an unpaid parked cart with the reason, and writes the audit line', async () => {
    const parked = await parkCart([{ itemId: fries.id, quantity: 2 }]);

    const response = await api(app)
      .post(`${ORDERS_URL}/${parked.id}/void`)
      .set('Cookie', managerCookie)
      .send({
        reason: 'العميل غادر قبل الطلب',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(200);

    expect(response.body).toMatchObject({
      status: 'voided',
      paidMinor: 0,
      refundedMinor: 0,
      paymentStatus: 'unpaid',
    });

    const refundRows = await db
      .select()
      .from(refunds)
      .where(eq(refunds.orderId, parked.id));
    expect(refundRows).toHaveLength(0);

    const lines = await db
      .select({
        action: auditLogs.action,
        reason: auditLogs.reason,
        approver: auditLogs.approverUserId,
      })
      .from(auditLogs)
      .where(eq(auditLogs.entityId, parked.id));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      action: 'orders.voided',
      reason: 'العميل غادر قبل الطلب',
      approver: fixtures.userIds.branch_manager,
    });
  });

  it('voids a paid order, refunds what was paid, and names the approver', async () => {
    const parked = await parkCart([{ itemId: sandwich.id, quantity: 1 }]);
    await api(app)
      .post(`${ORDERS_URL}/${parked.id}/pay`)
      .set('Cookie', cashierCookie)
      .send({ payments: [{ tenderTypeId: cash.id, amountMinor: 4500 }] })
      .expect(200);

    const response = await api(app)
      .post(`${ORDERS_URL}/${parked.id}/void`)
      .set('Cookie', ownerCookie)
      .send({
        reason: 'خطأ في الطلب',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(200);

    // الموافق هو من وافق برمزه، والفاعل من نفذ الطلب — برهانان مستقلان.
    expect(response.body).toMatchObject({
      status: 'voided',
      paymentStatus: 'refunded',
      paidMinor: 4500,
      refundedMinor: 4500,
    });

    const refundRows = await db
      .select()
      .from(refunds)
      .where(eq(refunds.orderId, parked.id));
    expect(refundRows).toHaveLength(1);
    expect(refundRows[0]).toMatchObject({
      orderId: parked.id,
      amountMinor: 4500,
      reason: 'خطأ في الطلب',
      approverId: fixtures.userIds.branch_manager,
    });

    const auditRows = await db
      .select({
        action: auditLogs.action,
        actor: auditLogs.actorUserId,
        approver: auditLogs.approverUserId,
      })
      .from(auditLogs)
      .where(eq(auditLogs.entityId, parked.id))
      .orderBy(asc(auditLogs.createdAt));
    expect(auditRows[0]).toMatchObject({
      action: 'orders.voided',
      actor: fixtures.ownerId,
      approver: fixtures.userIds.branch_manager,
    });
  });

  it('refuses the void for a wrong PIN, a permissionless PIN, and a finished order', async () => {
    const parked = await parkCart([{ itemId: sandwich.id, quantity: 1 }]);
    await api(app)
      .post(`${ORDERS_URL}/${parked.id}/pay`)
      .set('Cookie', cashierCookie)
      .send({ payments: [{ tenderTypeId: cash.id, amountMinor: 4500 }] })
      .expect(200);

    // رمزٌ خاطئ: الرفض برمز واحد بلا تلميح، ولا شيء تغيّر. والفاعل هنا
    // المالك — الكاشير لا يبلغ الموافقة أصلاً: الحارس يرفضه قبل الجسم.
    const wrong = await api(app)
      .post(`${ORDERS_URL}/${parked.id}/void`)
      .set('Cookie', ownerCookie)
      .send({ reason: 'غير صحيح', approval: { pin: '9999' } })
      .expect(403);
    expect(wrong.body.error.code).toBe('approval.denied');

    // رمز الكاشير لا يوافق: لا يحمل orders.void، والرفض بالرمز نفسه.
    const cashierPin = await api(app)
      .post(`${ORDERS_URL}/${parked.id}/void`)
      .set('Cookie', ownerCookie)
      .send({ reason: 'غير صحيح', approval: { pin: ROLE_PINS.cashier } })
      .expect(403);
    expect(cashierPin.body.error.code).toBe('approval.denied');

    const still = await api(app)
      .get(`${ORDERS_URL}/${parked.id}`)
      .set('Cookie', cashierCookie)
      .expect(200);
    expect(still.body).toMatchObject({
      status: 'pending',
      paymentStatus: 'paid',
    });
    const auditRows = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(eq(auditLogs.entityId, parked.id));
    expect(auditRows).toHaveLength(0);

    // والطلب المكتمل لا يُلغى: دورته انتهت، والاسترجاع طريقُ دفعه.
    await forceReady(parked.id);
    await api(app)
      .post(`${ORDERS_URL}/${parked.id}/complete`)
      .set('Cookie', cashierCookie)
      .expect(200);
    const finished = await api(app)
      .post(`${ORDERS_URL}/${parked.id}/void`)
      .set('Cookie', ownerCookie)
      .send({ reason: 'متأخر', approval: { pin: ROLE_PINS.branch_manager } })
      .expect(409);
    expect(finished.body.error.code).toBe('order.invalid_transition');
  });

  it('splits a parked cart without loss or duplication, and carries a percent discount', async () => {
    // سلة بخطين وخصم 10%: 5700 − 570 = 5130، والأسطر تحمل نصيبها.
    const parked = await parkCart(
      [
        { itemId: sandwich.id, quantity: 1 },
        { itemId: fries.id, quantity: 1 },
      ],
      { discount: { kind: 'percent', percentBp: 1000 } },
    );
    expect(parked.totalMinor).toBe(5130);
    const lineRows = await db
      .select({ id: orderLines.id, itemId: orderLines.itemId })
      .from(orderLines)
      .where(eq(orderLines.orderId, parked.id))
      .orderBy(asc(orderLines.lineNo));
    const sandwichLineId = lineRows.find(
      (line) => line.itemId === sandwich.id,
    )!.id;

    const response = await api(app)
      .post(`${ORDERS_URL}/${parked.id}/split`)
      .set('Cookie', cashierCookie)
      .send({ lineIds: [sandwichLineId] })
      .expect(200);

    // الجديدة تحمل السندويش ونصيبه من الخصم والموافقة النسبة تسري عليها.
    expect(response.body.created).toMatchObject({
      status: 'parked',
      invoiceNumber: null,
      grossMinor: 4500,
      discountMinor: 450,
      totalMinor: 4050,
    });
    expect(response.body.created.lines).toHaveLength(1);
    expect(response.body.created.lines[0].lineNo).toBe(1);
    // والمصدر ما بقي له: البطاطس وحدها، والمجموعان يساويان الأصل حرفاً بحرف.
    expect(response.body.source).toMatchObject({
      id: parked.id,
      grossMinor: 1200,
      discountMinor: 120,
      totalMinor: 1080,
    });
    expect(response.body.source.lines).toHaveLength(1);

    const totalCheck =
      response.body.source.totalMinor + response.body.created.totalMinor;
    expect(totalCheck).toBe(parked.totalMinor);
  });

  it('refuses the split of a sent order, a foreign line, all the lines, or a repeated line', async () => {
    const sent = await parkCart([{ itemId: sandwich.id, quantity: 1 }]);
    await api(app)
      .post(`${ORDERS_URL}/${sent.id}/pay`)
      .set('Cookie', cashierCookie)
      .send({ payments: [{ tenderTypeId: cash.id, amountMinor: 4500 }] })
      .expect(200);
    const sentLines = await db
      .select({ id: orderLines.id })
      .from(orderLines)
      .where(eq(orderLines.orderId, sent.id));
    const sentSplit = await api(app)
      .post(`${ORDERS_URL}/${sent.id}/split`)
      .set('Cookie', cashierCookie)
      .send({ lineIds: [sentLines[0]!.id] })
      .expect(409);
    // ما أُرسل إلى المطبخ لا يُقسم: التعديل بعد الإرسال إلغاءٌ أو استرجاع.
    expect(sentSplit.body.error.code).toBe('order.invalid_transition');

    const parked = await parkCart([
      { itemId: sandwich.id, quantity: 1 },
      { itemId: fries.id, quantity: 1 },
    ]);
    const parkedLines = await db
      .select({ id: orderLines.id })
      .from(orderLines)
      .where(eq(orderLines.orderId, parked.id))
      .orderBy(asc(orderLines.lineNo));

    const foreign = await api(app)
      .post(`${ORDERS_URL}/${parked.id}/split`)
      .set('Cookie', cashierCookie)
      .send({ lineIds: [uuidv7()] })
      .expect(400);
    expect(foreign.body.error.code).toBe('validation.failed');

    const all = await api(app)
      .post(`${ORDERS_URL}/${parked.id}/split`)
      .set('Cookie', cashierCookie)
      .send({ lineIds: parkedLines.map((line) => line.id) })
      .expect(400);
    expect(all.body.error.code).toBe('validation.failed');

    const repeated = await api(app)
      .post(`${ORDERS_URL}/${parked.id}/split`)
      .set('Cookie', cashierCookie)
      .send({ lineIds: [parkedLines[0]!.id, parkedLines[0]!.id] })
      .expect(400);
    expect(repeated.body.error.code).toBe('validation.failed');
  });

  it('completes the order from readiness, and refuses it before', async () => {
    const parked = await parkCart([{ itemId: sandwich.id, quantity: 1 }]);
    await api(app)
      .post(`${ORDERS_URL}/${parked.id}/pay`)
      .set('Cookie', cashierCookie)
      .send({ payments: [{ tenderTypeId: card.id, amountMinor: 4500 }] })
      .expect(200);

    const early = await api(app)
      .post(`${ORDERS_URL}/${parked.id}/complete`)
      .set('Cookie', cashierCookie)
      .expect(409);
    expect(early.body.error.code).toBe('order.invalid_transition');

    await forceReady(parked.id);
    const response = await api(app)
      .post(`${ORDERS_URL}/${parked.id}/complete`)
      .set('Cookie', cashierCookie)
      .expect(200);
    expect(response.body).toMatchObject({ status: 'completed' });
    const [row] = await db
      .select({ completedAt: ordersTable.completedAt })
      .from(ordersTable)
      .where(eq(ordersTable.id, parked.id));
    expect(row?.completedAt).not.toBeNull();
  });

  it('keeps the kitchen and the cashier in their lanes', async () => {
    const parked = await parkCart([{ itemId: fries.id, quantity: 1 }]);

    // المطبخ لا يدفع ولا يسلم: لا يحمل orders.create.
    await api(app)
      .post(`${ORDERS_URL}/${parked.id}/pay`)
      .set('Cookie', kitchenCookie)
      .send({ payments: [{ tenderTypeId: cash.id, amountMinor: 1200 }] })
      .expect(403);
    await api(app)
      .post(`${ORDERS_URL}/${parked.id}/complete`)
      .set('Cookie', kitchenCookie)
      .expect(403);

    // والكاشير لا يلغي: orders.void ليست له، والحارس يرفض قبل الجسم.
    await api(app)
      .post(`${ORDERS_URL}/${parked.id}/void`)
      .set('Cookie', cashierCookie)
      .send({ reason: 'انصراف', approval: { pin: ROLE_PINS.branch_manager } })
      .expect(403);
  });
});
