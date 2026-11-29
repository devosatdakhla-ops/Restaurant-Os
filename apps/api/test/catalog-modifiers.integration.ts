import type { INestApplication } from '@nestjs/common';
import {
  auditLogs,
  branches,
  comboGroupItems,
  type Db,
  itemModifierGroups,
  modifierGroups,
  modifierOptions,
  tenants,
  userRoles,
  users,
} from '@ros/db';
import { and, asc, eq } from 'drizzle-orm';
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
  ROLE_PINS,
  seedAuthFixtures,
} from './helpers/auth-fixtures.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';

const ITEMS_URL = '/api/v1/items';
const MODIFIER_GROUPS_URL = '/api/v1/modifier-groups';
const MODIFIER_OPTIONS_URL = '/api/v1/modifier-options';
const COMBOS_URL = '/api/v1/combos';
const TAX_RATES_URL = '/api/v1/tax-rates';
const STATIONS_URL = '/api/v1/stations';
const CATEGORIES_URL = '/api/v1/categories';

const Extras = { ar: 'الإضافات', fr: 'Supplements' } as const;
const Cooking = { ar: 'درجة الطهي', fr: 'Cuisson' } as const;
const Cheese = { ar: 'جبنة إضافية', fr: 'Fromage en plus' } as const;
const WithoutSalad = { ar: 'بدون سلطة', fr: 'Sans salade' } as const;
const ChooseSide = {
  ar: 'اختر طبقاً جانبياً',
  fr: 'Choisissez un accompagnement',
} as const;
const Vat20 = { ar: 'ضريبة عامة', fr: 'TVA 20%' } as const;
const Grill = { ar: 'الشواية', fr: 'Grill' } as const;
const Drinks = { ar: 'المشروبات', fr: 'Boissons' } as const;
const Water = { ar: 'قارورة ماء', fr: 'Eau minérale' } as const;
const Fries = { ar: 'بطاطس مقلية', fr: 'Frites' } as const;
const Sandwich = { ar: 'سندويش دجاج', fr: 'Sandwich poulet' } as const;
const MealDeal = { ar: 'وجبة العدس', fr: 'Menu lentilles' } as const;
const AnotherMeal = { ar: 'وجبة الحمص', fr: 'Menu pois chiches' } as const;

/**
 * The modifiers and combos API (M1-4): the groups of questions an item asks
 * and the answers under them, attaching a group to an item once, and the
 * groups of choices of a meal — where a meal never fills a meal, so a combo
 * cannot contain itself directly or through another one. Every write leaves
 * one audit line with the before and after.
 */
describe('the modifiers and combos API: option groups, options and meals', () => {
  let app: INestApplication | undefined;
  let db: Db;
  let fixtures: AuthFixtures;
  let managerCookie: string;
  let cashierCookie: string;
  /** Rises once per seeded set, so every name carries a fresh Arabic text. */
  let seedSeq = 0;

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DbContext, { strict: false }).db;
    fixtures = await seedAuthFixtures(db);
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

  /** A category, a tax rate and a station, all fresh per call. */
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

  async function createSimpleItem(
    refs: { categoryId: string; taxRateId: string; stationId?: string },
    name: { ar: string; fr?: string },
    price: number,
  ): Promise<string> {
    const response = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name,
        categoryId: refs.categoryId,
        price,
        taxRateId: refs.taxRateId,
        stationId: refs.stationId ?? null,
      })
      .expect(201);
    return response.body.id as string;
  }

  async function createComboItem(
    refs: { categoryId: string; taxRateId: string },
    name: { ar: string; fr?: string },
    price: number,
  ): Promise<string> {
    const response = await api(app)
      .post(ITEMS_URL)
      .set('Cookie', managerCookie)
      .send({
        name,
        categoryId: refs.categoryId,
        price,
        taxRateId: refs.taxRateId,
        type: 'combo',
      })
      .expect(201);
    return response.body.id as string;
  }

  // ------------------------------------------------------------------
  // Permissions: the read/write split the plan draws for the catalog
  // ------------------------------------------------------------------

  it('refuses an unauthenticated read with the one error shape', async () => {
    const response = await api(app).get(MODIFIER_GROUPS_URL).expect(401);
    expect(response.body.error.code).toBe('auth.unauthenticated');
  });

  it('lets the cashier read the questions and the meals but never write them', async () => {
    await api(app)
      .get(MODIFIER_GROUPS_URL)
      .set('Cookie', cashierCookie)
      .expect(200);
    await api(app)
      .get(MODIFIER_OPTIONS_URL)
      .set('Cookie', cashierCookie)
      .expect(200);
    await api(app).get(COMBOS_URL).set('Cookie', cashierCookie).expect(200);

    const response = await api(app)
      .post(MODIFIER_GROUPS_URL)
      .set('Cookie', cashierCookie)
      .send({ name: Extras })
      .expect(403);
    expect(response.body.error.code).toBe('http.forbidden');

    await api(app)
      .post(COMBOS_URL)
      .set('Cookie', await signInByPin(ROLE_PINS.kitchen))
      .send({ comboItemId: uuidv7(), name: ChooseSide })
      .expect(403);
  });

  // ------------------------------------------------------------------
  // Modifier groups: the questions an item asks
  // ------------------------------------------------------------------

  it('creates a modifier group with its limits and writes its audit line', async () => {
    const response = await api(app)
      .post(MODIFIER_GROUPS_URL)
      .set('Cookie', managerCookie)
      .send({ name: Extras, minSelections: 1, maxSelections: 3, sortOrder: 2 })
      .expect(201);

    expect(response.body).toMatchObject({
      id: expect.any(String),
      name: Extras,
      minSelections: 1,
      maxSelections: 3,
      sortOrder: 2,
      archivedAt: null,
      options: [],
    });

    const lines = await auditLinesOf(response.body.id);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toEqual({
      action: 'catalog.modifier_group_created',
      diff: {
        after: {
          name: Extras,
          minSelections: 1,
          maxSelections: 3,
          sortOrder: 2,
          archivedAt: null,
          options: [],
        },
      },
    });
  });

  it('refuses contradictory limits at create, at whole update, and against the stored end', async () => {
    const refused = await api(app)
      .post(MODIFIER_GROUPS_URL)
      .set('Cookie', managerCookie)
      .send({ name: Cooking, minSelections: 3, maxSelections: 1 })
      .expect(400);
    expect(refused.body.error.code).toBe('validation.failed');

    const group = await api(app)
      .post(MODIFIER_GROUPS_URL)
      .set('Cookie', managerCookie)
      .send({ name: Cooking, maxSelections: 2 })
      .expect(201);

    // Raising the low end above the stored high end is the same contradiction.
    const raise = await api(app)
      .patch(`${MODIFIER_GROUPS_URL}/${group.body.id}`)
      .set('Cookie', managerCookie)
      .send({ minSelections: 3 })
      .expect(400);
    expect(raise.body.error.code).toBe('validation.failed');

    // And so is lowering the high end below the stored low end.
    const lower = await api(app)
      .patch(`${MODIFIER_GROUPS_URL}/${group.body.id}`)
      .set('Cookie', managerCookie)
      .send({ minSelections: 2, maxSelections: 1 })
      .expect(400);
    expect(lower.body.error.code).toBe('validation.failed');

    // The group itself is untouched by the refusals.
    const [row] = await db
      .select({ minSelections: modifierGroups.minSelections })
      .from(modifierGroups)
      .where(eq(modifierGroups.id, group.body.id));
    expect(row?.minSelections).toBe(0);
  });

  it('archives a group, hides it from the default list, and restores it', async () => {
    const created = await api(app)
      .post(MODIFIER_GROUPS_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'مجموعة قديمة' } })
      .expect(201);

    const archived = await api(app)
      .patch(`${MODIFIER_GROUPS_URL}/${created.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: true })
      .expect(200);
    expect(archived.body.archivedAt).not.toBeNull();

    const activeList = await api(app)
      .get(MODIFIER_GROUPS_URL)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(activeList.body.map((row: { id: string }) => row.id)).not.toContain(
      created.body.id,
    );

    const fullList = await api(app)
      .get(`${MODIFIER_GROUPS_URL}?includeArchived=true`)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(fullList.body.map((row: { id: string }) => row.id)).toContain(
      created.body.id,
    );

    await api(app)
      .patch(`${MODIFIER_GROUPS_URL}/${created.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: false })
      .expect(200);

    const lines = await auditLinesOf(created.body.id);
    expect(lines.map((line) => line.action)).toEqual([
      'catalog.modifier_group_created',
      'catalog.modifier_group_updated',
      'catalog.modifier_group_updated',
    ]);
  });

  // ------------------------------------------------------------------
  // Modifier options: the answers, their price and their station
  // ------------------------------------------------------------------

  it('adds an option with an extra price and a kitchen station, and writes its audit line', async () => {
    const refs = await seedReferences();
    const group = await api(app)
      .post(MODIFIER_GROUPS_URL)
      .set('Cookie', managerCookie)
      .send({ name: Extras })
      .expect(201);

    const response = await api(app)
      .post(MODIFIER_OPTIONS_URL)
      .set('Cookie', managerCookie)
      .send({
        modifierGroupId: group.body.id,
        name: Cheese,
        priceDelta: 500,
        stationId: refs.stationId,
      })
      .expect(201);

    expect(response.body).toMatchObject({
      id: expect.any(String),
      modifierGroupId: group.body.id,
      name: Cheese,
      priceDelta: 500,
      stationId: refs.stationId,
      isDefault: false,
      archivedAt: null,
    });

    // A price may be negative: "without salad" that costs less is a promise.
    const negative = await api(app)
      .post(MODIFIER_OPTIONS_URL)
      .set('Cookie', managerCookie)
      .send({
        modifierGroupId: group.body.id,
        name: WithoutSalad,
        priceDelta: -300,
      })
      .expect(201);
    expect(negative.body.priceDelta).toBe(-300);

    const lines = await auditLinesOf(response.body.id);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toEqual({
      action: 'catalog.modifier_option_created',
      diff: {
        after: {
          modifierGroupId: group.body.id,
          name: Cheese,
          priceDelta: 500,
          stationId: refs.stationId,
          isDefault: false,
          sortOrder: 0,
          archivedAt: null,
        },
      },
    });
  });

  it('refuses an option of a missing or archived group, and a missing or archived station', async () => {
    const refs = await seedReferences();
    const deadGroup = await api(app)
      .post(MODIFIER_GROUPS_URL)
      .set('Cookie', managerCookie)
      .send({ name: Extras })
      .expect(201);
    await api(app)
      .patch(`${MODIFIER_GROUPS_URL}/${deadGroup.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: true })
      .expect(200);

    // The group of the write is judged before any station it carries.
    const noGroup = await api(app)
      .post(MODIFIER_OPTIONS_URL)
      .set('Cookie', managerCookie)
      .send({ modifierGroupId: uuidv7(), name: Cheese })
      .expect(404);
    expect(noGroup.body.error.code).toBe('catalog.not_found');

    const deadGroupAnswer = await api(app)
      .post(MODIFIER_OPTIONS_URL)
      .set('Cookie', managerCookie)
      .send({ modifierGroupId: deadGroup.body.id, name: Cheese })
      .expect(409);
    expect(deadGroupAnswer.body.error.code).toBe('catalog.archived');

    // On an active group, the station the answer points at is judged too.
    const group = await api(app)
      .post(MODIFIER_GROUPS_URL)
      .set('Cookie', managerCookie)
      .send({ name: Cooking })
      .expect(201);
    const noStation = await api(app)
      .post(MODIFIER_OPTIONS_URL)
      .set('Cookie', managerCookie)
      .send({
        modifierGroupId: group.body.id,
        name: Cheese,
        stationId: uuidv7(),
      })
      .expect(404);
    expect(noStation.body.error.code).toBe('catalog.not_found');

    await api(app)
      .patch(`${STATIONS_URL}/${refs.stationId}`)
      .set('Cookie', managerCookie)
      .send({ archived: true })
      .expect(200);
    const deadStation = await api(app)
      .post(MODIFIER_OPTIONS_URL)
      .set('Cookie', managerCookie)
      .send({
        modifierGroupId: group.body.id,
        name: Cheese,
        stationId: refs.stationId,
      })
      .expect(409);
    expect(deadStation.body.error.code).toBe('catalog.archived');
  });

  it('keeps one pre-selected answer per group when a second claims the default', async () => {
    const group = await api(app)
      .post(MODIFIER_GROUPS_URL)
      .set('Cookie', managerCookie)
      .send({ name: Cooking })
      .expect(201);

    const first = await api(app)
      .post(MODIFIER_OPTIONS_URL)
      .set('Cookie', managerCookie)
      .send({ modifierGroupId: group.body.id, name: Cheese, isDefault: true })
      .expect(201);

    const second = await api(app)
      .post(MODIFIER_OPTIONS_URL)
      .set('Cookie', managerCookie)
      .send({
        modifierGroupId: group.body.id,
        name: { ar: 'الدجنبة' },
        isDefault: true,
      })
      .expect(201);

    const rows = await db
      .select({ id: modifierOptions.id, isDefault: modifierOptions.isDefault })
      .from(modifierOptions)
      .where(
        and(
          eq(modifierOptions.modifierGroupId, group.body.id),
          eq(modifierOptions.isDefault, true),
        ),
      );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(second.body.id);

    const [firstRow] = await db
      .select({ isDefault: modifierOptions.isDefault })
      .from(modifierOptions)
      .where(eq(modifierOptions.id, first.body.id));
    expect(firstRow?.isDefault).toBe(false);
  });

  it('refuses to restore an archived default while another answer holds the pre-selection', async () => {
    const group = await api(app)
      .post(MODIFIER_GROUPS_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'الصلصات' } })
      .expect(201);

    const first = await api(app)
      .post(MODIFIER_OPTIONS_URL)
      .set('Cookie', managerCookie)
      .send({
        modifierGroupId: group.body.id,
        name: { ar: 'الحارة' },
        isDefault: true,
      })
      .expect(201);
    await api(app)
      .patch(`${MODIFIER_OPTIONS_URL}/${first.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: true })
      .expect(200);

    await api(app)
      .post(MODIFIER_OPTIONS_URL)
      .set('Cookie', managerCookie)
      .send({
        modifierGroupId: group.body.id,
        name: { ar: 'الخفيفة' },
        isDefault: true,
      })
      .expect(201);

    const refused = await api(app)
      .patch(`${MODIFIER_OPTIONS_URL}/${first.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: false })
      .expect(409);
    expect(refused.body.error.code).toBe('catalog.default_exists');

    // Restoring without the claim works.
    await api(app)
      .patch(`${MODIFIER_OPTIONS_URL}/${first.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: false, isDefault: false })
      .expect(200);
  });

  it('answers an option PATCH with the change, and an audit line that carries before and after', async () => {
    const group = await api(app)
      .post(MODIFIER_GROUPS_URL)
      .set('Cookie', managerCookie)
      .send({ name: Extras })
      .expect(201);
    const created = await api(app)
      .post(MODIFIER_OPTIONS_URL)
      .set('Cookie', managerCookie)
      .send({ modifierGroupId: group.body.id, name: Cheese, priceDelta: 500 })
      .expect(201);

    const response = await api(app)
      .patch(`${MODIFIER_OPTIONS_URL}/${created.body.id}`)
      .set('Cookie', managerCookie)
      .send({ priceDelta: 700 })
      .expect(200);
    expect(response.body).toMatchObject({
      id: created.body.id,
      priceDelta: 700,
    });

    const lines = await auditLinesOf(created.body.id);
    expect(lines).toHaveLength(2);
    expect(lines[1]?.action).toBe('catalog.modifier_option_updated');
    expect(lines[1]?.diff).toEqual({
      before: { priceDelta: 500, archivedAt: null },
      after: { priceDelta: 700, archivedAt: null },
    });
  });

  // ------------------------------------------------------------------
  // Attaching groups to an item
  // ------------------------------------------------------------------

  it('attaches groups to an item in one PATCH, with the old and new order in its audit line', async () => {
    const refs = await seedReferences();
    const itemId = await createSimpleItem(refs, Sandwich, 2500);
    const cooking = await api(app)
      .post(MODIFIER_GROUPS_URL)
      .set('Cookie', managerCookie)
      .send({ name: Cooking })
      .expect(201);
    const extras = await api(app)
      .post(MODIFIER_GROUPS_URL)
      .set('Cookie', managerCookie)
      .send({ name: Extras })
      .expect(201);

    const response = await api(app)
      .patch(`${ITEMS_URL}/${itemId}`)
      .set('Cookie', managerCookie)
      .send({
        modifierGroups: [
          { modifierGroupId: cooking.body.id, sortOrder: 1 },
          { modifierGroupId: extras.body.id, sortOrder: 0 },
        ],
      })
      .expect(200);

    expect(response.body.modifierGroups).toEqual([
      { modifierGroupId: extras.body.id, sortOrder: 0 },
      { modifierGroupId: cooking.body.id, sortOrder: 1 },
    ]);

    const links = await db
      .select({ modifierGroupId: itemModifierGroups.modifierGroupId })
      .from(itemModifierGroups)
      .where(eq(itemModifierGroups.itemId, itemId));
    expect(links).toHaveLength(2);

    const lines = await auditLinesOf(itemId);
    expect(lines).toHaveLength(2);
    expect(lines[1]?.action).toBe('catalog.item_updated');
    expect(lines[1]?.diff).toEqual({
      before: { modifierGroups: [], archivedAt: null },
      after: {
        modifierGroups: [
          { modifierGroupId: extras.body.id, sortOrder: 0 },
          { modifierGroupId: cooking.body.id, sortOrder: 1 },
        ],
        archivedAt: null,
      },
    });
  });

  it('refuses attaching the same group twice, and a missing or archived group', async () => {
    const refs = await seedReferences();
    const itemId = await createSimpleItem(refs, Sandwich, 2500);
    const group = await api(app)
      .post(MODIFIER_GROUPS_URL)
      .set('Cookie', managerCookie)
      .send({ name: Extras })
      .expect(201);

    const duplicate = await api(app)
      .patch(`${ITEMS_URL}/${itemId}`)
      .set('Cookie', managerCookie)
      .send({
        modifierGroups: [
          { modifierGroupId: group.body.id },
          { modifierGroupId: group.body.id, sortOrder: 1 },
        ],
      })
      .expect(409);
    expect(duplicate.body.error.code).toBe('catalog.already_attached');

    const missing = await api(app)
      .patch(`${ITEMS_URL}/${itemId}`)
      .set('Cookie', managerCookie)
      .send({ modifierGroups: [{ modifierGroupId: uuidv7() }] })
      .expect(404);
    expect(missing.body.error.code).toBe('catalog.not_found');

    await api(app)
      .patch(`${MODIFIER_GROUPS_URL}/${group.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: true })
      .expect(200);
    const archived = await api(app)
      .patch(`${ITEMS_URL}/${itemId}`)
      .set('Cookie', managerCookie)
      .send({ modifierGroups: [{ modifierGroupId: group.body.id }] })
      .expect(409);
    expect(archived.body.error.code).toBe('catalog.archived');

    // Nothing was attached by the refusals.
    const links = await db
      .select({ modifierGroupId: itemModifierGroups.modifierGroupId })
      .from(itemModifierGroups)
      .where(eq(itemModifierGroups.itemId, itemId));
    expect(links).toHaveLength(0);
  });

  it('replaces the whole list, so omitting a group detaches it', async () => {
    const refs = await seedReferences();
    const itemId = await createSimpleItem(refs, Sandwich, 2500);
    const extras = await api(app)
      .post(MODIFIER_GROUPS_URL)
      .set('Cookie', managerCookie)
      .send({ name: Extras })
      .expect(201);
    const cooking = await api(app)
      .post(MODIFIER_GROUPS_URL)
      .set('Cookie', managerCookie)
      .send({ name: Cooking })
      .expect(201);

    await api(app)
      .patch(`${ITEMS_URL}/${itemId}`)
      .set('Cookie', managerCookie)
      .send({
        modifierGroups: [
          { modifierGroupId: extras.body.id },
          { modifierGroupId: cooking.body.id },
        ],
      })
      .expect(200);

    const response = await api(app)
      .patch(`${ITEMS_URL}/${itemId}`)
      .set('Cookie', managerCookie)
      .send({
        modifierGroups: [{ modifierGroupId: cooking.body.id, sortOrder: 0 }],
      })
      .expect(200);
    expect(response.body.modifierGroups).toEqual([
      { modifierGroupId: cooking.body.id, sortOrder: 0 },
    ]);

    const links = await db
      .select({ modifierGroupId: itemModifierGroups.modifierGroupId })
      .from(itemModifierGroups)
      .where(eq(itemModifierGroups.itemId, itemId));
    expect(links.map((link) => link.modifierGroupId)).toEqual([
      cooking.body.id,
    ]);
  });

  // ------------------------------------------------------------------
  // Combos: the groups of choices of one meal
  // ------------------------------------------------------------------

  it('builds a meal: choices, an upgrade price and a default, and writes its audit line', async () => {
    const refs = await seedReferences();
    const comboId = await createComboItem(refs, MealDeal, 4500);
    const friesId = await createSimpleItem(refs, Fries, 0);
    const waterId = await createSimpleItem(refs, Water, 0);

    const response = await api(app)
      .post(COMBOS_URL)
      .set('Cookie', managerCookie)
      .send({
        comboItemId: comboId,
        name: ChooseSide,
        minSelections: 1,
        maxSelections: 1,
        sortOrder: 1,
        items: [
          { itemId: friesId, priceDelta: 0, isDefault: true },
          { itemId: waterId, priceDelta: 700 },
        ],
      })
      .expect(201);

    expect(response.body).toMatchObject({
      id: expect.any(String),
      comboItemId: comboId,
      name: ChooseSide,
      minSelections: 1,
      maxSelections: 1,
      archivedAt: null,
    });
    expect(response.body.items).toEqual([
      {
        itemId: friesId,
        priceDelta: 0,
        isDefault: true,
        sortOrder: 0,
        item: {
          id: friesId,
          name: Fries,
          price: 0,
          isAvailable: true,
          archivedAt: null,
        },
      },
      {
        itemId: waterId,
        priceDelta: 700,
        isDefault: false,
        sortOrder: 0,
        item: {
          id: waterId,
          name: Water,
          price: 0,
          isAvailable: true,
          archivedAt: null,
        },
      },
    ]);

    const lines = await auditLinesOf(response.body.id);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toEqual({
      action: 'catalog.combo_group_created',
      diff: {
        after: {
          comboItemId: comboId,
          name: ChooseSide,
          minSelections: 1,
          maxSelections: 1,
          sortOrder: 1,
          archivedAt: null,
          items: [
            { itemId: friesId, priceDelta: 0, isDefault: true, sortOrder: 0 },
            {
              itemId: waterId,
              priceDelta: 700,
              isDefault: false,
              sortOrder: 0,
            },
          ],
        },
      },
    });
  });

  it('refuses combo structure on a simple item', async () => {
    const refs = await seedReferences();
    const simpleId = await createSimpleItem(refs, Sandwich, 2500);

    const response = await api(app)
      .post(COMBOS_URL)
      .set('Cookie', managerCookie)
      .send({ comboItemId: simpleId, name: ChooseSide })
      .expect(409);
    expect(response.body.error.code).toBe('catalog.combo_expected');
  });

  it('refuses a meal among the choices — itself or another combo — so no cycle can form', async () => {
    const refs = await seedReferences();
    const comboId = await createComboItem(refs, MealDeal, 4500);
    const otherComboId = await createComboItem(refs, AnotherMeal, 5000);
    const friesId = await createSimpleItem(refs, Fries, 0);

    const itself = await api(app)
      .post(COMBOS_URL)
      .set('Cookie', managerCookie)
      .send({
        comboItemId: comboId,
        name: ChooseSide,
        items: [{ itemId: comboId }],
      })
      .expect(409);
    expect(itself.body.error.code).toBe('catalog.combo_cycle');

    // Another meal is refused the same way: a meal can never enter the choice
    // tree, so no chain of choices can loop back to the combo that holds it.
    const other = await api(app)
      .post(COMBOS_URL)
      .set('Cookie', managerCookie)
      .send({
        comboItemId: comboId,
        name: ChooseSide,
        items: [{ itemId: otherComboId }],
      })
      .expect(409);
    expect(other.body.error.code).toBe('catalog.combo_cycle');

    // The simple side still goes through, so the refusal was about the kind.
    await api(app)
      .post(COMBOS_URL)
      .set('Cookie', managerCookie)
      .send({
        comboItemId: comboId,
        name: ChooseSide,
        items: [{ itemId: friesId }],
      })
      .expect(201);
  });

  it('refuses a missing, an archived or a duplicate choice', async () => {
    const refs = await seedReferences();
    const comboId = await createComboItem(refs, MealDeal, 4500);
    const friesId = await createSimpleItem(refs, Fries, 0);

    const missing = await api(app)
      .post(COMBOS_URL)
      .set('Cookie', managerCookie)
      .send({
        comboItemId: comboId,
        name: ChooseSide,
        items: [{ itemId: uuidv7() }],
      })
      .expect(404);
    expect(missing.body.error.code).toBe('catalog.not_found');

    await api(app)
      .patch(`${ITEMS_URL}/${friesId}`)
      .set('Cookie', managerCookie)
      .send({ archived: true })
      .expect(200);
    const archived = await api(app)
      .post(COMBOS_URL)
      .set('Cookie', managerCookie)
      .send({
        comboItemId: comboId,
        name: ChooseSide,
        items: [{ itemId: friesId }],
      })
      .expect(409);
    expect(archived.body.error.code).toBe('catalog.archived');

    const duplicate = await api(app)
      .post(COMBOS_URL)
      .set('Cookie', managerCookie)
      .send({
        comboItemId: comboId,
        name: ChooseSide,
        items: [{ itemId: friesId }, { itemId: friesId, priceDelta: 100 }],
      })
      .expect(409);
    expect(duplicate.body.error.code).toBe('catalog.already_attached');
  });

  it('answers a combo PATCH with the change, the default it moved, and the limits it guards', async () => {
    const refs = await seedReferences();
    const comboId = await createComboItem(refs, MealDeal, 4500);
    const friesId = await createSimpleItem(refs, Fries, 0);
    const waterId = await createSimpleItem(refs, Water, 0);
    const group = await api(app)
      .post(COMBOS_URL)
      .set('Cookie', managerCookie)
      .send({
        comboItemId: comboId,
        name: ChooseSide,
        maxSelections: 2,
        items: [{ itemId: friesId, isDefault: true }],
      })
      .expect(201);

    // Raising the low end above the stored high end is refused.
    const raise = await api(app)
      .patch(`${COMBOS_URL}/${group.body.id}`)
      .set('Cookie', managerCookie)
      .send({ minSelections: 3 })
      .expect(400);
    expect(raise.body.error.code).toBe('validation.failed');

    // Replacing the choices moves the default: the water arrives pre-selected.
    const response = await api(app)
      .patch(`${COMBOS_URL}/${group.body.id}`)
      .set('Cookie', managerCookie)
      .send({
        name: { ar: ChooseSide.ar, fr: 'Choisissez une boisson' },
        items: [{ itemId: waterId, priceDelta: 700, isDefault: true }],
      })
      .expect(200);
    expect(response.body).toMatchObject({
      name: { ar: ChooseSide.ar, fr: 'Choisissez une boisson' },
      minSelections: 1,
      maxSelections: 2,
    });
    expect(response.body.items).toHaveLength(1);
    expect(response.body.items[0]).toMatchObject({
      itemId: waterId,
      isDefault: true,
      priceDelta: 700,
    });

    const defaults = await db
      .select({ itemId: comboGroupItems.itemId })
      .from(comboGroupItems)
      .where(
        and(
          eq(comboGroupItems.comboGroupId, group.body.id),
          eq(comboGroupItems.isDefault, true),
        ),
      );
    expect(defaults.map((row) => row.itemId)).toEqual([waterId]);

    const lines = await auditLinesOf(group.body.id);
    expect(lines).toHaveLength(2);
    expect(lines[1]?.action).toBe('catalog.combo_group_updated');
    expect(lines[1]?.diff).toEqual({
      before: {
        name: ChooseSide,
        items: [
          { itemId: friesId, priceDelta: 0, isDefault: true, sortOrder: 0 },
        ],
        archivedAt: null,
      },
      after: {
        name: { ar: ChooseSide.ar, fr: 'Choisissez une boisson' },
        items: [
          { itemId: waterId, priceDelta: 700, isDefault: true, sortOrder: 0 },
        ],
        archivedAt: null,
      },
    });

    // Archiving hides the group from the default list; restoring brings it back.
    await api(app)
      .patch(`${COMBOS_URL}/${group.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: true })
      .expect(200);
    const activeList = await api(app)
      .get(COMBOS_URL)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(activeList.body.map((row: { id: string }) => row.id)).not.toContain(
      group.body.id,
    );
    const fullList = await api(app)
      .get(`${COMBOS_URL}?includeArchived=true`)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(fullList.body.map((row: { id: string }) => row.id)).toContain(
      group.body.id,
    );
  });

  // ------------------------------------------------------------------
  // Isolation: the branch and the tenant the caller belongs to
  // ------------------------------------------------------------------

  it('scopes the lists and the patches to the caller branch, and the list to the caller tenant', async () => {
    // A second branch of the same tenant, and a manager who works there.
    const otherBranchId = uuidv7();
    await db.insert(branches).values({
      id: otherBranchId,
      tenantId: fixtures.tenantId,
      name: 'الفرع الثاني',
      code: 'A2',
    });
    const otherManagerId = uuidv7();
    const otherPin = '9911';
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

    const mine = await api(app)
      .post(MODIFIER_GROUPS_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'مجموعة الفرع الأول' } })
      .expect(201);

    const theirGroups = await api(app)
      .get(MODIFIER_GROUPS_URL)
      .set('Cookie', otherCookie)
      .expect(200);
    expect(theirGroups.body).toHaveLength(0);
    const theirCombos = await api(app)
      .get(COMBOS_URL)
      .set('Cookie', otherCookie)
      .expect(200);
    expect(theirCombos.body).toHaveLength(0);

    const stolen = await api(app)
      .patch(`${MODIFIER_GROUPS_URL}/${mine.body.id}`)
      .set('Cookie', otherCookie)
      .send({ sortOrder: 9 })
      .expect(404);
    expect(stolen.body.error.code).toBe('catalog.not_found');

    // A group of another tenant is equally invisible: it is written straight
    // into the store, because its tenant could not sign in here at all.
    const otherTenantId = uuidv7();
    const otherTenantBranchId = uuidv7();
    await db
      .insert(tenants)
      .values({ id: otherTenantId, name: 'مطعم آخر تماماً' });
    await db.insert(branches).values({
      id: otherTenantBranchId,
      tenantId: otherTenantId,
      name: 'فرع آخر',
      code: 'Z9',
    });
    await db.insert(modifierGroups).values({
      id: uuidv7(),
      tenantId: otherTenantId,
      branchId: otherTenantBranchId,
      name: { ar: 'مجموعة المستأجر الآخر' },
    });

    const list = await api(app)
      .get(MODIFIER_GROUPS_URL)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(
      list.body.filter(
        (row: { name: { ar: string } }) =>
          row.name.ar === 'مجموعة المستأجر الآخر',
      ),
    ).toHaveLength(0);

    // The first branch's group is untouched by the 404.
    const [row] = await db
      .select({ sortOrder: modifierGroups.sortOrder })
      .from(modifierGroups)
      .where(eq(modifierGroups.id, mine.body.id));
    expect(row?.sortOrder).toBe(0);
  });

  // Sanity the later milestones lean on: a tax rate seeded above is visible
  // in the list the editor reads, so the seeds of this file stayed valid.
  it('keeps the reference seeds the editor reads', async () => {
    const refs = await seedReferences();
    const rates = await api(app)
      .get(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(rates.body.map((row: { id: string }) => row.id)).toContain(
      refs.taxRateId,
    );
    const stations = await api(app)
      .get(STATIONS_URL)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(stations.body.map((row: { id: string }) => row.id)).toContain(
      refs.stationId,
    );
  });
});
