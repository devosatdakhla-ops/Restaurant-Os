import type { INestApplication } from '@nestjs/common';
import {
  auditLogs,
  branches,
  categories,
  type Db,
  items,
  taxRates,
  tenants,
  userRoles,
  users,
} from '@ros/db';
import { asc, eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DbContext } from '../src/db/db-context.js';
import {
  loadOrCreateKeyFile,
  pinLookupDigest,
} from '../src/modules/auth/pin-lookup.js';
import { hashPin } from '../src/modules/auth/secrets.js';
import { api } from './helpers/api.js';
import {
  type AuthFixtures,
  OWNER_EMAIL,
  OWNER_PASSWORD,
  ROLE_PINS,
  seedAuthFixtures,
} from './helpers/auth-fixtures.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';

const ITEMS_URL = '/api/v1/items';
const MENU_URL = '/api/v1/menu';
const TAX_RATES_URL = '/api/v1/tax-rates';
const STATIONS_URL = '/api/v1/stations';
const CATEGORIES_URL = '/api/v1/categories';

const Sandwich = { ar: 'سندويش الدجاج', fr: 'Sandwich poulet' } as const;
const Cake = { ar: 'كيك الشوكولاتة', fr: 'Gâteau au chocolat' } as const;
const Water = { ar: 'قارورة ماء', fr: 'Eau minérale' } as const;
const Drinks = { ar: 'المشروبات', fr: 'Boissons' } as const;
const Desserts = { ar: 'الحلويات', fr: 'Desserts' } as const;
const Vat20 = { ar: 'ضريبة عامة', fr: 'TVA 20%' } as const;
const Grill = { ar: 'الشواية', fr: 'Grill' } as const;

/**
 * The items API (M1-3): the fields of one menu item, the mandatory Arabic
 * name and non-negative price, archiving instead of deleting — nothing here
 * deletes a row, so the items past orders will point at stay readable — the
 * cashier's menu answer of active items under active categories in one
 * bounded query, and one audit line per write with the price before and
 * after.
 */
describe('the items API: menu items and the cashier menu', () => {
  let app: INestApplication | undefined;
  let db: Db;
  let fixtures: AuthFixtures;
  let ownerCookie: string;
  let managerCookie: string;
  let cashierCookie: string;
  /** Rises once per seeded set, so every category carries a fresh Arabic name. */
  let seedSeq = 0;

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DbContext, { strict: false }).db;
    fixtures = await seedAuthFixtures(db);
    ownerCookie = await signInByPassword();
    managerCookie = await signInByPin(ROLE_PINS.branch_manager);
    cashierCookie = await signInByPin(ROLE_PINS.cashier);
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  /** The cookie of the last sign-in. */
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

  /** The audit lines of one entity, oldest first. */
  async function auditLinesOf(
    entityId: string,
  ): Promise<{ action: string; diff: unknown }[]> {
    const rows = await db
      .select({ action: auditLogs.action, diff: auditLogs.diff })
      .from(auditLogs)
      .where(eq(auditLogs.entityId, entityId))
      .orderBy(asc(auditLogs.createdAt));
    return rows.map((row) => ({ action: row.action, diff: row.diff }));
  }

  /** A tax rate, a station and a category in the caller's branch, for items to sit on. */
  async function seedReferences(): Promise<{
    categoryId: string;
    taxRateId: string;
    stationId: string;
  }> {
    seedSeq += 1;
    const tag = ` ${seedSeq}`;
    const rate = await api(app)
      .post(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .send({
        name: { ar: Vat20.ar + tag, fr: 'TVA 20%' },
        rateBp: 2000,
        isDefault: true,
      })
      .expect(201);
    const station = await api(app)
      .post(STATIONS_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: Grill.ar + tag, fr: 'Grill' }, sortOrder: 1 })
      .expect(201);
    const category = await api(app)
      .post(CATEGORIES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: Drinks.ar + tag, fr: 'Boissons' }, sortOrder: 1 })
      .expect(201);
    return {
      categoryId: category.body.id as string,
      taxRateId: rate.body.id as string,
      stationId: station.body.id as string,
    };
  }

  // ------------------------------------------------------------------
  // Permissions: reads for the floor, writes for the manager only
  // ------------------------------------------------------------------

  it('refuses an unauthenticated read of the items and the menu', async () => {
    const response = await api(app).get(ITEMS_URL).expect(401);
    expect(response.body.error.code).toBe('auth.unauthenticated');

    const menu = await api(app).get(MENU_URL).expect(401);
    expect(menu.body.error.code).toBe('auth.unauthenticated');
  });

  it('lets the cashier read the items and the menu but never write', async () => {
    const refs = await seedReferences();
    await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: Sandwich,
        categoryId: refs.categoryId,
        price: 2500,
        taxRateId: refs.taxRateId,
      })
      .expect(201);

    await api(app).get(ITEMS_URL).set('Cookie', cashierCookie).expect(200);
    await api(app).get(MENU_URL).set('Cookie', cashierCookie).expect(200);

    const denied = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', cashierCookie)
      .send({
        name: Cake,
        categoryId: refs.categoryId,
        price: 1500,
        taxRateId: refs.taxRateId,
      })
      .expect(403);
    expect(denied.body.error.code).toBe('http.forbidden');

    // The kitchen reads the menu but holds no catalog.write either.
    await api(app)
      .post(ITEMS_URL)
      .set('Cookie', await signInByPin(ROLE_PINS.kitchen))
      .send({
        name: Cake,
        categoryId: refs.categoryId,
        price: 1500,
        taxRateId: refs.taxRateId,
      })
      .expect(403);
  });

  it('answers the owner, who holds every key, like any other writer', async () => {
    const refs = await seedReferences();
    await api(app)
      .post(ITEMS_URL)
      .set('Cookie', ownerCookie)
      .send({
        name: Sandwich,
        categoryId: refs.categoryId,
        price: 2500,
        taxRateId: refs.taxRateId,
      })
      .expect(201);
  });

  // ------------------------------------------------------------------
  // Validation: the fields one item needs
  // ------------------------------------------------------------------

  it('creates an item with every field and writes its audit line', async () => {
    const refs = await seedReferences();
    const response = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: Sandwich,
        categoryId: refs.categoryId,
        price: 2500,
        taxRateId: refs.taxRateId,
        stationId: refs.stationId,
        prepSeconds: 300,
        sortOrder: 2,
      })
      .expect(201);

    expect(response.body).toMatchObject({
      id: expect.any(String),
      name: Sandwich,
      categoryId: refs.categoryId,
      type: 'simple',
      price: 2500,
      taxRateId: refs.taxRateId,
      stationId: refs.stationId,
      prepSeconds: 300,
      sortOrder: 2,
      isAvailable: true,
      archivedAt: null,
    });

    const lines = await auditLinesOf(response.body.id);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toEqual({
      action: 'catalog.item_created',
      diff: {
        after: {
          name: Sandwich,
          categoryId: refs.categoryId,
          type: 'simple',
          price: 2500,
          taxRateId: refs.taxRateId,
          stationId: refs.stationId,
          prepSeconds: 300,
          sortOrder: 2,
          isAvailable: true,
          // The editor's fields: nothing carried yet, so the answer says null.
          description: null,
          imageUrl: null,
          // A fresh item carries no questions yet; M1-4 writes this key
          // whenever a PATCH replaces the item's groups.
          modifierGroups: [],
          archivedAt: null,
        },
      },
    });
  });

  it('defaults the kitchen-optional fields, and takes a combo shell as an item', async () => {
    const refs = await seedReferences();
    // No station and no numbers sent: the bottled drink the kitchen never
    // prepares, and the defaults the schema promises.
    const water = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: Water,
        categoryId: refs.categoryId,
        price: 500,
        taxRateId: refs.taxRateId,
      })
      .expect(201);
    expect(water.body).toMatchObject({
      stationId: null,
      prepSeconds: 0,
      sortOrder: 0,
      type: 'simple',
    });

    const combo = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: { ar: 'وجبة السندويش', fr: 'Menu sandwich' },
        categoryId: refs.categoryId,
        price: 4500,
        taxRateId: refs.taxRateId,
        type: 'combo',
      })
      .expect(201);
    expect(combo.body.type).toBe('combo');
  });

  it('rejects a negative price, a missing Arabic name, a missing price or rate, and surprises', async () => {
    const refs = await seedReferences();
    const base = { categoryId: refs.categoryId, taxRateId: refs.taxRateId };

    const negative = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({ name: Sandwich, ...base, price: -1 })
      .expect(400);
    expect(negative.body.error.code).toBe('validation.failed');

    const noArabic = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({ name: { fr: 'Sandwich' }, ...base, price: 2500 })
      .expect(400);
    expect(noArabic.body.error.code).toBe('validation.failed');

    const noPrice = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: Sandwich,
        categoryId: refs.categoryId,
        taxRateId: refs.taxRateId,
      })
      .expect(400);
    expect(noPrice.body.error.code).toBe('validation.failed');

    const noRate = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({ name: Sandwich, categoryId: refs.categoryId, price: 2500 })
      .expect(400);
    expect(noRate.body.error.code).toBe('validation.failed');

    // The bodies are strict: an unknown field is a typo the route refuses.
    const extraField = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({ name: Sandwich, ...base, price: 2500, description: 'حار' })
      .expect(400);
    expect(extraField.body.error.code).toBe('validation.failed');

    // A category that is not a UUID never reaches the database.
    const badId = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: Sandwich,
        categoryId: 'not-a-uuid',
        price: 2500,
        taxRateId: refs.taxRateId,
      })
      .expect(400);
    expect(badId.body.error.code).toBe('validation.failed');
  });

  // ------------------------------------------------------------------
  // References: missing, foreign and archived rows behind an item
  // ------------------------------------------------------------------

  it('answers a missing or foreign category with not_found', async () => {
    const refs = await seedReferences();
    const missing = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: Sandwich,
        categoryId: uuidv7(),
        price: 2500,
        taxRateId: refs.taxRateId,
      })
      .expect(404);
    expect(missing.body.error.code).toBe('catalog.not_found');

    // The same for the rate and the station the request does name.
    const missingRate = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: Sandwich,
        categoryId: refs.categoryId,
        price: 2500,
        taxRateId: uuidv7(),
      })
      .expect(404);
    expect(missingRate.body.error.code).toBe('catalog.not_found');

    const missingStation = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: Sandwich,
        categoryId: refs.categoryId,
        price: 2500,
        taxRateId: refs.taxRateId,
        stationId: uuidv7(),
      })
      .expect(404);
    expect(missingStation.body.error.code).toBe('catalog.not_found');
  });

  it('refuses to point an item at an archived category, rate or station', async () => {
    const refs = await seedReferences();

    const archivedCategory = await api(app)
      .post(CATEGORIES_URL)
      .set('Cookie', managerCookie)
      .send({ name: Desserts, sortOrder: 2 })
      .expect(201);
    await api(app)
      .patch(`${CATEGORIES_URL}/${archivedCategory.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: true })
      .expect(200);

    const intoArchived = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: Cake,
        categoryId: archivedCategory.body.id,
        price: 1500,
        taxRateId: refs.taxRateId,
      })
      .expect(409);
    expect(intoArchived.body.error.code).toBe('catalog.archived');

    // The same refusal when a PATCH moves an existing item there.
    const item = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: Sandwich,
        categoryId: refs.categoryId,
        price: 2500,
        taxRateId: refs.taxRateId,
      })
      .expect(201);
    const moved = await api(app)
      .patch(`${ITEMS_URL}/${item.body.id}`)
      .set('Cookie', managerCookie)
      .send({ categoryId: archivedCategory.body.id })
      .expect(409);
    expect(moved.body.error.code).toBe('catalog.archived');

    // An archived rate behind a new item is the same conflict.
    const oldRate = await api(app)
      .post(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'ضريبة قديمة' }, rateBp: 1000 })
      .expect(201);
    await api(app)
      .patch(`${TAX_RATES_URL}/${oldRate.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: true })
      .expect(200);
    const onOldRate = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: Cake,
        categoryId: refs.categoryId,
        price: 1500,
        taxRateId: oldRate.body.id,
      })
      .expect(409);
    expect(onOldRate.body.error.code).toBe('catalog.archived');

    // And an archived station, which the kitchen no longer routes to.
    const oldStation = await api(app)
      .post(STATIONS_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'محطة أغلقت' } })
      .expect(201);
    await api(app)
      .patch(`${STATIONS_URL}/${oldStation.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: true })
      .expect(200);
    const onOldStation = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: Cake,
        categoryId: refs.categoryId,
        price: 1500,
        taxRateId: refs.taxRateId,
        stationId: oldStation.body.id,
      })
      .expect(409);
    expect(onOldStation.body.error.code).toBe('catalog.archived');
  });

  // ------------------------------------------------------------------
  // The write path: patch, archive, restore, and the audit of each
  // ------------------------------------------------------------------

  it('carries the price before and after in the audit line of a price change', async () => {
    const refs = await seedReferences();
    const item = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: Sandwich,
        categoryId: refs.categoryId,
        price: 2500,
        taxRateId: refs.taxRateId,
      })
      .expect(201);

    const response = await api(app)
      .patch(`${ITEMS_URL}/${item.body.id}`)
      .set('Cookie', managerCookie)
      .send({ price: 3200 })
      .expect(200);
    expect(response.body).toMatchObject({ id: item.body.id, price: 3200 });

    const lines = await auditLinesOf(item.body.id);
    expect(lines).toHaveLength(2);
    expect(lines[1]?.action).toBe('catalog.item_updated');
    expect(lines[1]?.diff).toEqual({
      before: { price: 2500, archivedAt: null },
      after: { price: 3200, archivedAt: null },
    });
  });

  it('clears the station with null, and refuses a type change like any unknown field', async () => {
    const refs = await seedReferences();
    const item = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: Sandwich,
        categoryId: refs.categoryId,
        price: 2500,
        taxRateId: refs.taxRateId,
        stationId: refs.stationId,
        prepSeconds: 300,
      })
      .expect(201);

    const cleared = await api(app)
      .patch(`${ITEMS_URL}/${item.body.id}`)
      .set('Cookie', managerCookie)
      .send({ stationId: null })
      .expect(200);
    expect(cleared.body.stationId).toBeNull();

    // The type is chosen at creation: a PATCH body that carries it is refused
    // as an unknown field, because combo wiring is M1-4's own routes.
    const retyped = await api(app)
      .patch(`${ITEMS_URL}/${item.body.id}`)
      .set('Cookie', managerCookie)
      .send({ type: 'combo' })
      .expect(400);
    expect(retyped.body.error.code).toBe('validation.failed');

    const lines = await auditLinesOf(item.body.id);
    expect(lines[1]?.diff).toEqual({
      before: { stationId: refs.stationId, archivedAt: null },
      after: { stationId: null, archivedAt: null },
    });
  });

  it('archives instead of deleting, hides the archived, and restores', async () => {
    const refs = await seedReferences();
    const item = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: Sandwich,
        categoryId: refs.categoryId,
        price: 2500,
        taxRateId: refs.taxRateId,
      })
      .expect(201);

    // There is no DELETE route: an item past orders point at is archived, so
    // the reference stays alive. The framework answers the verb itself.
    await api(app)
      .delete(`${ITEMS_URL}/${item.body.id}`)
      .set('Cookie', managerCookie)
      .expect(404);

    const archived = await api(app)
      .patch(`${ITEMS_URL}/${item.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: true })
      .expect(200);
    expect(archived.body.archivedAt).not.toBeNull();

    // The row still exists.
    const rows = await db
      .select({ id: items.id })
      .from(items)
      .where(eq(items.id, item.body.id));
    expect(rows).toHaveLength(1);

    const activeList = await api(app)
      .get(ITEMS_URL)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(activeList.body.map((row: { id: string }) => row.id)).not.toContain(
      item.body.id,
    );

    const menu = await api(app)
      .get(MENU_URL)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(menu.body.items.map((row: { id: string }) => row.id)).not.toContain(
      item.body.id,
    );

    const fullList = await api(app)
      .get(`${ITEMS_URL}?includeArchived=true`)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(fullList.body.map((row: { id: string }) => row.id)).toContain(
      item.body.id,
    );

    await api(app)
      .patch(`${ITEMS_URL}/${item.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: false })
      .expect(200);
    const restored = await api(app)
      .get(MENU_URL)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(restored.body.items.map((row: { id: string }) => row.id)).toContain(
      item.body.id,
    );
  });

  it('answers a malformed id with the validation code, and a missing one with not_found', async () => {
    const malformed = await api(app)
      .patch(`${ITEMS_URL}/not-a-uuid`)
      .set('Cookie', managerCookie)
      .send({ price: 100 })
      .expect(400);
    expect(malformed.body.error.code).toBe('validation.failed');

    const missing = await api(app)
      .patch(`${ITEMS_URL}/${uuidv7()}`)
      .set('Cookie', managerCookie)
      .send({ price: 100 })
      .expect(404);
    expect(missing.body.error.code).toBe('catalog.not_found');
  });

  // ------------------------------------------------------------------
  // The cashier's menu: one answer, bounded, active over active
  // ------------------------------------------------------------------

  it('serves the active categories and the active items under them, in one answer', async () => {
    const refs = await seedReferences();

    // A second category that will be archived, and an item that will not.
    const retired = await api(app)
      .post(CATEGORIES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'الفطور', fr: 'Petit-déjeuner' }, sortOrder: 3 })
      .expect(201);
    const underRetired = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: { ar: 'مسمن بالعسل' },
        categoryId: retired.body.id,
        price: 1800,
        taxRateId: refs.taxRateId,
      })
      .expect(201);
    const soldOut = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: Cake,
        categoryId: refs.categoryId,
        price: 1500,
        taxRateId: refs.taxRateId,
        sortOrder: 2,
      })
      .expect(201);
    const active = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: Water,
        categoryId: refs.categoryId,
        price: 500,
        taxRateId: refs.taxRateId,
        sortOrder: 1,
      })
      .expect(201);

    const before = await api(app)
      .get(MENU_URL)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(before.body.items.map((row: { id: string }) => row.id)).toEqual(
      expect.arrayContaining([
        active.body.id,
        soldOut.body.id,
        underRetired.body.id,
      ]),
    );

    // The category retires: its item is active still, but the menu leaves it
    // out — a button with no group is not a button the floor can press.
    await api(app)
      .patch(`${CATEGORIES_URL}/${retired.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: true })
      .expect(200);
    await api(app)
      .patch(`${ITEMS_URL}/${soldOut.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: true })
      .expect(200);

    const menu = await api(app)
      .get(MENU_URL)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(
      menu.body.categories.map((row: { id: string }) => row.id),
    ).not.toContain(retired.body.id);
    expect(menu.body.items.map((row: { id: string }) => row.id)).not.toContain(
      soldOut.body.id,
    );
    expect(menu.body.items.map((row: { id: string }) => row.id)).not.toContain(
      underRetired.body.id,
    );
    expect(menu.body.items.map((row: { id: string }) => row.id)).toContain(
      active.body.id,
    );

    // The menu item carries what the POS and the KDS read, and none of the
    // bookkeeping the floor never asks about.
    const menuItems: { id: string; price: number; prepSeconds: number }[] =
      menu.body.items;
    const menuItem = menuItems.find((row) => row.id === active.body.id);
    expect(menuItem).toMatchObject({ price: 500, prepSeconds: 0 });
    expect(menuItem).not.toHaveProperty('archivedAt');
    expect(menuItem).not.toHaveProperty('createdAt');
  });

  it('scopes the menu and the writes to the caller branch, and the lists to the caller tenant', async () => {
    // A second branch of the same tenant, and a manager who works there.
    const otherBranchId = uuidv7();
    await db.insert(branches).values({
      id: otherBranchId,
      tenantId: fixtures.tenantId,
      name: 'الفرع الثاني',
      code: 'A2',
    });
    const otherManagerId = uuidv7();
    const otherPin = '9922';
    const key = await loadOrCreateKeyFile(process.env.DATA_DIR ?? './data');
    await db.insert(users).values({
      id: otherManagerId,
      tenantId: fixtures.tenantId,
      branchId: otherBranchId,
      displayName: 'مدير الفرع الثاني',
      pinLookup: pinLookupDigest(otherPin, key),
      pinHash: await hashPin(otherPin),
    });
    await db.insert(userRoles).values({
      userId: otherManagerId,
      roleId: fixtures.roleIds.branch_manager,
    });
    const otherCookie = await signInByPin(otherPin);

    const refs = await seedReferences();
    const mine = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: Sandwich,
        categoryId: refs.categoryId,
        price: 2500,
        taxRateId: refs.taxRateId,
      })
      .expect(201);

    // The other branch sees no items and no categories of the first branch.
    const theirMenu = await api(app)
      .get(MENU_URL)
      .set('Cookie', otherCookie)
      .expect(200);
    expect(theirMenu.body.categories).toHaveLength(0);
    expect(theirMenu.body.items).toHaveLength(0);

    // The first branch's category is not the second branch's to build on.
    const stolenBuild = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', otherCookie)
      .send({
        name: Cake,
        categoryId: refs.categoryId,
        price: 1500,
        taxRateId: refs.taxRateId,
      })
      .expect(404);
    expect(stolenBuild.body.error.code).toBe('catalog.not_found');

    const stolenPatch = await api(app)
      .patch(`${ITEMS_URL}/${mine.body.id}`)
      .set('Cookie', otherCookie)
      .send({ price: 9900 })
      .expect(404);
    expect(stolenPatch.body.error.code).toBe('catalog.not_found');

    // A row of another tenant is equally invisible: it is written straight
    // into the store, because its tenant could not sign in here at all.
    const otherTenantId = uuidv7();
    const otherBranch = uuidv7();
    await db
      .insert(tenants)
      .values({ id: otherTenantId, name: 'مطعم آخر تماماً' });
    await db.insert(branches).values({
      id: otherBranch,
      tenantId: otherTenantId,
      name: 'فرع آخر',
      code: 'Z9',
    });
    const otherCategoryId = uuidv7();
    await db.insert(categories).values({
      id: otherCategoryId,
      tenantId: otherTenantId,
      branchId: otherBranch,
      name: { ar: 'فئة المستأجر الآخر' },
    });
    const otherRateId = uuidv7();
    await db.insert(taxRates).values({
      id: otherRateId,
      tenantId: otherTenantId,
      branchId: otherBranch,
      name: { ar: 'ضريبة المستأجر الآخر' },
      rateBp: 1000,
    });
    await db.insert(items).values({
      id: uuidv7(),
      tenantId: otherTenantId,
      branchId: otherBranch,
      categoryId: otherCategoryId,
      name: { ar: 'صنف المستأجر الآخر' },
      price: 1234,
      taxRateId: otherRateId,
    });

    const list = await api(app)
      .get(ITEMS_URL)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(
      list.body.map((row: { name: { ar: string } }) => row.name.ar),
    ).not.toContain('صنف المستأجر الآخر');
    const menu = await api(app)
      .get(MENU_URL)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(
      menu.body.items.map((row: { price: number }) => row.price),
    ).not.toContain(1234);

    // The row is untouched: the 404 was not a polite name for a write.
    const [row] = await db
      .select({ price: items.price })
      .from(items)
      .where(eq(items.id, mine.body.id));
    expect(row?.price).toBe(2500);
  });

  it('writes exactly one audit line per item write, with the actor and the branch on it', async () => {
    const refs = await seedReferences();
    const item = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: Sandwich,
        categoryId: refs.categoryId,
        price: 2500,
        taxRateId: refs.taxRateId,
      })
      .expect(201);
    await api(app)
      .patch(`${ITEMS_URL}/${item.body.id}`)
      .set('Cookie', managerCookie)
      .send({ sortOrder: 5 })
      .expect(200);
    await api(app)
      .patch(`${ITEMS_URL}/${item.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: true })
      .expect(200);

    const lines = await auditLinesOf(item.body.id);
    expect(lines.map((line) => line.action)).toEqual([
      'catalog.item_created',
      'catalog.item_updated',
      'catalog.item_updated',
    ]);

    const [line] = await db
      .select({ actor: auditLogs.actorUserId, branch: auditLogs.branchId })
      .from(auditLogs)
      .where(eq(auditLogs.entityId, item.body.id));
    expect(line).toMatchObject({
      actor: fixtures.userIds.branch_manager,
      branch: fixtures.branchId,
    });
  });

  // ------------------------------------------------------------------
  // Availability: the sold-out toggle of M1-6, the floor's own route
  // ------------------------------------------------------------------

  it('lets the cashier flip an item to sold out, and writes the toggle line', async () => {
    const refs = await seedReferences();
    const item = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: { ar: 'عصير أفوكادو', fr: 'Avocat' },
        categoryId: refs.categoryId,
        price: 1800,
        taxRateId: refs.taxRateId,
      })
      .expect(201);

    const response = await api(app)
      .patch(`${ITEMS_URL}/${item.body.id}/availability`)
      .set('Cookie', cashierCookie)
      .send({ isAvailable: false })
      .expect(200);

    expect(response.body.isAvailable).toBe(false);
    expect(response.body.archivedAt).toBeNull();

    const lines = await auditLinesOf(item.body.id);
    expect(lines.map((line) => line.action)).toEqual([
      'catalog.item_created',
      'catalog.item_availability_changed',
    ]);
    expect(lines[1]?.diff).toEqual({
      before: { isAvailable: true },
      after: { isAvailable: false },
    });

    // The toggle comes back the same way it went.
    const restored = await api(app)
      .patch(`${ITEMS_URL}/${item.body.id}/availability`)
      .set('Cookie', cashierCookie)
      .send({ isAvailable: true })
      .expect(200);
    expect(restored.body.isAvailable).toBe(true);
  });

  it('keeps the availability body strict and refuses a missing item', async () => {
    const refs = await seedReferences();
    const item = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: { ar: 'حريرة' },
        categoryId: refs.categoryId,
        price: 900,
        taxRateId: refs.taxRateId,
      })
      .expect(201);

    await api(app)
      .patch(`${ITEMS_URL}/${item.body.id}/availability`)
      .set('Cookie', cashierCookie)
      .send({ isAvailable: 'no' })
      .expect(400);
    await api(app)
      .patch(`${ITEMS_URL}/${item.body.id}/availability`)
      .set('Cookie', cashierCookie)
      .send({ isAvailable: false, price: 1 })
      .expect(400);

    const missing = await api(app)
      .patch(`${ITEMS_URL}/${uuidv7()}/availability`)
      .set('Cookie', cashierCookie)
      .send({ isAvailable: false })
      .expect(404);
    expect(missing.body.error.code).toBe('catalog.not_found');
  });

  it('keeps the floor out of the item editor: the cashier answers 403 on the PATCH', async () => {
    const refs = await seedReferences();
    const item = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: { ar: 'مسمن' },
        categoryId: refs.categoryId,
        price: 1200,
        taxRateId: refs.taxRateId,
      })
      .expect(201);

    const response = await api(app)
      .patch(`${ITEMS_URL}/${item.body.id}`)
      .set('Cookie', cashierCookie)
      .send({ price: 9999 })
      .expect(403);
    expect(response.body.error.code).toBe('http.forbidden');
  });

  it('carries the editor text through an archive, untouched (M1-7)', async () => {
    const refs = await seedReferences();
    const item = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: { ar: 'حريرة الشاف', fr: 'Harira' },
        categoryId: refs.categoryId,
        price: 900,
        taxRateId: refs.taxRateId,
        description: { ar: 'شوربة العدس والحمص', fr: 'Soupe de lentilles' },
      })
      .expect(201);
    expect(item.body.description).toEqual({
      ar: 'شوربة العدس والحمص',
      fr: 'Soupe de lentilles',
    });

    // The archive write touches the flag alone: the editor's text survives.
    const archived = await api(app)
      .patch(`${ITEMS_URL}/${item.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: true })
      .expect(200);
    expect(archived.body.archivedAt).not.toBeNull();
    expect(archived.body.description).toEqual({
      ar: 'شوربة العدس والحمص',
      fr: 'Soupe de lentilles',
    });

    // Clearing the text is its own write: an empty object is refused, an
    // explicit null clears.
    await api(app)
      .patch(`${ITEMS_URL}/${item.body.id}`)
      .set('Cookie', managerCookie)
      .send({ description: {} })
      .expect(400);
    const cleared = await api(app)
      .patch(`${ITEMS_URL}/${item.body.id}`)
      .set('Cookie', managerCookie)
      .send({ description: null })
      .expect(200);
    expect(cleared.body.description).toBeNull();

    const lines = await auditLinesOf(item.body.id);
    expect(lines.map((line) => line.action)).toEqual([
      'catalog.item_created',
      'catalog.item_updated',
      'catalog.item_updated',
    ]);
  });

  it('keeps the item image a path this server uploaded (M1-7)', async () => {
    const refs = await seedReferences();
    const foreign = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: { ar: 'برتقال' },
        categoryId: refs.categoryId,
        price: 500,
        taxRateId: refs.taxRateId,
        imageUrl: 'https://elsewhere.example/dish.webp',
      })
      .expect(400);
    expect(foreign.body.error.code).toBe('validation.failed');

    const item = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name: { ar: 'تفاح' },
        categoryId: refs.categoryId,
        price: 500,
        taxRateId: refs.taxRateId,
        imageUrl: '/api/v1/uploads/01234567-89ab-cdef-0123-456789abcdef.webp',
      })
      .expect(201);
    expect(item.body.imageUrl).toBe(
      '/api/v1/uploads/01234567-89ab-cdef-0123-456789abcdef.webp',
    );
  });
});
