import type { INestApplication } from '@nestjs/common';
import { priceCart } from '@ros/shared/pricing/engine';
import { snapshotFromMenu } from '@ros/shared/pricing/menu-snapshot';
import { type CartInput, cartSchema } from '@ros/shared/schemas/cart';
import { type MenuDto, menuSchema } from '@ros/shared/schemas/catalog';
import { quoteSchema } from '@ros/shared/schemas/orders';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { api } from './helpers/api.js';
import {
  OWNER_EMAIL,
  OWNER_PASSWORD,
  seedAuthFixtures,
} from './helpers/auth-fixtures.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';

const CATALOG_URL = '/api/v1';
const QUOTE_URL = '/api/v1/orders/quote';

/**
 * مطابقةُ المعاينة مع quote (M2-13): الواجهة تبني لقطةً من جواب `GET /menu`
 * بالدالة المشتركة `snapshotFromMenu` وتسعّر بـ`priceCart` — والخادم يسعّر
 * من لقطة الصفوف. هذا الاختبار يسير الطريقين على المنيو نفسه والسلة نفسها
 * فيرفض أي انفصالٍ بين ما يراه الكاشير وما يحصّله الخادم.
 */
describe('the cashier preview and the server quote agree', () => {
  let app: INestApplication | undefined;
  let ownerCookie: string;
  let cashierCookie: string;
  let menu: MenuDto;

  beforeAll(async () => {
    app = await createTestApp();
    const db = app.get((await import('../src/db/db-context.js')).DbContext, {
      strict: false,
    }).db;
    await seedAuthFixtures(db);
    ownerCookie = await signInByPassword();
    cashierCookie = await signInByPin('1234');
    await seedMenu();
    const response = await api(app)
      .get(`${CATALOG_URL}/menu`)
      .set('Cookie', cashierCookie)
      .expect(200);
    menu = menuSchema.parse(response.body);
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
      .send({ email: OWNER_EMAIL, password: OWNER_PASSWORD })
      .expect(201);
    return cookieOf(response);
  }

  async function seedMenu(): Promise<void> {
    const rate = await api(app)
      .post(`${CATALOG_URL}/tax-rates`)
      .set('Cookie', ownerCookie)
      .send({
        name: { ar: 'الضريبة العامة', fr: 'TVA 20%' },
        rateBp: 2000,
        isDefault: true,
      })
      .expect(201);
    const secondRate = await api(app)
      .post(`${CATALOG_URL}/tax-rates`)
      .set('Cookie', ownerCookie)
      .send({ name: { ar: 'مخففة', fr: 'TVA 10%' }, rateBp: 1000 })
      .expect(201);
    const category = await api(app)
      .post(`${CATALOG_URL}/categories`)
      .set('Cookie', ownerCookie)
      .send({ name: { ar: 'الأساسية', fr: 'Principale' } })
      .expect(201);
    await api(app)
      .post(`${CATALOG_URL}/items`)
      .set('Cookie', ownerCookie)
      .send({
        name: { ar: 'سندويش مشوي', fr: 'Sandwich grillé' },
        categoryId: category.body.id,
        price: 4500,
        taxRateId: rate.body.id,
        prepSeconds: 480,
      })
      .expect(201);
    await api(app)
      .post(`${CATALOG_URL}/items`)
      .set('Cookie', ownerCookie)
      .send({
        name: { ar: 'عصير برتقال' },
        categoryId: category.body.id,
        price: 1200,
        taxRateId: secondRate.body.id,
        prepSeconds: 60,
      })
      .expect(201);
  }

  it('carries the branch payment decisions in the menu answer', async () => {
    // قرارُ الفرع في جواب المنيو (M2-15): طرقُ الدفع النشيطة وحدُّ الخصم.
    // العيّنةُ لم تنشئ طرقَ دفعٍ فيكون الحدُّ هو الافتراضي والقائمة فارغة —
    // فالكاشير يرى قرارَ الفرع من الطلب نفسه لا من مسارات الإعدادات.
    expect(menu.tenders).toEqual([]);
    expect(menu.discountMaxBp).toBe(1000);
  });

  it('prices the same cart identically from the menu snapshot and from the server', async () => {
    const snapshot = snapshotFromMenu(menu);
    // المصفوفتان تحملان في المخزن دائماً (M2-13): priceCart يأخذ السلة كما هي.
    // السلة تُقرأ بالمخطط المشترك: التحققُ نفسه الذي يجريه الخادم.
    const cart: CartInput = cartSchema.parse({
      lines: [
        {
          itemId: menu.items[0]!.id,
          quantity: 2,
          modifierOptionIds: [],
          comboChoices: [],
        },
        {
          itemId: menu.items[1]!.id,
          quantity: 1,
          modifierOptionIds: [],
          comboChoices: [],
        },
      ],
      orderType: 'takeaway',
    });

    const preview = priceCart(cart, snapshot);

    const response = await api(app)
      .post(QUOTE_URL)
      .set('Cookie', cashierCookie)
      .send(cart)
      .expect(201);
    const quote = quoteSchema.parse(response.body);

    // المجاميع والأضريبة والأسطر: تطابقُ حرفٍ بحرف بين ما يراه الكاشير
    // وما يحصّله الخادم.
    expect(preview.grossMinor).toBe(quote.grossMinor);
    expect(preview.netMinor).toBe(quote.netMinor);
    expect(preview.taxMinor).toBe(quote.taxMinor);
    expect(preview.totalMinor).toBe(quote.totalMinor);
    expect(preview.taxByRate).toEqual(quote.taxByRate);
    expect(
      preview.lines.map((line) => ({
        name: line.name,
        quantity: line.quantity,
        unitPriceMinor: line.unitPriceMinor,
        netMinor: line.netMinor,
        taxMinor: line.taxMinor,
        taxRateBp: line.taxRateBp,
      })),
    ).toEqual(
      quote.lines.map((line) => ({
        name: line.name,
        quantity: line.quantity,
        unitPriceMinor: line.unitPriceMinor,
        netMinor: line.netMinor,
        taxMinor: line.taxMinor,
        taxRateBp: line.taxRateBp,
      })),
    );
  });

  it('prices the dine-in cart with its table identically', async () => {
    const snapshot = snapshotFromMenu(menu);
    const cart: CartInput = cartSchema.parse({
      lines: [
        {
          itemId: menu.items[0]!.id,
          quantity: 1,
          modifierOptionIds: [],
          comboChoices: [],
        },
      ],
      orderType: 'dine_in',
      tableNumber: '5',
    });

    const preview = priceCart(cart, snapshot);
    const response = await api(app)
      .post(QUOTE_URL)
      .set('Cookie', cashierCookie)
      .send(cart)
      .expect(201);
    const quote = quoteSchema.parse(response.body);

    expect(preview.totalMinor).toBe(quote.totalMinor);
    expect(preview.netMinor + preview.taxMinor).toBe(quote.totalMinor);
  });
});
