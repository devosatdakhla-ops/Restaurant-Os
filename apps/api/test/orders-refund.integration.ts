import type { INestApplication } from '@nestjs/common';
import {
  auditLogs,
  branchSettings,
  categories,
  type Db,
  items,
  orderLines,
  payments,
  refunds,
  stations,
  taxRates,
  tenderTypes,
} from '@ros/db';
import { asc, eq } from 'drizzle-orm';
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
 * The refunds of M2-6: whole, by lines, or by amount — each with a reason and
 * an approval, each writing its audit line, the ledger moving through the
 * domain of M2-1 so a refund never passes what was paid. The payments side of
 * the task (several tenders on one sale, cash tendered and change and the
 * drawer flag) is realized by `place` and `pay` and covered there; this file
 * owns the money coming back.
 */
describe('the refunds API: whole, by lines, by amount', () => {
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

  /** يوقف سلة مؤجلة ويدفعها عبر المسارات الحقيقية ويعيد الطلب وأسطره. */
  async function paidOrder(
    lines: Array<{ itemId: string; quantity: number }>,
    payments: Array<{
      tenderTypeId: string;
      amountMinor: number;
      tenderedMinor?: number;
      reference?: string;
    }>,
  ): Promise<{ id: string; lineIds: Record<string, string> }> {
    const parked = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({ mode: 'park', cart: { lines, orderType: 'takeaway' } })
      .expect(201);
    await api(app)
      .post(`${ORDERS_URL}/${parked.body.id}/pay`)
      .set('Cookie', cashierCookie)
      .send({ payments })
      .expect(200);
    const rows = await db
      .select({ id: orderLines.id, itemId: orderLines.itemId })
      .from(orderLines)
      .where(eq(orderLines.orderId, parked.body.id))
      .orderBy(asc(orderLines.lineNo));
    const lineIds: Record<string, string> = {};
    for (const row of rows) {
      if (row.itemId !== null) {
        lineIds[row.itemId] = row.id;
      }
    }
    return { id: parked.body.id, lineIds };
  }

  it('refunds the whole remainder, records the refund and writes the audit line', async () => {
    const order = await paidOrder(
      [{ itemId: sandwich.id, quantity: 1 }],
      [{ tenderTypeId: cash.id, amountMinor: 4500, tenderedMinor: 5000 }],
    );

    const response = await api(app)
      .post(`${ORDERS_URL}/${order.id}/refund`)
      .set('Cookie', managerCookie)
      .send({
        mode: 'full',
        reason: 'العميل تراجع عن الطلب',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(200);

    expect(response.body).toMatchObject({
      status: 'pending',
      paymentStatus: 'refunded',
      paidMinor: 4500,
      refundedMinor: 4500,
    });

    const refundRows = await db
      .select()
      .from(refunds)
      .where(eq(refunds.orderId, order.id));
    expect(refundRows).toHaveLength(1);
    expect(refundRows[0]).toMatchObject({
      amountMinor: 4500,
      reason: 'العميل تراجع عن الطلب',
      approverId: fixtures.userIds.branch_manager,
      lines: null,
    });
    // طلبُ الدفعةِ الواحدة يسميها: المالُ عاد على دفعته فطابعت الاسترجاع
    // نوعها (M3-2) — وهو ما يقرأه تقريرُ Z حين يحسب النقد.
    const paymentRow = await db
      .select({ id: payments.id, shiftId: payments.shiftId })
      .from(payments)
      .where(eq(payments.orderId, order.id));
    expect(refundRows[0]).toMatchObject({
      paymentId: paymentRow[0]?.id,
      kind: 'cash',
      shiftId: paymentRow[0]?.shiftId,
    });

    const auditRows = await db
      .select({
        action: auditLogs.action,
        reason: auditLogs.reason,
        approver: auditLogs.approverUserId,
        actor: auditLogs.actorUserId,
      })
      .from(auditLogs)
      .where(eq(auditLogs.entityId, order.id));
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({
      action: 'orders.refunded',
      reason: 'العميل تراجع عن الطلب',
      approver: fixtures.userIds.branch_manager,
      actor: fixtures.userIds.branch_manager,
    });
  });

  it('moves the payment status correctly across partial refunds by amount', async () => {
    // دفعتان على طلب واحد: نقداً وبطاقة، ثم الاسترجاع على مرتين.
    const order = await paidOrder(
      [
        { itemId: sandwich.id, quantity: 1 },
        { itemId: fries.id, quantity: 1 },
      ],
      [
        { tenderTypeId: cash.id, amountMinor: 3000, tenderedMinor: 3500 },
        { tenderTypeId: card.id, amountMinor: 2700, reference: 'SLIP-9901' },
      ],
    );

    const first = await api(app)
      .post(`${ORDERS_URL}/${order.id}/refund`)
      .set('Cookie', ownerCookie)
      .send({
        mode: 'amount',
        amountMinor: 1200,
        reason: 'صنف ناقص',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(200);
    expect(first.body).toMatchObject({
      paymentStatus: 'partially_refunded',
      refundedMinor: 1200,
    });

    const second = await api(app)
      .post(`${ORDERS_URL}/${order.id}/refund`)
      .set('Cookie', ownerCookie)
      .send({
        mode: 'amount',
        amountMinor: 4500,
        reason: 'بقية الطلب',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(200);
    expect(second.body).toMatchObject({
      paymentStatus: 'refunded',
      refundedMinor: 5700,
    });

    const auditRows = await db
      .select({ reason: auditLogs.reason })
      .from(auditLogs)
      .where(eq(auditLogs.entityId, order.id))
      .orderBy(asc(auditLogs.createdAt));
    expect(auditRows.map((row) => row.reason)).toEqual([
      'صنف ناقص',
      'بقية الطلب',
    ]);
  });

  it('refunds by lines with each line keeping its share, and refuses a spent line', async () => {
    const order = await paidOrder(
      [
        { itemId: sandwich.id, quantity: 1 },
        { itemId: fries.id, quantity: 1 },
      ],
      [{ tenderTypeId: cash.id, amountMinor: 5700 }],
    );
    const sandwichLineId = order.lineIds[sandwich.id]!;
    const friesLineId = order.lineIds[fries.id]!;

    const first = await api(app)
      .post(`${ORDERS_URL}/${order.id}/refund`)
      .set('Cookie', managerCookie)
      .send({
        mode: 'lines',
        lineIds: [sandwichLineId],
        reason: 'السندويش أُرجع للمطبخ',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(200);
    // نصيب السطر ما دفعه الزبون له: الصافي زائد ضريبته.
    expect(first.body).toMatchObject({
      paymentStatus: 'partially_refunded',
      refundedMinor: 4500,
    });

    const refundRows = await db
      .select()
      .from(refunds)
      .where(eq(refunds.orderId, order.id));
    expect(refundRows[0]?.lines).toEqual([
      { orderLineId: sandwichLineId, amountMinor: 4500 },
    ]);

    const spent = await api(app)
      .post(`${ORDERS_URL}/${order.id}/refund`)
      .set('Cookie', managerCookie)
      .send({
        mode: 'lines',
        lineIds: [sandwichLineId],
        reason: 'ثانية',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(400);
    expect(spent.body.error.code).toBe('validation.failed');

    const second = await api(app)
      .post(`${ORDERS_URL}/${order.id}/refund`)
      .set('Cookie', managerCookie)
      .send({
        mode: 'lines',
        lineIds: [friesLineId],
        reason: 'البطاطس أُرجعت',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(200);
    expect(second.body).toMatchObject({
      paymentStatus: 'refunded',
      refundedMinor: 5700,
    });
  });

  it('refuses a refund that passes what was paid, and one on nothing paid', async () => {
    const order = await paidOrder(
      [{ itemId: sandwich.id, quantity: 1 }],
      [{ tenderTypeId: card.id, amountMinor: 4500 }],
    );

    const over = await api(app)
      .post(`${ORDERS_URL}/${order.id}/refund`)
      .set('Cookie', ownerCookie)
      .send({
        mode: 'amount',
        amountMinor: 5000,
        reason: 'أكثر من الدفع',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(409);
    expect(over.body.error.code).toBe('order.refund_exceeds_paid');

    const parked = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'park',
        cart: {
          lines: [{ itemId: fries.id, quantity: 1 }],
          orderType: 'takeaway',
        },
      })
      .expect(201);
    const unpaid = await api(app)
      .post(`${ORDERS_URL}/${parked.body.id}/refund`)
      .set('Cookie', ownerCookie)
      .send({
        mode: 'full',
        reason: 'بلا دفع',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(409);
    expect(unpaid.body.error.code).toBe('order.refund_without_payment');
  });

  it('refuses a refund on a voided order whose money already went back', async () => {
    const order = await paidOrder(
      [{ itemId: sandwich.id, quantity: 1 }],
      [{ tenderTypeId: cash.id, amountMinor: 4500 }],
    );
    await api(app)
      .post(`${ORDERS_URL}/${order.id}/void`)
      .set('Cookie', ownerCookie)
      .send({
        reason: 'إلغاء كامل',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(200);

    const again = await api(app)
      .post(`${ORDERS_URL}/${order.id}/refund`)
      .set('Cookie', ownerCookie)
      .send({
        mode: 'amount',
        amountMinor: 1,
        reason: 'ثانية',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(409);
    expect(again.body.error.code).toBe('order.refund_exceeds_paid');
  });

  it('refuses a foreign line, a repeated line, and a wrong approval', async () => {
    const order = await paidOrder(
      [{ itemId: sandwich.id, quantity: 1 }],
      [{ tenderTypeId: cash.id, amountMinor: 4500 }],
    );

    const foreign = await api(app)
      .post(`${ORDERS_URL}/${order.id}/refund`)
      .set('Cookie', ownerCookie)
      .send({
        mode: 'lines',
        lineIds: [uuidv7()],
        reason: 'سطر أجنبي',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(400);
    expect(foreign.body.error.code).toBe('validation.failed');

    const rows = await db
      .select({ id: orderLines.id })
      .from(orderLines)
      .where(eq(orderLines.orderId, order.id));
    const repeated = await api(app)
      .post(`${ORDERS_URL}/${order.id}/refund`)
      .set('Cookie', ownerCookie)
      .send({
        mode: 'lines',
        lineIds: [rows[0]!.id, rows[0]!.id],
        reason: 'مكرر',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(400);
    expect(repeated.body.error.code).toBe('validation.failed');

    const wrong = await api(app)
      .post(`${ORDERS_URL}/${order.id}/refund`)
      .set('Cookie', ownerCookie)
      .send({
        mode: 'amount',
        amountMinor: 1000,
        reason: 'رمز خاطئ',
        approval: { pin: '9999' },
      })
      .expect(403);
    expect(wrong.body.error.code).toBe('approval.denied');

    const refundRows = await db
      .select()
      .from(refunds)
      .where(eq(refunds.orderId, order.id));
    expect(refundRows).toHaveLength(0);
  });

  it('keeps the refund in the hands of those who hold orders.refund', async () => {
    const order = await paidOrder(
      [{ itemId: fries.id, quantity: 1 }],
      [{ tenderTypeId: cash.id, amountMinor: 1200 }],
    );

    // الكاشير والمطبخ لا يسترجعان: الحارس يرفض قبل الجسم.
    await api(app)
      .post(`${ORDERS_URL}/${order.id}/refund`)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'full',
        reason: 'من الكاشير',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(403);
    await api(app)
      .post(`${ORDERS_URL}/${order.id}/refund`)
      .set('Cookie', kitchenCookie)
      .send({
        mode: 'full',
        reason: 'من المطبخ',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(403);

    // المدير يسترجع، والسطر في الدفتر كما هو بعد رفض الحارس.
    const response = await api(app)
      .post(`${ORDERS_URL}/${order.id}/refund`)
      .set('Cookie', managerCookie)
      .send({
        mode: 'full',
        reason: 'من المدير',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(200);
    expect(response.body).toMatchObject({
      paymentStatus: 'refunded',
      refundedMinor: 1200,
    });
  });
});
