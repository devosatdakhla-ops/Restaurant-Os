import type { INestApplication } from '@nestjs/common';
import {
  auditLogs,
  branchSettings,
  categories,
  type Db,
  items,
  orders as ordersTable,
  taxRates,
  tenderTypes,
} from '@ros/db';
import { and, eq } from 'drizzle-orm';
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

const SHIFTS_URL = '/api/v1/shifts';
const ORDERS_URL = '/api/v1/orders';

/**
 * The shifts API of M3-2, with the numbers computed by hand: the sandwich of
 * the catalog is 4500 tax-inclusive at 20 %, so two cash sales and a 1500
 * refund answer 9000 gross, 7500 collected cash, and an expected drawer of
 * float + collected — 20000 + 7500 = 27500. The close counts against it, a
 * variance past the branch limit asks for the PIN of a holder of
 * `shifts.force_close`, and the stored Z is read back, never recomputed.
 *
 * Every scenario works on a till of its own: the one-open-shift-per-device
 * rule is the schema's own law, so a test opens on a fresh session instead of
 * sharing the last one's drawer.
 */
describe('the shifts API: open, current, close, force-close and the X report', () => {
  let app: INestApplication | undefined;
  let db: Db;
  let fixtures: AuthFixtures;
  let managerCookie: string;

  let sandwich: { id: string };
  let cash: { id: string };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DbContext, { strict: false }).db;
    fixtures = await seedAuthFixtures(db);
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

  async function signInByPin(pin: string, deviceId?: string): Promise<string> {
    const response = await api(app)
      .post('/api/v1/auth/pin')
      .send(deviceId === undefined ? { pin } : { pin, deviceId })
      .expect(201);
    return cookieOf(response);
  }

  /** A cashier session on a till of its own, fresh for one scenario. */
  async function newTill(): Promise<{ cookie: string; deviceId: string }> {
    const deviceId = uuidv7();
    const cookie = await signInByPin(ROLE_PINS.cashier, deviceId);
    return { cookie, deviceId };
  }

  /** A manager session on the same till: the refund route needs its holder. */
  async function managerOn(deviceId: string): Promise<string> {
    return signInByPin(ROLE_PINS.branch_manager, deviceId);
  }

  async function seedCatalog(): Promise<void> {
    await db.insert(branchSettings).values({
      id: uuidv7(),
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
    });
    const rate = {
      id: uuidv7(),
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      name: { ar: 'الضريبة العامة', fr: 'TVA 20%' },
      rateBp: 2000,
      isDefault: true,
    };
    await db.insert(taxRates).values(rate);
    const category = {
      id: uuidv7(),
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      name: { ar: 'السندويشات', fr: 'Sandwiches' },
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
      taxRateId: rate.id,
      prepSeconds: 480,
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
  }

  /** Sells one sandwich for cash, from the till session, inside the open shift. */
  async function sellOne(cookie: string): Promise<{ id: string }> {
    const response = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cookie)
      .send({
        mode: 'place',
        cart: {
          lines: [{ itemId: sandwich.id, quantity: 1 }],
          orderType: 'takeaway',
        },
        payments: [{ tenderTypeId: cash.id, amountMinor: 4500 }],
      })
      .expect(201);
    return { id: response.body.id };
  }

  /** Asks the X report and returns the body. */
  async function xOf(
    cookie: string,
    shiftId: string,
  ): Promise<Record<string, unknown>> {
    const response = await api(app)
      .get(`${SHIFTS_URL}/${shiftId}/x-report`)
      .set('Cookie', cookie)
      .expect(200);
    return response.body;
  }

  async function openShift(cookie: string, float = 20000): Promise<string> {
    const response = await api(app)
      .post(SHIFTS_URL)
      .set('Cookie', cookie)
      .send({ openingFloatMinor: float })
      .expect(201);
    return response.body.id as string;
  }

  it('opens a shift on the session device, refuses a twin, and reads it as current', async () => {
    const { cookie } = await newTill();
    const shiftId = await openShift(cookie);
    expect(shiftId).toEqual(expect.any(String));

    const twin = await api(app)
      .post(SHIFTS_URL)
      .set('Cookie', cookie)
      .send({ openingFloatMinor: 100 })
      .expect(409);
    expect(twin.body.error.code).toBe('shift.already_open');

    const current = await api(app)
      .get(`${SHIFTS_URL}/current`)
      .set('Cookie', cookie)
      .expect(200);
    expect(current.body.shift).toMatchObject({
      id: shiftId,
      status: 'open',
      openingFloatMinor: 20000,
      closedAt: null,
      closeMode: null,
      openedByName: 'هدى الكاشير',
    });

    // جلسةُ مكتبٍ بلا جهازٍ لا تحمل ورديةً، ولا تفتح درجاً.
    const office = await api(app)
      .get(`${SHIFTS_URL}/current`)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(office.body.shift).toBeNull();

    const officeOpen = await api(app)
      .post(SHIFTS_URL)
      .set('Cookie', managerCookie)
      .send({ openingFloatMinor: 0 })
      .expect(400);
    expect(officeOpen.body.error.code).toBe('validation.failed');
  });

  it('stamps the sale and its payment with the shift, and the X report adds it up', async () => {
    const { cookie, deviceId } = await newTill();
    const shiftId = await openShift(cookie);
    await sellOne(cookie);
    await sellOne(cookie);

    const stamped = await db
      .select({ shiftId: ordersTable.shiftId })
      .from(ordersTable)
      .where(
        and(
          eq(ordersTable.tenantId, fixtures.tenantId),
          eq(ordersTable.branchId, fixtures.branchId),
        ),
      );
    expect(stamped).toHaveLength(2);
    expect(stamped.every((row) => row.shiftId === shiftId)).toBe(true);

    const report = await xOf(cookie, shiftId);
    // 9000 شاملة الضريبة: الصافي 7500 والضريبة 1500، والنقدُ المتوقع
    // 20000 + 9000 = 29000، والجردُ ليس في X أبداً.
    expect(report).toMatchObject({
      kind: 'x',
      grossMinor: 9000,
      discountMinor: 0,
      netMinor: 7500,
      taxMinor: 1500,
      totalMinor: 9000,
      refundedMinor: 0,
      orderCount: 2,
      collectedByKind: { cash: 9000 },
      openingFloatMinor: 20000,
      cashInMinor: 0,
      cashOutMinor: 0,
      expectedCashMinor: 29000,
      countedByKind: null,
      varianceMinor: null,
    });
    expect(report.closedAt).toBeNull();

    // والاسترجاعُ على درجِ الوردية نفسها: صاحبُ `orders.refund` يعمل على
    // الجهاز نفسه، والمالُ يخرج من درجِها فطابعتُه ورديةُ الجهاز.
    const refundCookie = await managerOn(deviceId);
    const [orderRow] = await db
      .select({ id: ordersTable.id })
      .from(ordersTable)
      .where(
        and(
          eq(ordersTable.shiftId, shiftId),
          eq(ordersTable.tenantId, fixtures.tenantId),
        ),
      )
      .limit(1);
    await api(app)
      .post(`${ORDERS_URL}/${orderRow!.id}/refund`)
      .set('Cookie', refundCookie)
      .send({
        mode: 'amount',
        amountMinor: 1500,
        reason: 'سخطة الزبون',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(200);

    const after = await xOf(cookie, shiftId);
    expect(after).toMatchObject({
      grossMinor: 9000,
      totalMinor: 9000,
      refundedMinor: 1500,
      collectedByKind: { cash: 7500 },
      expectedCashMinor: 27500,
    });

    // الإغلاقُ بالجردِ المطابق لا يحتاج موافقة، ويخزن تقريرَ Z كما طُبع.
    const closed = await api(app)
      .post(`${SHIFTS_URL}/${shiftId}/close`)
      .set('Cookie', cookie)
      .send({ countedByKind: { cash: 27500 } })
      .expect(201);
    expect(closed.body.shift).toMatchObject({
      status: 'closed',
      closeMode: 'normal',
    });
    expect(closed.body.report).toMatchObject({
      kind: 'z',
      expectedCashMinor: 27500,
      countedByKind: { cash: 27500 },
      varianceMinor: 0,
    });

    // والـX على المغلقِ يقرأ المخزنَ لا يعيد الحساب: النوع z، والجردُ كما حُفظ.
    const stored = await xOf(cookie, shiftId);
    expect(stored.kind).toBe('z');
    expect(stored.countedByKind).toEqual({ cash: 27500 });

    // والإغلاقُ الثاني رفضٌ: الورديةُ تُغلق مرةً واحدةً.
    const again = await api(app)
      .post(`${SHIFTS_URL}/${shiftId}/close`)
      .set('Cookie', cookie)
      .send({ countedByKind: { cash: 0 } })
      .expect(409);
    expect(again.body.error.code).toBe('shift.not_open');

    // وسطرُ الحركة يثبت الإغلاقَ المطابق بلا موافقٍ.
    const auditRows = await db
      .select({ action: auditLogs.action, approver: auditLogs.approverUserId })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.entityId, shiftId),
          eq(auditLogs.action, 'shifts.closed'),
        ),
      );
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]?.approver).toBeNull();
  });

  it('asks the PIN of a drawer answerer when the variance passes the branch limit', async () => {
    const { cookie } = await newTill();
    const shiftId = await openShift(cookie);
    // حصرٌ فوق الحد الافتراضي (5000): 30000 على متوقع 20000، الفرق 10000.
    const silent = await api(app)
      .post(`${SHIFTS_URL}/${shiftId}/close`)
      .set('Cookie', cookie)
      .send({ countedByKind: { cash: 30000 } })
      .expect(403);
    expect(silent.body.error.code).toBe('approval.denied');

    // ورمزُ الكاشير لا يجيب عن الدرج: لا يحمل `shifts.force_close`.
    const cashierPin = await api(app)
      .post(`${SHIFTS_URL}/${shiftId}/close`)
      .set('Cookie', cookie)
      .send({
        countedByKind: { cash: 30000 },
        approval: { pin: ROLE_PINS.cashier },
      })
      .expect(403);
    expect(cashierPin.body.error.code).toBe('approval.denied');

    // ورمز مدير الفرع يجيب: الفرقُ يُخزن كما حُسب، والموافقُ في سطر الحركة.
    const approved = await api(app)
      .post(`${SHIFTS_URL}/${shiftId}/close`)
      .set('Cookie', cookie)
      .send({
        countedByKind: { cash: 30000 },
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(201);
    expect(approved.body.report).toMatchObject({
      kind: 'z',
      expectedCashMinor: 20000,
      varianceMinor: 10000,
    });
    const [line] = await db
      .select({ approver: auditLogs.approverUserId, reason: auditLogs.reason })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.entityId, shiftId),
          eq(auditLogs.action, 'shifts.closed'),
        ),
      );
    expect(line?.approver).toBe(fixtures.userIds.branch_manager);
    expect(line?.reason).not.toBeNull();
  });

  it('shuts a shift forcibly, with the reason and the approver the action demands', async () => {
    const { cookie } = await newTill();
    const shiftId = await openShift(cookie);

    // القسريُّ من يدي الكاشير رفضٌ: لا يحمل `shifts.force_close` أصلاً.
    const cashierAttempt = await api(app)
      .post(`${SHIFTS_URL}/${shiftId}/force-close`)
      .set('Cookie', cookie)
      .send({ reason: 'تأخر', approval: { pin: ROLE_PINS.branch_manager } })
      .expect(403);
    expect(cashierAttempt.body.error.code).toBe('http.forbidden');

    // ورمزٌ لا يسمي أحداً يرفض داخل المعاملة: لا إغلاقٌ ولا سطر.
    const nobody = await api(app)
      .post(`${SHIFTS_URL}/${shiftId}/force-close`)
      .set('Cookie', managerCookie)
      .send({ reason: 'تأخر', approval: { pin: '999999' } })
      .expect(403);
    expect(nobody.body.error.code).toBe('approval.denied');

    const forced = await api(app)
      .post(`${SHIFTS_URL}/${shiftId}/force-close`)
      .set('Cookie', managerCookie)
      .send({
        reason: 'انتهت الورديّة بغياب الكاشير',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(201);
    expect(forced.body.shift).toMatchObject({
      status: 'closed',
      closeMode: 'forced',
      closeReason: 'انتهت الورديّة بغياب الكاشير',
      closedByName: 'رشيد مدير الفرع',
    });
    // القسريُّ بلا جردٍ: تقريرُه يجيب بلا عدٍّ ولا فرق، والمتوقعُ كما حُسب.
    expect(forced.body.report).toMatchObject({
      kind: 'z',
      expectedCashMinor: 20000,
      countedByKind: null,
      varianceMinor: null,
    });

    const [line] = await db
      .select({ action: auditLogs.action, approver: auditLogs.approverUserId })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.entityId, shiftId),
          eq(auditLogs.action, 'shifts.force_closed'),
        ),
      );
    expect(line).toMatchObject({ action: 'shifts.force_closed' });
    expect(line?.approver).toBe(fixtures.userIds.branch_manager);
  });

  it('refuses to sell on a branch that requires an open shift when the till has none', async () => {
    const { cookie } = await newTill();
    // مبدئياً: الجهازُ الجديد بلا ورديةٍ والقاعدةُ صحيحة — البيعُ يُرفض.
    const refused = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cookie)
      .send({
        mode: 'place',
        cart: {
          lines: [{ itemId: sandwich.id, quantity: 1 }],
          orderType: 'takeaway',
        },
        payments: [{ tenderTypeId: cash.id, amountMinor: 4500 }],
      })
      .expect(409);
    expect(refused.body.error.code).toBe('shift.required');

    // بعد الافتتاح يبيع، والطلبُ يحمل طابعَ الوردية في قاعدة البيانات.
    const shiftId = await openShift(cookie);
    const sold = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cookie)
      .send({
        mode: 'place',
        cart: {
          lines: [{ itemId: sandwich.id, quantity: 1 }],
          orderType: 'takeaway',
        },
        payments: [{ tenderTypeId: cash.id, amountMinor: 4500 }],
      })
      .expect(201);
    const [row] = await db
      .select({ shiftId: ordersTable.shiftId })
      .from(ordersTable)
      .where(eq(ordersTable.id, sold.body.id));
    expect(row?.shiftId).toBe(shiftId);
  });
});
