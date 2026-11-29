import type { INestApplication } from '@nestjs/common';
import {
  branchSettings,
  categories,
  type Db,
  items,
  taxRates,
  tenderTypes,
} from '@ros/db';
import { eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DbContext } from '../src/db/db-context.js';
import { branchDay } from '../src/modules/reports/reports.service.js';
import { api } from './helpers/api.js';
import {
  type AuthFixtures,
  ROLE_PINS,
  seedAuthFixtures,
} from './helpers/auth-fixtures.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';

const REPORTS = '/api/v1/reports';
const SHIFTS = '/api/v1/shifts';
const ORDERS = '/api/v1/orders';

/**
 * تقاريرُ المكتب (M3-4) بأرقامٍ محسوبة يدوياً، ومطابقةُ تقريرِ Z: ثلاثةُ
 * سندويشات (4500) وبطاطس (1200) وخصمٌ 10% على الثالث واسترجاعٌ نقديّ
 * 1500 — فالمبيعات 14250 وصافيها 11875 وضريبتها 2375، والنقدُ المأخوذ
 * 11550 والمتوقع 31550، وكلُّ تقريرٍ يجيب بالرقمِ الذي خزّنه تقريرُ Z.
 */
describe('the office reports and their parity with the stored Z', () => {
  let app: INestApplication | undefined;
  let db: Db;
  let fixtures: AuthFixtures;
  let managerCookie: string;
  let cashierCookie: string;
  let today: string;

  let sandwich: { id: string };
  let fries: { id: string };
  let cash: { id: string };
  let card: { id: string };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DbContext, { strict: false }).db;
    fixtures = await seedAuthFixtures(db);
    await seedCatalog();
    managerCookie = await signInByPin(ROLE_PINS.branch_manager, uuidv7());
    cashierCookie = await signInByPin(ROLE_PINS.cashier);
    today = branchDay(new Date());
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  function cookieOf(response: { headers: Record<string, unknown> }): string {
    const raw = response.headers['set-cookie'];
    const first = Array.isArray(raw) ? raw[0] : raw;
    return String(first);
  }

  async function signInByPin(pin: string, deviceId?: string): Promise<string> {
    const response = await api(app)
      .post('/api/v1/auth/pin')
      .send(deviceId === undefined ? { pin } : { pin, deviceId })
      .expect(201);
    return cookieOf(response);
  }

  async function seedCatalog(): Promise<void> {
    await db.insert(branchSettings).values({
      id: uuidv7(),
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
    });
    await db.insert(taxRates).values({
      id: uuidv7(),
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      name: { ar: 'الضريبة العامة', fr: 'TVA 20%' },
      rateBp: 2000,
      isDefault: true,
    });
    const rateId = (
      await db
        .select({ id: taxRates.id })
        .from(taxRates)
        .where(eq(taxRates.tenantId, fixtures.tenantId))
    )[0]!.id;
    const category = {
      id: uuidv7(),
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      name: { ar: 'الأساسية', fr: 'Principale' },
    };
    await db.insert(categories).values(category);
    sandwich = { id: uuidv7() };
    await db.insert(items).values({
      id: sandwich.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      categoryId: category.id,
      name: { ar: 'سندويش مشوي', fr: 'Sandwich grillé' },
      type: 'simple',
      price: 4500,
      taxRateId: rateId,
      prepSeconds: 480,
    });
    fries = { id: uuidv7() };
    await db.insert(items).values({
      id: fries.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      categoryId: category.id,
      name: { ar: 'بطاطس', fr: 'Frites' },
      type: 'simple',
      price: 1200,
      taxRateId: rateId,
      prepSeconds: 300,
    });
    cash = { id: uuidv7() };
    await db.insert(tenderTypes).values({
      id: cash.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      key: 'cash',
      name: { ar: 'نقداً', fr: 'Espèces' },
      kind: 'cash',
      opensDrawer: true,
    });
    card = { id: uuidv7() };
    await db.insert(tenderTypes).values({
      id: card.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      key: 'card',
      name: { ar: 'بطاقة', fr: 'Carte' },
      kind: 'card',
      requiresReference: true,
    });
  }

  async function sell(
    cookie: string,
    body: Record<string, unknown>,
  ): Promise<{ id: string }> {
    const response = await api(app)
      .post(ORDERS)
      .set('Cookie', cookie)
      .send(body)
      .expect(201);
    return { id: response.body.id };
  }

  it('sells the day, closes its shift with the counted drawer, and stores the Z', async () => {
    const shiftId = (await (
      await api(app)
        .post(SHIFTS)
        .set('Cookie', managerCookie)
        .send({ openingFloatMinor: 20000 })
        .expect(201)
    ).body.id) as string;

    // سندويشان نقداً، وبطاطس بالبطاقة، وثالثٌ بخصم 10% نقداً بموافقته.
    const first = await sell(managerCookie, {
      mode: 'place',
      cart: {
        lines: [{ itemId: sandwich.id, quantity: 2 }],
        orderType: 'takeaway',
      },
      payments: [{ tenderTypeId: cash.id, amountMinor: 9000 }],
    });
    await sell(managerCookie, {
      mode: 'place',
      cart: {
        lines: [{ itemId: fries.id, quantity: 1 }],
        orderType: 'takeaway',
      },
      payments: [
        { tenderTypeId: card.id, amountMinor: 1200, reference: 'SLIP-7' },
      ],
    });
    await sell(managerCookie, {
      mode: 'place',
      cart: {
        lines: [{ itemId: sandwich.id, quantity: 1 }],
        orderType: 'takeaway',
        discount: { kind: 'percent', percentBp: 1000 },
      },
      payments: [{ tenderTypeId: cash.id, amountMinor: 4050 }],
      approval: { pin: ROLE_PINS.branch_manager },
    });

    // الاسترجاعُ النقديّ على الطلب الأول: الدفعةُ واحدةٌ فطابعت نوعها.
    await api(app)
      .post(`${ORDERS}/${first.id}/refund`)
      .set('Cookie', managerCookie)
      .send({
        mode: 'amount',
        amountMinor: 1500,
        reason: 'سخطة الزبون',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(200);

    // الجرد: النقد 20000 + 9000 + 4050 − 1500 = 31550، والبطاقة 1200.
    const closed = await api(app)
      .post(`${SHIFTS}/${shiftId}/close`)
      .set('Cookie', managerCookie)
      .send({ countedByKind: { cash: 31550, card: 1200 } })
      .expect(201);
    expect(closed.body.report).toMatchObject({
      kind: 'z',
      grossMinor: 14700,
      discountMinor: 450,
      netMinor: 11875,
      taxMinor: 2375,
      totalMinor: 14250,
      refundedMinor: 1500,
      collectedByKind: { cash: 11550, card: 1200 },
      expectedCashMinor: 31550,
      varianceMinor: 0,
      orderCount: 3,
    });
  });

  it('answers the sales report with the same numbers the Z stored', async () => {
    const response = await api(app)
      .get(`${REPORTS}/sales`)
      .query({ from: today, to: today })
      .set('Cookie', managerCookie)
      .expect(200);

    expect(response.body.totals).toEqual({
      grossMinor: 14700,
      discountMinor: 450,
      netMinor: 11875,
      taxMinor: 2375,
      totalMinor: 14250,
      orderCount: 3,
      quantityTotal: 4,
    });
    expect(response.body.taxByRate).toEqual([
      {
        taxRateId: expect.any(String),
        taxRateBp: 2000,
        netMinor: 11875,
        taxMinor: 2375,
      },
    ]);

    // بالصنف: السندويشُ ثلاثٌ بطابعه، والخصمُ على سطره لا على المجموع.
    const sandwichRow = response.body.byItem.find(
      (row: { itemId: string | null }) => row.itemId === sandwich.id,
    );
    expect(sandwichRow).toEqual({
      itemId: sandwich.id,
      name: 'سندويش مشوي',
      quantity: 3,
      grossMinor: 13500,
      discountMinor: 450,
      // نصيب السطر من الخصم يقسمه المحرك بين الصافي والضريبة، فمجموعُ
      // سطرِه (الصافي زائد الضريبة) هو الإجمالي بعد الخصم: 13500 − 450.
      totalMinor: 13050,
    });
    const friesRow = response.body.byItem.find(
      (row: { itemId: string | null }) => row.itemId === fries.id,
    );
    expect(friesRow).toEqual({
      itemId: fries.id,
      name: 'بطاطس',
      quantity: 1,
      grossMinor: 1200,
      discountMinor: 0,
      totalMinor: 1200,
    });

    // بالموظف: بيعُ اليوم كلُّه بيد المدير الذي أجرى السيناريو.
    expect(response.body.byUser).toHaveLength(1);
    expect(response.body.byUser[0]).toMatchObject({
      name: 'رشيد مدير الفرع',
      orderCount: 3,
      totalMinor: 14250,
    });

    // وباليوم: يومُ الفرعِ واحدٌ يحمل المجموعَ كاملاً.
    expect(response.body.byDay).toEqual([
      { day: today, orderCount: 3, totalMinor: 14250 },
    ]);
    // وبالساعة: ساعةٌ واحدةٌ على الأقل تحمل الطلبات الثلاثة كلها.
    expect(
      response.body.byHour.reduce(
        (sum: number, row: { orderCount: number }) => sum + row.orderCount,
        0,
      ),
    ).toBe(3);
  });

  it('answers the vat, tenders and adjustments with the same numbers the Z stored', async () => {
    const vat = await api(app)
      .get(`${REPORTS}/vat`)
      .query({ from: today, to: today })
      .set('Cookie', managerCookie)
      .expect(200);
    expect(vat.body).toEqual({
      from: today,
      to: today,
      taxByRate: [
        {
          taxRateId: expect.any(String),
          taxRateBp: 2000,
          netMinor: 11875,
          taxMinor: 2375,
        },
      ],
      totals: { netMinor: 11875, taxMinor: 2375 },
    });

    const tenders = await api(app)
      .get(`${REPORTS}/tenders`)
      .query({ from: today, to: today })
      .set('Cookie', managerCookie)
      .expect(200);
    expect(tenders.body.byKind).toEqual([
      {
        kind: 'cash',
        paidMinor: 13050,
        refundedMinor: 1500,
        collectedMinor: 11550,
        paymentCount: 2,
      },
      {
        kind: 'card',
        paidMinor: 1200,
        refundedMinor: 0,
        collectedMinor: 1200,
        paymentCount: 1,
      },
      {
        kind: 'other',
        paidMinor: 0,
        refundedMinor: 0,
        collectedMinor: 0,
        paymentCount: 0,
      },
    ]);
    expect(tenders.body.totals).toEqual({
      paidMinor: 14250,
      refundedMinor: 1500,
      collectedMinor: 12750,
    });

    const adjustments = await api(app)
      .get(`${REPORTS}/adjustments`)
      .query({ from: today, to: today })
      .set('Cookie', managerCookie)
      .expect(200);
    expect(adjustments.body.discounts.totalMinor).toBe(450);
    expect(adjustments.body.discounts.rows).toHaveLength(1);
    expect(adjustments.body.discounts.rows[0]).toMatchObject({
      discount: { kind: 'percent', percentBp: 1000 },
      discountMinor: 450,
      createdByName: 'رشيد مدير الفرع',
    });
    expect(adjustments.body.refunds.rows).toHaveLength(1);
    expect(adjustments.body.refunds.rows[0]).toMatchObject({
      amountMinor: 1500,
      kind: 'cash',
      reason: 'سخطة الزبون',
      approverName: 'رشيد مدير الفرع',
    });
    expect(adjustments.body.refunds.totalMinor).toBe(1500);
    expect(adjustments.body.voids.rows).toHaveLength(0);
  });

  it('exports the sales as CSV with Arabic headers, and keeps the reports from the till', async () => {
    const csv = await api(app)
      .get(`${REPORTS}/sales`)
      .query({ from: today, to: today, format: 'csv' })
      .set('Cookie', managerCookie)
      .expect(200)
      .then((response) => response.text);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('الاسم');
    expect(csv).toContain('سندويش مشوي');
    expect(csv).toContain('130.5');

    // والكاشيرُ لا يقرأ تقاريرَ المكتب: خلف `reports.read` وحده.
    const denied = await api(app)
      .get(`${REPORTS}/sales`)
      .query({ from: today, to: today })
      .set('Cookie', cashierCookie)
      .expect(403);
    expect(denied.body.error.code).toBe('http.forbidden');
  });

  it('exports sales as Excel and PDF downloads', async () => {
    const xlsx = await api(app)
      .get(`${REPORTS}/sales`)
      .query({ from: today, to: today, format: 'xlsx' })
      .set('Cookie', managerCookie)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(
        'Content-Type',
        /openxmlformats-officedocument\.spreadsheetml\.sheet/,
      )
      .expect('Content-Disposition', /filename="sales-/)
      .expect(200);
    expect(xlsx.body).toBeInstanceOf(Buffer);
    expect(xlsx.body.length).toBeGreaterThan(100);

    const pdf = await api(app)
      .get(`${REPORTS}/sales`)
      .query({ from: today, to: today, format: 'pdf' })
      .set('Cookie', managerCookie)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect('Content-Type', /application\/pdf/)
      .expect('Content-Disposition', /filename="sales-/)
      .expect(200);
    expect(pdf.body).toBeInstanceOf(Buffer);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('reads the audit trail filtered, and writes nothing to it', async () => {
    const all = await api(app)
      .get('/api/v1/audit-logs')
      .query({ limit: '200' })
      .set('Cookie', managerCookie)
      .expect(200);
    const actions = all.body.map((row: { action: string }) => row.action);
    expect(actions).toContain('shifts.opened');
    expect(actions).toContain('shifts.closed');
    expect(actions).toContain('orders.discounted');
    expect(actions).toContain('orders.refunded');

    // التصفيةُ بالإجراء: الاسترجاعُ وحده سطرُه.
    const refundsOnly = await api(app)
      .get('/api/v1/audit-logs')
      .query({ action: 'orders.refunded' })
      .set('Cookie', managerCookie)
      .expect(200);
    expect(refundsOnly.body).toHaveLength(1);
    expect(refundsOnly.body[0]).toMatchObject({
      action: 'orders.refunded',
      approverName: 'رشيد مدير الفرع',
      reason: 'سخطة الزبون',
    });
    expect(refundsOnly.body[0].diff).toMatchObject({
      after: { amountMinor: 1500, refundedMinor: 1500 },
    });

    // والتصفيةُ بالمستخدم: مديرُ الفرعِ فاعلُها وموافقُها.
    const byUser = await api(app)
      .get('/api/v1/audit-logs')
      .query({
        userId: fixtures.userIds.branch_manager,
        action: 'shifts.opened',
      })
      .set('Cookie', managerCookie)
      .expect(200);
    expect(byUser.body).toHaveLength(1);
    expect(byUser.body[0].actorName).toBe('رشيد مدير الفرع');
  });
});
