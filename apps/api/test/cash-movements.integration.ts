import type { INestApplication } from '@nestjs/common';
import {
  auditLogs,
  branchSettings,
  categories,
  type Db,
  items,
  printJobs,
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
const CASH_URL = '/api/v1/cash-movements';
const DRAWER_URL = '/api/v1/drawer/open';

/**
 * حركات النقد وفتح الدرج (M3-3): كلُّ يدٍ تلمس الدرج سببٌ وموافقةٌ وسطرُ
 * حركةٍ ونبضةُ درج. الأرقام محسوبة يدوياً: افتتاحي 20000، فإدخال 10000
 * وإخراج 3000 يجعلان المتوقع 27000 — والجردُ المطابق يغلق بلا فرق.
 */
describe('cash movements and the drawer', () => {
  let app: INestApplication | undefined;
  let db: Db;
  let fixtures: AuthFixtures;
  let managerCookie: string;

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DbContext, { strict: false }).db;
    fixtures = await seedAuthFixtures(db);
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
    const category = {
      id: uuidv7(),
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      name: { ar: 'الأساسية', fr: 'Principale' },
    };
    await db.insert(categories).values(category);
    await db.insert(items).values({
      id: uuidv7(),
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      categoryId: category.id,
      name: { ar: 'سندويش مشوي', fr: 'Sandwich grillé' },
      type: 'simple',
      price: 4500,
      taxRateId: (
        await db
          .select({ id: taxRates.id })
          .from(taxRates)
          .where(eq(taxRates.tenantId, fixtures.tenantId))
      )[0]!.id,
      prepSeconds: 480,
    });
    await db.insert(tenderTypes).values({
      id: uuidv7(),
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      key: 'cash',
      name: { ar: 'نقداً', fr: 'Espèces' },
      kind: 'cash',
      opensDrawer: true,
    });
  }

  /** جلسةُ مديرٍ على درجٍ من نصيبه: كلُّ سيناريوٍ درجهُ الخاص. */
  async function newManagerTill(): Promise<string> {
    return signInByPin(ROLE_PINS.branch_manager, uuidv7());
  }

  async function openShift(cookie: string, float = 20000): Promise<string> {
    const response = await api(app)
      .post(SHIFTS_URL)
      .set('Cookie', cookie)
      .send({ openingFloatMinor: float })
      .expect(201);
    return response.body.id as string;
  }

  it('moves cash in and out with a reason and an approval, and the drawer arithmetic answers', async () => {
    managerCookie = await newManagerTill();
    const shiftId = await openShift(managerCookie);

    const cashIn = await api(app)
      .post(CASH_URL)
      .set('Cookie', managerCookie)
      .send({
        kind: 'cash_in',
        shiftId,
        amountMinor: 10000,
        reason: 'شحن الدرج من الخزنة',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(201);
    expect(cashIn.body).toMatchObject({
      shiftId,
      kind: 'cash_in',
      amountMinor: 10000,
      reason: 'شحن الدرج من الخزنة',
      approverName: 'رشيد مدير الفرع',
    });

    const cashOut = await api(app)
      .post(CASH_URL)
      .set('Cookie', managerCookie)
      .send({
        kind: 'cash_out',
        shiftId,
        amountMinor: 3000,
        reason: 'شراء مستلزمات',
        approval: { pin: ROLE_PINS.global_manager },
      })
      .expect(201);
    expect(cashOut.body).toMatchObject({ kind: 'cash_out', amountMinor: 3000 });

    // حسابُ الدرج من التقرير الحي: 20000 + 10000 − 3000 = 27000.
    const report = await api(app)
      .get(`${SHIFTS_URL}/${shiftId}/x-report`)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(report.body).toMatchObject({
      cashInMinor: 10000,
      cashOutMinor: 3000,
      expectedCashMinor: 27000,
    });

    // وكلُّ يدٍ على الدرج سطرُ حركةٍ في السجلّ: المقبوضُ والموافقُ معه.
    const auditRows = await db
      .select({ action: auditLogs.action, approver: auditLogs.approverUserId })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.entityId, shiftId),
          eq(auditLogs.action, 'cash.moved'),
        ),
      );
    expect(auditRows).toHaveLength(2);
    expect(auditRows[0]?.approver).not.toBeNull();
  });

  it('opens the drawer without a sale, records it, and pulses the printer for it', async () => {
    managerCookie = await newManagerTill();
    const shiftId = await openShift(managerCookie);
    const opened = await api(app)
      .post(DRAWER_URL)
      .set('Cookie', managerCookie)
      .send({
        shiftId,
        reason: 'إعطاء الباقي من فاتورة سابقة',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(201);
    expect(opened.body).toMatchObject({
      shiftId,
      kind: 'drawer_open',
      amountMinor: 0,
      reason: 'إعطاء الباقي من فاتورة سابقة',
    });

    // والفتحُ سطرٌ في دفتر الحركات لا في سجل الحركات وحده.
    const [line] = await db
      .select({ action: auditLogs.action, approver: auditLogs.approverUserId })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.entityId, shiftId),
          eq(auditLogs.action, 'drawer.opened'),
        ),
      );
    expect(line).toBeDefined();
    expect(line?.approver).toBe(fixtures.userIds.branch_manager);

    // وكلُّ يدٍ على الدرج مهمةُ نبضةٍ في الطابور: الافتتاحُ ما فتح درجاً.
    const jobs = await db
      .select({ kind: printJobs.kind })
      .from(printJobs)
      .where(eq(printJobs.tenantId, fixtures.tenantId));
    expect(
      jobs.filter((job) => job.kind === 'drawer').length,
    ).toBeGreaterThanOrEqual(1);

    // والسطرُ بمبلغِ صفرٍ لا يحتاج سبباً: مالاً لم يتحرك.
    const silent = await api(app)
      .post(DRAWER_URL)
      .set('Cookie', managerCookie)
      .send({ shiftId, approval: { pin: ROLE_PINS.branch_manager } })
      .expect(201);
    expect(silent.body.reason).toBeNull();
  });

  it('refuses the hands that do not hold the keys, the wrong approvals, and closed drawers', async () => {
    managerCookie = await newManagerTill();
    const shiftId = await openShift(managerCookie);

    // الكاشيرُ لا يحمل `cash.move` أصلاً: المسارُ رفضٌ قبلاً.
    const cashierCookie = await signInByPin(ROLE_PINS.cashier, uuidv7());
    const cashier = await api(app)
      .post(CASH_URL)
      .set('Cookie', cashierCookie)
      .send({
        kind: 'cash_in',
        shiftId,
        amountMinor: 500,
        reason: 'محاولة',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(403);
    expect(cashier.body.error.code).toBe('http.forbidden');

    // ورمزُ من لا يحمل `cash.move` لا يوافق داخل المعاملة.
    const cashierPin = await api(app)
      .post(CASH_URL)
      .set('Cookie', managerCookie)
      .send({
        kind: 'cash_in',
        shiftId,
        amountMinor: 500,
        reason: 'محاولة برمز الكاشير',
        approval: { pin: ROLE_PINS.cashier },
      })
      .expect(403);
    expect(cashierPin.body.error.code).toBe('approval.denied');

    // وورديةٌ مغلقةٌ لا تُلمس: الإغلاقُ يجمد الدرج — على درجٍ آخر، فالسيناريو
    // الأولُ ما زال ورديةُ الحسابِ مفتوحةً عليه.
    const closedCookie = await newManagerTill();
    const closedId = await openShift(closedCookie);
    await api(app)
      .post(`${SHIFTS_URL}/${closedId}/close`)
      .set('Cookie', closedCookie)
      .send({ countedByKind: { cash: 20000 } })
      .expect(201);
    const closed = await api(app)
      .post(CASH_URL)
      .set('Cookie', closedCookie)
      .send({
        kind: 'cash_out',
        shiftId: closedId,
        amountMinor: 500,
        reason: 'بعد الإغلاق',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(409);
    expect(closed.body.error.code).toBe('shift.not_open');

    // ودرجُ فرعٍ آخر بمعرّفٍ غريبٍ يجيب بلا معرّفات.
    const foreign = await api(app)
      .post(CASH_URL)
      .set('Cookie', managerCookie)
      .send({
        kind: 'cash_in',
        shiftId: uuidv7(),
        amountMinor: 500,
        reason: 'وردية ليست لنا',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(404);
    expect(foreign.body.error.code).toBe('shift.not_found');
  });

  it('closes with the counted drawer that matches what the movements said', async () => {
    // الافتتاحي 20000، فإدخال 10000 وإخراج 3000 وفتحٌ بلا مال: 27000.
    managerCookie = await newManagerTill();
    const shiftId = await openShift(managerCookie);
    await api(app)
      .post(CASH_URL)
      .set('Cookie', managerCookie)
      .send({
        kind: 'cash_in',
        shiftId,
        amountMinor: 10000,
        reason: 'شحن',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(201);
    await api(app)
      .post(CASH_URL)
      .set('Cookie', managerCookie)
      .send({
        kind: 'cash_out',
        shiftId,
        amountMinor: 3000,
        reason: 'مصروف',
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(201);

    const closed = await api(app)
      .post(`${SHIFTS_URL}/${shiftId}/close`)
      .set('Cookie', managerCookie)
      .send({ countedByKind: { cash: 27000 } })
      .expect(201);
    expect(closed.body.report).toMatchObject({
      kind: 'z',
      cashInMinor: 10000,
      cashOutMinor: 3000,
      expectedCashMinor: 27000,
      varianceMinor: 0,
    });
  });
});
