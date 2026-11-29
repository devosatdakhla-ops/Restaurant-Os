import type { INestApplication } from '@nestjs/common';
import {
  auditLogs,
  branches,
  categories,
  type Db,
  items,
  roles,
  taxRates,
  tenants,
  userRoles,
  users,
} from '@ros/db';
import { BUILT_IN_ROLE_KEYS } from '@ros/shared/permissions';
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
  OWNER_EMAIL,
  OWNER_PASSWORD,
  ROLE_PINS,
  seedAuthFixtures,
} from './helpers/auth-fixtures.js';
import { closeTestApp, createTestApp } from './helpers/create-test-app.js';

const TAX_RATES_URL = '/api/v1/tax-rates';
const STATIONS_URL = '/api/v1/stations';
const CATEGORIES_URL = '/api/v1/categories';

const Vat20 = { ar: 'ضريبة عامة', fr: 'TVA 20%' } as const;
const Grill = { ar: 'المش grill', fr: 'Grill' } as const;
const Sandwiches = { ar: 'السندويشات', fr: 'Sandwiches' } as const;

/**
 * The catalog management API (M1-2): tax rates, stations and categories, the
 * read/write split of `catalog.read` against `catalog.write`, basis-point
 * rates between 0 and 100 %, archiving instead of deleting, and one audit
 * line per write.
 */
describe('the catalog API: tax rates, stations and categories', () => {
  let app: INestApplication | undefined;
  let db: Db;
  let fixtures: AuthFixtures;
  let ownerCookie: string;
  let managerCookie: string;
  let cashierCookie: string;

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

  /** The audit lines of one catalog entity, oldest first. */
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

  // ------------------------------------------------------------------
  // Permissions: the read/write split the plan draws for the catalog
  // ------------------------------------------------------------------

  it('refuses an unauthenticated read with the one error shape', async () => {
    const response = await api(app).get(TAX_RATES_URL).expect(401);

    expect(response.body.error.code).toBe('auth.unauthenticated');
  });

  it('lets the cashier read the catalog but never write it', async () => {
    await api(app).get(TAX_RATES_URL).set('Cookie', cashierCookie).expect(200);
    await api(app).get(STATIONS_URL).set('Cookie', cashierCookie).expect(200);
    await api(app).get(CATEGORIES_URL).set('Cookie', cashierCookie).expect(200);

    const response = await api(app)
      .post(TAX_RATES_URL)
      .set('Cookie', cashierCookie)
      .send({ name: Vat20, rateBp: 2000 })
      .expect(403);

    expect(response.body.error.code).toBe('http.forbidden');
  });

  it('denies the kitchen a write with the same permission key', async () => {
    await api(app)
      .post(CATEGORIES_URL)
      .set('Cookie', await signInByPin(ROLE_PINS.kitchen))
      .send({ name: Sandwiches })
      .expect(403);
  });

  it('answers the owner, who holds every key, like any other writer', async () => {
    await api(app)
      .post(STATIONS_URL)
      .set('Cookie', ownerCookie)
      .send({ name: Grill })
      .expect(201);
  });

  // ------------------------------------------------------------------
  // Tax rates
  // ------------------------------------------------------------------

  it('creates a tax rate in basis points and writes its audit line', async () => {
    const response = await api(app)
      .post(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .send({ name: Vat20, rateBp: 2000, isDefault: true })
      .expect(201);

    expect(response.body).toMatchObject({
      id: expect.any(String),
      name: Vat20,
      rateBp: 2000,
      isDefault: true,
      archivedAt: null,
    });

    const lines = await auditLinesOf(response.body.id);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toEqual({
      action: 'catalog.tax_rate_created',
      diff: {
        after: { name: Vat20, rateBp: 2000, isDefault: true, archivedAt: null },
      },
    });
  });

  it('accepts the two ends of the range: 0 and 100 %', async () => {
    await api(app)
      .post(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'بلا ضريبة' }, rateBp: 0 })
      .expect(201);

    await api(app)
      .post(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'الحد الأعلى' }, rateBp: 10000 })
      .expect(201);
  });

  it('rejects a rate outside 0-10000, and a name without Arabic, before the database', async () => {
    const above = await api(app)
      .post(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'أعلى من المئة' }, rateBp: 10001 })
      .expect(400);
    expect(above.body.error.code).toBe('validation.failed');

    const below = await api(app)
      .post(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'سالب' }, rateBp: -1 })
      .expect(400);
    expect(below.body.error.code).toBe('validation.failed');

    const noArabic = await api(app)
      .post(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { fr: 'TVA' }, rateBp: 1000 })
      .expect(400);
    expect(noArabic.body.error.code).toBe('validation.failed');

    const emptyArabic = await api(app)
      .post(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: '   ' }, rateBp: 1000 })
      .expect(400);
    expect(emptyArabic.body.error.code).toBe('validation.failed');

    // The bodies are strict: an unknown field is a typo the route refuses.
    const extraField = await api(app)
      .post(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .send({ name: Vat20, rateBp: 1000, percent: 10 })
      .expect(400);
    expect(extraField.body.error.code).toBe('validation.failed');
  });

  it('keeps one active default per branch when a second rate claims it', async () => {
    // The first default came from the create test above; a second claim must
    // clear it, and the database must never hold two active defaults.
    const second = await api(app)
      .post(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'ضريبة الخدمة' }, rateBp: 1000, isDefault: true })
      .expect(201);

    const rows = await db
      .select({ id: taxRates.id, isDefault: taxRates.isDefault })
      .from(taxRates)
      .where(
        and(
          eq(taxRates.isDefault, true),
          eq(taxRates.branchId, fixtures.branchId),
        ),
      );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(second.body.id);
  });

  it('answers a PATCH with the change, and an audit line that carries before and after', async () => {
    const created = await api(app)
      .post(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'السوق' }, rateBp: 500 })
      .expect(201);

    const response = await api(app)
      .patch(`${TAX_RATES_URL}/${created.body.id}`)
      .set('Cookie', managerCookie)
      .send({ rateBp: 700 })
      .expect(200);

    expect(response.body).toMatchObject({ id: created.body.id, rateBp: 700 });

    const lines = await auditLinesOf(created.body.id);
    expect(lines).toHaveLength(2);
    expect(lines[1]?.action).toBe('catalog.tax_rate_updated');
    expect(lines[1]?.diff).toEqual({
      before: { rateBp: 500, archivedAt: null },
      after: { rateBp: 700, archivedAt: null },
    });
  });

  it('rejects a malformed id with the validation code, and a foreign one with not_found', async () => {
    const malformed = await api(app)
      .patch(`${TAX_RATES_URL}/not-a-uuid`)
      .set('Cookie', managerCookie)
      .send({ rateBp: 100 })
      .expect(400);
    expect(malformed.body.error.code).toBe('validation.failed');

    const missing = await api(app)
      .patch(`${TAX_RATES_URL}/${uuidv7()}`)
      .set('Cookie', managerCookie)
      .send({ rateBp: 100 })
      .expect(404);
    expect(missing.body.error.code).toBe('catalog.not_found');
  });

  it('archives instead of deleting, hides the archived from the default list, and restores', async () => {
    const created = await api(app)
      .post(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'ضريبة قديمة' }, rateBp: 300 })
      .expect(201);

    const archived = await api(app)
      .patch(`${TAX_RATES_URL}/${created.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: true })
      .expect(200);

    expect(archived.body.archivedAt).not.toBeNull();

    // The row still exists: an order will keep pointing at it.
    const rows = await db
      .select({ id: taxRates.id })
      .from(taxRates)
      .where(eq(taxRates.id, created.body.id));
    expect(rows).toHaveLength(1);

    const activeList = await api(app)
      .get(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(activeList.body.map((row: { id: string }) => row.id)).not.toContain(
      created.body.id,
    );

    const fullList = await api(app)
      .get(`${TAX_RATES_URL}?includeArchived=true`)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(fullList.body.map((row: { id: string }) => row.id)).toContain(
      created.body.id,
    );

    // A wrong query value is refused like a wrong body would be.
    await api(app)
      .get(`${TAX_RATES_URL}?includeArchived=maybe`)
      .set('Cookie', managerCookie)
      .expect(400);

    // Restoring brings it back to the active list.
    await api(app)
      .patch(`${TAX_RATES_URL}/${created.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: false })
      .expect(200);
    const restoredList = await api(app)
      .get(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(restoredList.body.map((row: { id: string }) => row.id)).toContain(
      created.body.id,
    );
  });

  it('refuses to restore a second default while another rate holds it', async () => {
    // The rate was archived while holding the default; the default moved on.
    const created = await api(app)
      .post(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'الافتراضي القديم' }, rateBp: 800, isDefault: true })
      .expect(201);
    await api(app)
      .patch(`${TAX_RATES_URL}/${created.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: true })
      .expect(200);
    await api(app)
      .post(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'الافتراضي الجديد' }, rateBp: 900, isDefault: true })
      .expect(201);

    const refused = await api(app)
      .patch(`${TAX_RATES_URL}/${created.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: false })
      .expect(409);
    expect(refused.body.error.code).toBe('catalog.default_exists');

    // Restoring without the claim works.
    await api(app)
      .patch(`${TAX_RATES_URL}/${created.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: false, isDefault: false })
      .expect(200);
  });

  it('scopes the list and the patch to the caller branch, and the list to the caller tenant', async () => {
    // A second branch of the same tenant, and a manager who works there.
    // Catalog is per branch: what the first branch manages is not the second
    // branch's to read or to change.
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
      .post(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'ضريبة الفرع الأول' }, rateBp: 100 })
      .expect(201);

    const theirList = await api(app)
      .get(TAX_RATES_URL)
      .set('Cookie', otherCookie)
      .expect(200);
    expect(theirList.body).toHaveLength(0);

    const stolen = await api(app)
      .patch(`${TAX_RATES_URL}/${mine.body.id}`)
      .set('Cookie', otherCookie)
      .send({ rateBp: 9900 })
      .expect(404);
    expect(stolen.body.error.code).toBe('catalog.not_found');

    // A row of another tenant is equally invisible: it is written straight
    // into the store, because its tenant could not sign in here at all — the
    // server serves exactly one restaurant (plan §5.2).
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
    await db.insert(taxRates).values({
      id: uuidv7(),
      tenantId: otherTenantId,
      branchId: otherTenantBranchId,
      name: { ar: 'ضريبة المستأجر الآخر' },
      rateBp: 5000,
    });

    const list = await api(app)
      .get(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(
      list.body.map((row: { rateBp: number }) => row.rateBp),
    ).not.toContain(5000);

    // The row is untouched: the 404 was not a polite name for a write.
    const [row] = await db
      .select({ rateBp: taxRates.rateBp })
      .from(taxRates)
      .where(eq(taxRates.id, mine.body.id));
    expect(row?.rateBp).toBe(100);
  });

  // ------------------------------------------------------------------
  // Stations
  // ------------------------------------------------------------------

  it('creates stations, orders them by sortOrder, and archives like the rest', async () => {
    const dessert = await api(app)
      .post(STATIONS_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'الحلويات', fr: 'Desserts' }, sortOrder: 2 })
      .expect(201);
    await api(app)
      .post(STATIONS_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'المشروبات' }, sortOrder: 1 })
      .expect(201);

    const list = await api(app)
      .get(STATIONS_URL)
      .set('Cookie', managerCookie)
      .expect(200);
    const orders = list.body
      .filter((row: { name: { ar: string } }) => row.name.ar !== Grill.ar)
      .map((row: { sortOrder: number }) => row.sortOrder);
    expect(orders).toEqual([1, 2]);

    const renamed = await api(app)
      .patch(`${STATIONS_URL}/${dessert.body.id}`)
      .set('Cookie', managerCookie)
      .send({ sortOrder: 3 })
      .expect(200);
    expect(renamed.body).toMatchObject({ sortOrder: 3, archivedAt: null });

    await api(app)
      .patch(`${STATIONS_URL}/${dessert.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: true })
      .expect(200);
    const afterArchive = await api(app)
      .get(STATIONS_URL)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(
      afterArchive.body.map((row: { id: string }) => row.id),
    ).not.toContain(dessert.body.id);

    // Every write of the station left its line: create, update, archive.
    const lines = await auditLinesOf(dessert.body.id);
    expect(lines.map((line) => line.action)).toEqual([
      'catalog.station_created',
      'catalog.station_updated',
      'catalog.station_updated',
    ]);
  });

  // ------------------------------------------------------------------
  // Categories
  // ------------------------------------------------------------------

  it('creates categories and refuses a second active one with the same Arabic name', async () => {
    const created = await api(app)
      .post(CATEGORIES_URL)
      .set('Cookie', managerCookie)
      .send({ name: Sandwiches, sortOrder: 1 })
      .expect(201);

    const twin = await api(app)
      .post(CATEGORIES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: Sandwiches.ar, fr: 'Autre' } })
      .expect(409);
    expect(twin.body.error.code).toBe('catalog.name_taken');

    // Renaming into the same collision is refused with the same code.
    const other = await api(app)
      .post(CATEGORIES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'ال pizzaات' } })
      .expect(201);
    const rename = await api(app)
      .patch(`${CATEGORIES_URL}/${other.body.id}`)
      .set('Cookie', managerCookie)
      .send({ name: { ar: Sandwiches.ar } })
      .expect(409);
    expect(rename.body.error.code).toBe('catalog.name_taken');

    // Keeping one's own name is not a collision.
    await api(app)
      .patch(`${CATEGORIES_URL}/${created.body.id}`)
      .set('Cookie', managerCookie)
      .send({ name: Sandwiches })
      .expect(200);
  });

  it('frees the name once the category is archived, and archives a referenced one instead of deleting', async () => {
    const created = await api(app)
      .post(CATEGORIES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'الفطائر' } })
      .expect(201);

    // An item the branch already sold points at the category: the archive
    // must keep the reference alive, which is why there is no delete.
    const defaultRate = await api(app)
      .post(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'ضريبة الفطائر' }, rateBp: 2000, isDefault: true })
      .expect(201);
    const itemId = uuidv7();
    await db.insert(items).values({
      id: itemId,
      tenantId: fixtures.tenantId,
      branchId: fixtures.branchId,
      categoryId: created.body.id,
      name: { ar: 'فطيرة الجبن' },
      type: 'simple',
      price: 2500,
      taxRateId: defaultRate.body.id,
      stationId: null,
    });

    const archived = await api(app)
      .patch(`${CATEGORIES_URL}/${created.body.id}`)
      .set('Cookie', managerCookie)
      .send({ archived: true })
      .expect(200);
    expect(archived.body.archivedAt).not.toBeNull();

    // The sold item still resolves its category: nothing was deleted.
    const [row] = await db
      .select({ item: items.id, category: categories.id })
      .from(items)
      .innerJoin(categories, eq(categories.id, items.categoryId))
      .where(eq(items.id, itemId));
    expect(row).toMatchObject({ item: itemId, category: created.body.id });

    // The archived name no longer blocks a new category.
    await api(app)
      .post(CATEGORIES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'الفطائر' } })
      .expect(201);
  });

  it('writes exactly one audit line per write across the three kinds', async () => {
    const countsBefore = await auditCounts();

    const rate = await api(app)
      .post(TAX_RATES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'عدّ التدقيق' }, rateBp: 100 })
      .expect(201);
    await api(app)
      .post(STATIONS_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'محطة العدّ' } })
      .expect(201);
    await api(app)
      .post(CATEGORIES_URL)
      .set('Cookie', managerCookie)
      .send({ name: { ar: 'فئة العدّ' } })
      .expect(201);
    await api(app)
      .patch(`${TAX_RATES_URL}/${rate.body.id}`)
      .set('Cookie', managerCookie)
      .send({ rateBp: 200 })
      .expect(200);

    const countsAfter = await auditCounts();
    expect(countsAfter.created - countsBefore.created).toBe(3);
    expect(countsAfter.updated - countsBefore.updated).toBe(1);

    // The actor is the signed-in manager, and the branch is the one he works in.
    const [line] = await db
      .select({ actor: auditLogs.actorUserId, branch: auditLogs.branchId })
      .from(auditLogs)
      .where(eq(auditLogs.entityId, rate.body.id));
    expect(line).toMatchObject({
      actor: fixtures.userIds.branch_manager,
      branch: fixtures.branchId,
    });

    // Sanity on the roles the test leans on: the manager writes, the cashier reads.
    const keys = await db
      .select({ key: roles.key })
      .from(roles)
      .where(eq(roles.tenantId, fixtures.tenantId));
    expect(keys.map((row) => row.key)).toEqual(
      expect.arrayContaining([...BUILT_IN_ROLE_KEYS]),
    );
  });

  async function auditCounts(): Promise<{ created: number; updated: number }> {
    const all = await db.select({ action: auditLogs.action }).from(auditLogs);
    const catalog = all.filter((row) => row.action.startsWith('catalog.'));
    return {
      created: catalog.filter((row) => row.action.endsWith('_created')).length,
      updated: catalog.filter((row) => row.action.endsWith('_updated')).length,
    };
  }
});
