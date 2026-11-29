import type { INestApplication } from '@nestjs/common';
import {
  auditLogs,
  branchSettings,
  categories,
  comboGroupItems,
  comboGroups,
  type Db,
  itemModifierGroups,
  items,
  modifierGroups,
  modifierOptions,
  orders as ordersTable,
  stations,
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
  OWNER_EMAIL,
  OWNER_PASSWORD,
  ROLE_PINS,
  seedAuthFixtures,
} from './helpers/auth-fixtures.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';

const QUOTE_URL = '/api/v1/orders/quote';
const ORDERS_URL = '/api/v1/orders';
const ACTIVE_URL = '/api/v1/orders/active';

/**
 * The orders API of M2-4: the quote that prices without storing, the placed
 * sale with its payments and its invoice number born in the transaction, the
 * parked cart without either, the reads scoped and bounded, and the
 * idempotency key that finds the first sale.
 */
describe('the orders API: quote, place, park and reads', () => {
  let app: INestApplication | undefined;
  let db: Db;
  let fixtures: AuthFixtures;
  let ownerCookie: string;
  let cashierCookie: string;
  let kitchenCookie: string;

  // The catalog the tests sell from: the default 20 % rate, a station, a
  // category, a sandwich with an optional toppings group, a combo, tenders.
  let vat20: { id: string };
  let station: { id: string };
  let sandwich: { id: string };
  let comboMeal: { id: string };
  let soda: { id: string };
  let cheese: { id: string };
  let cash: { id: string };
  let card: { id: string };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DbContext, { strict: false }).db;
    fixtures = await seedAuthFixtures(db);
    ownerCookie = await signInByPassword();
    cashierCookie = await signInByPin(ROLE_PINS.cashier);
    kitchenCookie = await signInByPin(ROLE_PINS.kitchen);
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
    // إعدادات الفرع بالقيم الافتراضية: القالب وحدّ الخصم ما يقرأه البيع.
    await db.insert(branchSettings).values({
      id: uuidv7(),
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
    });
    vat20 = { id: uuidv7() };
    await db.insert(taxRates).values({
      id: vat20.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      name: { ar: 'الضريبة العامة', fr: 'TVA 20%' },
      rateBp: 2000,
      isDefault: true,
    });
    station = { id: uuidv7() };
    await db.insert(stations).values({
      id: station.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      name: { ar: 'الشوّاية', fr: 'Grill' },
    });
    const category = { id: uuidv7() };
    await db.insert(categories).values({
      id: category.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      name: { ar: 'السندويشات', fr: 'Sandwiches' },
    });
    soda = { id: uuidv7() };
    await db.insert(items).values({
      id: soda.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      categoryId: category.id,
      name: { ar: 'مشروب غازي', fr: 'Soda' },
      price: 1000,
      taxRateId: vat20.id,
      prepSeconds: 0,
    });
    sandwich = { id: uuidv7() };
    await db.insert(items).values({
      id: sandwich.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      categoryId: category.id,
      name: { ar: 'سندويش مشوي', fr: 'Sandwich grillé' },
      price: 4500,
      taxRateId: vat20.id,
      stationId: station.id,
      prepSeconds: 480,
    });
    comboMeal = { id: uuidv7() };
    await db.insert(items).values({
      id: comboMeal.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      categoryId: category.id,
      name: { ar: 'وجبة الشوي', fr: 'Menu grillé' },
      type: 'combo',
      price: 5900,
      taxRateId: vat20.id,
      stationId: station.id,
      prepSeconds: 600,
    });
    const toppingsGroup = { id: uuidv7() };
    await db.insert(modifierGroups).values({
      id: toppingsGroup.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      name: { ar: 'إضافات', fr: 'Suppléments' },
      minSelections: 0,
    });
    cheese = { id: uuidv7() };
    await db.insert(modifierOptions).values({
      id: cheese.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      modifierGroupId: toppingsGroup.id,
      name: { ar: 'جبن', fr: 'Fromage' },
      priceDelta: 300,
    });
    await db.insert(itemModifierGroups).values({
      itemId: sandwich.id,
      modifierGroupId: toppingsGroup.id,
    });
    const drinkGroup = { id: uuidv7() };
    await db.insert(comboGroups).values({
      id: drinkGroup.id,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      comboItemId: comboMeal.id,
      name: { ar: 'المشروب', fr: 'Boisson' },
      minSelections: 1,
      maxSelections: 1,
    });
    await db.insert(comboGroupItems).values({
      comboGroupId: drinkGroup.id,
      itemId: soda.id,
      isDefault: true,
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

  /** A one-sandwich takeaway cart, priced at 4500 tax-inclusive. */
  function cartOf(
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> {
    return {
      lines: [{ itemId: sandwich.id, quantity: 1 }],
      orderType: 'takeaway',
      ...overrides,
    };
  }

  /** Today on the process clock, as the invoice template's `{YYYYMMDD}` fills it. */
  function today(): string {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${now.getFullYear()}${month}${day}`;
  }

  it('answers the quote with the priced cart and stores nothing', async () => {
    const response = await api(app)
      .post(QUOTE_URL)
      .set('Cookie', cashierCookie)
      .send(cartOf())
      .expect(201);

    // 4500 شاملة 20%: الصافي 3750 والضريبة 750.
    expect(response.body).toMatchObject({
      totalMinor: 4500,
      netMinor: 3750,
      taxMinor: 750,
      quantityTotal: 1,
      prepSecondsMax: 480,
    });
    expect(response.body.lines[0]).toMatchObject({
      itemId: sandwich.id,
      unitPriceMinor: 4500,
      taxRateBp: 2000,
      stationId: station.id,
    });
    expect(response.body.lines[0].lineNo).toBeUndefined();
    expect(response.body.taxByRate[0]).toMatchObject({
      taxRateBp: 2000,
      taxMinor: 750,
    });

    const rows = await db.select({ id: ordersTable.id }).from(ordersTable);
    expect(rows).toHaveLength(0);
  });

  it('prices options, combos and the delivery fee like the engine does', async () => {
    const withOptions = await api(app)
      .post(QUOTE_URL)
      .set('Cookie', cashierCookie)
      .send(
        cartOf({
          lines: [
            {
              itemId: sandwich.id,
              quantity: 2,
              modifierOptionIds: [cheese.id],
            },
            { itemId: comboMeal.id, quantity: 1 },
          ],
          orderType: 'takeaway',
        }),
      )
      .expect(201);
    // (4500 + 300) × 2 + 5900 = 15500، والزمن أطول زمن بين الأصناف.
    expect(withOptions.body.totalMinor).toBe(15500);
    expect(withOptions.body.quantityTotal).toBe(3);
    expect(withOptions.body.prepSecondsMax).toBe(600);

    const delivery = await api(app)
      .post(QUOTE_URL)
      .set('Cookie', cashierCookie)
      .send(
        cartOf({
          orderType: 'delivery',
          delivery: {
            name: 'سعيد',
            phone: '0600000000',
            address: 'شارع المعاريف 12',
            feeMinor: 1500,
          },
        }),
      )
      .expect(201);
    // الأجرة سطرٌ بسعرها ومعدل الفرع الافتراضي، وزمنها صفر.
    expect(delivery.body.lines).toHaveLength(2);
    expect(delivery.body.lines[1]).toMatchObject({
      kind: 'delivery',
      unitPriceMinor: 1500,
      taxRateId: vat20.id,
      prepSeconds: 0,
    });
    expect(delivery.body.totalMinor).toBe(6000);
  });

  it('refuses an unknown item with the pricing code, and a sold-out one with the availability code', async () => {
    const unknown = await api(app)
      .post(QUOTE_URL)
      .set('Cookie', cashierCookie)
      .send(cartOf({ lines: [{ itemId: uuidv7(), quantity: 1 }] }))
      .expect(404);
    expect(unknown.body.error.code).toBe('order.item_unknown');

    await db
      .update(items)
      .set({ isAvailable: false })
      .where(
        and(eq(items.id, sandwich.id), eq(items.tenantId, fixtures.tenantId)),
      );
    const soldOut = await api(app)
      .post(QUOTE_URL)
      .set('Cookie', cashierCookie)
      .send(cartOf())
      .expect(409);
    expect(soldOut.body.error.code).toBe('order.item_unavailable');
    await db
      .update(items)
      .set({ isAvailable: true })
      .where(
        and(eq(items.id, sandwich.id), eq(items.tenantId, fixtures.tenantId)),
      );
  });

  it('refuses the quote to one without the key, and the read to the kitchen', async () => {
    await api(app).post(QUOTE_URL).send(cartOf()).expect(401);
    await api(app)
      .post(QUOTE_URL)
      .set('Cookie', kitchenCookie)
      .send(cartOf())
      .expect(403);
  });

  it('places a sale with its payments and its invoice number in one act', async () => {
    const response = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'place',
        cart: cartOf({ orderType: 'dine_in', tableNumber: '7' }),
        payments: [
          { tenderTypeId: cash.id, amountMinor: 4500, tenderedMinor: 5000 },
        ],
        idempotencyKey: `pos-${today()}-000001`,
      })
      .expect(201);

    // 4500 شاملة 20%، والباقي 500 من ما سلّمه العميل.
    expect(response.body).toMatchObject({
      status: 'pending',
      orderType: 'dine_in',
      tableNumber: '7',
      invoiceNumber: `A1-${today()}-00001`,
      invoiceValue: 1,
      totalMinor: 4500,
      paidMinor: 4500,
      paymentStatus: 'paid',
    });
    expect(response.body.sentAt).toEqual(expect.any(String));
    expect(response.body.lines).toHaveLength(1);
    expect(response.body.lines[0]).toMatchObject({
      itemId: sandwich.id,
      lineNo: 1,
      lineStatus: 'pending',
      unitPriceMinor: 4500,
    });
    expect(response.body.payments[0]).toMatchObject({
      tenderTypeId: cash.id,
      kind: 'cash',
      amountMinor: 4500,
      tenderedMinor: 5000,
      changeMinor: 500,
      opensDrawer: true,
    });
  });

  it('takes a second invoice value the same day and splits the payment across two tenders', async () => {
    const response = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'place',
        cart: cartOf({ lines: [{ itemId: comboMeal.id, quantity: 1 }] }),
        payments: [
          { tenderTypeId: cash.id, amountMinor: 3000 },
          { tenderTypeId: card.id, amountMinor: 2900, reference: 'SLIP-4417' },
        ],
      })
      .expect(201);

    expect(response.body.invoiceNumber).toBe(`A1-${today()}-00002`);
    expect(response.body).toMatchObject({
      totalMinor: 5900,
      paidMinor: 5900,
      paymentStatus: 'paid',
    });
    expect(response.body.payments).toHaveLength(2);
    expect(response.body.payments[1]).toMatchObject({
      kind: 'card',
      amountMinor: 2900,
      reference: 'SLIP-4417',
      opensDrawer: false,
    });
    // بدائل الوجبة افتراضية: المشروب الغازي من مجموعتها، بمحطة الصنف الأم.
    expect(response.body.lines[0].comboChoices[0]).toMatchObject({
      itemId: soda.id,
    });
  });

  it('refuses payments that do not cover the total, pass it, or name an unknown tender', async () => {
    const short = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'place',
        cart: cartOf(),
        payments: [{ tenderTypeId: cash.id, amountMinor: 4000 }],
      })
      .expect(409);
    expect(short.body.error.code).toBe('order.payment_incomplete');

    const over = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'place',
        cart: cartOf(),
        payments: [{ tenderTypeId: cash.id, amountMinor: 5000 }],
      })
      .expect(409);
    expect(over.body.error.code).toBe('order.payment_exceeds_total');

    const unknownTender = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'place',
        cart: cartOf(),
        payments: [{ tenderTypeId: uuidv7(), amountMinor: 4500 }],
      })
      .expect(404);
    expect(unknownTender.body.error.code).toBe('order.tender_unknown');

    const rows = await db.select({ id: ordersTable.id }).from(ordersTable);
    expect(rows).toHaveLength(2);
  });

  it('refuses a percent discount above the branch limit before any approval', async () => {
    // الحد الافتراضي 1000 نقطة أساس: 20% فوق الحد — يُرفض قبل تسعيرٍ
    // وقبل موافقة، ورمزُ الموافق الصحيح لا يفتح بابَه.
    const over = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'place',
        cart: cartOf({ discount: { kind: 'percent', percentBp: 2000 } }),
        payments: [{ tenderTypeId: cash.id, amountMinor: 3600 }],
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(400);
    expect(over.body.error.code).toBe('order.discount_invalid');
  });

  it('applies a discount only with the PIN of a holder of orders.discount, and signs the audit line', async () => {
    // الخصمُ بلا موافقةٍ يُرفض: الحقلُ في الواجهة ليس هو الفحص.
    const unapproved = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'place',
        cart: cartOf({ discount: { kind: 'percent', percentBp: 1000 } }),
        payments: [{ tenderTypeId: cash.id, amountMinor: 4050 }],
      })
      .expect(403);
    expect(unapproved.body.error.code).toBe('approval.denied');

    // ورمزُ الكاشير لا يوافق: لا يحمل `orders.discount` (§5.4).
    const cashierPin = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'place',
        cart: cartOf({ discount: { kind: 'percent', percentBp: 1000 } }),
        payments: [{ tenderTypeId: cash.id, amountMinor: 4050 }],
        approval: { pin: ROLE_PINS.cashier },
      })
      .expect(403);
    expect(cashierPin.body.error.code).toBe('approval.denied');

    // ورمزٌ لا يسمي أحداً يجيب بالرمز نفسه بلا تلميحٍ أي فشل كان.
    const nobody = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'place',
        cart: cartOf({ discount: { kind: 'percent', percentBp: 1000 } }),
        payments: [{ tenderTypeId: cash.id, amountMinor: 4050 }],
        approval: { pin: '999999' },
      })
      .expect(403);
    expect(nobody.body.error.code).toBe('approval.denied');

    // ورمز مدير الفرع صاحب المفتاح يُمرّر البيع بالخصم كاملاً.
    const within = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'place',
        cart: cartOf({ discount: { kind: 'percent', percentBp: 1000 } }),
        payments: [{ tenderTypeId: cash.id, amountMinor: 4050 }],
        approval: { pin: ROLE_PINS.branch_manager },
      })
      .expect(201);
    expect(within.body).toMatchObject({
      grossMinor: 4500,
      discountMinor: 450,
      totalMinor: 4050,
      paidMinor: 4050,
    });
    expect(within.body.lines[0].discountMinor).toBe(450);
    // الخصمُ يسافر في جواب الطلب كما حُفظ (M2-15): استئنافُ السلة المؤجلة
    // على شاشة الكاشير يقرأ قرارَه من هنا.
    expect(within.body.discount).toEqual({ kind: 'percent', percentBp: 1000 });

    // وسطرُ الحركة يثبت من مَن وافق: الإجراء داخل المعاملة ذاتها.
    const [line] = await db
      .select({ action: auditLogs.action, approver: auditLogs.approverUserId })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.entityId, within.body.id),
          eq(auditLogs.action, 'orders.discounted'),
        ),
      );
    expect(line).toBeDefined();
    expect(line!.approver).toBe(fixtures.userIds.branch_manager);

    // وبلا خصمٍ لا موافقةُ تُطلب: رمزٌ سيئٌ مع بيعٍ بلا خصمٍ يمرّ.
    const noDiscount = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'place',
        cart: cartOf(),
        payments: [{ tenderTypeId: cash.id, amountMinor: 4500 }],
        approval: { pin: '0000' },
      })
      .expect(201);
    expect(noDiscount.body.discount).toBeNull();
  });

  it('waits for the discount approval at pay time on a parked cart that carries one', async () => {
    // سلة مؤجلة بخصم 10%: التأجيل بلا موافقة، والدفع لحظة البيع تنتظر رمزها.
    const parked = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'park',
        cart: cartOf({
          orderType: 'dine_in',
          tableNumber: '7',
          discount: { kind: 'percent', percentBp: 1000 },
        }),
      })
      .expect(201);
    expect(parked.body.totalMinor).toBe(4050);

    const denied = await api(app)
      .post(`${ORDERS_URL}/${parked.body.id}/pay`)
      .set('Cookie', cashierCookie)
      .send({ payments: [{ tenderTypeId: cash.id, amountMinor: 4050 }] })
      .expect(403);
    expect(denied.body.error.code).toBe('approval.denied');

    // والرمز الصحيح يُرسل الطلب: الحالة من مؤجل إلى مبيع برقمه.
    const paid = await api(app)
      .post(`${ORDERS_URL}/${parked.body.id}/pay`)
      .set('Cookie', cashierCookie)
      .send({
        payments: [{ tenderTypeId: cash.id, amountMinor: 4050 }],
        approval: { pin: ROLE_PINS.global_manager },
      })
      .expect(200);
    expect(paid.body).toMatchObject({
      status: 'pending',
      discountMinor: 450,
      paidMinor: 4050,
    });

    const [line] = await db
      .select({ approver: auditLogs.approverUserId })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.entityId, parked.body.id),
          eq(auditLogs.action, 'orders.discounted'),
        ),
      );
    expect(line!.approver).toBe(fixtures.userIds.global_manager);
  });

  it('finds the first sale when the same request arrives again with the same key', async () => {
    const key = `pos-${today()}-000004`;
    const first = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'place',
        cart: cartOf(),
        payments: [{ tenderTypeId: cash.id, amountMinor: 4500 }],
        idempotencyKey: key,
      })
      .expect(201);

    const replay = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'place',
        cart: cartOf(),
        payments: [{ tenderTypeId: cash.id, amountMinor: 4500 }],
        idempotencyKey: key,
      })
      .expect(200);

    expect(replay.body.id).toBe(first.body.id);
    const rows = await db
      .select({ id: ordersTable.id })
      .from(ordersTable)
      .where(eq(ordersTable.idempotencyKey, key));
    expect(rows).toHaveLength(1);
  });

  it('parks a cart without an invoice, a payment or a sent time', async () => {
    const response = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'park',
        cart: cartOf({ orderType: 'dine_in', tableNumber: '3' }),
      })
      .expect(201);

    expect(response.body).toMatchObject({
      status: 'parked',
      tableNumber: '3',
      invoiceNumber: null,
      invoiceValue: null,
      sentAt: null,
      totalMinor: 4500,
      paymentStatus: 'unpaid',
      paidMinor: 0,
    });
    expect(response.body.payments).toHaveLength(0);
  });

  it('answers the reads latest first and bounded, and the order by its id', async () => {
    const listed = await api(app)
      .get(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .expect(200);
    const all = listed.body as Array<{
      id: string;
      invoiceNumber: string | null;
      createdAt: string;
    }>;
    expect(all.length).toBeGreaterThanOrEqual(5);
    // الأحدث أولاً: بيع الرقم 00002 سبق 00001 في القائمة، والمؤجل بعدها كلها.
    const indexOf = (suffix: string) =>
      all.findIndex((order) => order.invoiceNumber?.endsWith(suffix));
    expect(indexOf(`-${today()}-00002`)).toBeGreaterThan(-1);
    expect(indexOf(`-${today()}-00002`)).toBeLessThan(
      indexOf(`-${today()}-00001`),
    );

    const limited = await api(app)
      .get(`${ORDERS_URL}?limit=2`)
      .set('Cookie', cashierCookie)
      .expect(200);
    expect(limited.body).toHaveLength(2);

    const active = await api(app)
      .get(ACTIVE_URL)
      .set('Cookie', cashierCookie)
      .expect(200);
    // السلة المؤجلة ليست في النشط، وكل النشط أُرسل إلى المطبخ.
    const statuses = (
      active.body as Array<{ status: string; sentAt: string | null }>
    ).map((order) => order);
    expect(statuses.length).toBeGreaterThanOrEqual(4);
    expect(
      statuses.every(
        (order) => order.status === 'pending' && order.sentAt !== null,
      ),
    ).toBe(true);

    const oldest = all[all.length - 1]!;
    const one = await api(app)
      .get(`${ORDERS_URL}/${oldest.id}`)
      .set('Cookie', cashierCookie)
      .expect(200);
    expect(one.body.id).toBe(oldest.id);
    expect(one.body.lines.length).toBeGreaterThan(0);
    expect(one.body.payments.length).toBeGreaterThan(0);

    const missing = await api(app)
      .get(`${ORDERS_URL}/${uuidv7()}`)
      .set('Cookie', cashierCookie)
      .expect(404);
    expect(missing.body.error.code).toBe('order.not_found');
  });

  it('refuses a park that carries payments: only place is paid', async () => {
    // الاتحاد المتمايز يرفض جسم park الذي يحمل دفعات، فلا سلة مؤجلة مدفوعة.
    const response = await api(app)
      .post(ORDERS_URL)
      .set('Cookie', cashierCookie)
      .send({
        mode: 'park',
        cart: cartOf(),
        payments: [{ tenderTypeId: cash.id, amountMinor: 4500 }],
      })
      .expect(400);
    expect(response.body.error.code).toBe('validation.failed');
  });

  it('answers the owner without a branch through the node settings', async () => {
    await api(app).get(ORDERS_URL).set('Cookie', ownerCookie).expect(200);
  });
});
