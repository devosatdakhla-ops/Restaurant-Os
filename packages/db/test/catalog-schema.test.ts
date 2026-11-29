import { eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  branches,
  categories,
  comboGroupItems,
  comboGroups,
  createDatabase,
  type Database,
  type DatabaseConfig,
  isPostgresUrl,
  itemModifierGroups,
  items,
  MIGRATIONS_FOLDER,
  modifierGroups,
  modifierOptions,
  runMigrations,
  stations,
  taxRates,
  tenants,
} from '../src/index.js';

const targets: DatabaseConfig[] = [{ kind: 'pglite' }];
if (
  process.env.DATABASE_URL !== undefined &&
  isPostgresUrl(process.env.DATABASE_URL)
) {
  targets.push({
    kind: 'pg',
    url: process.env.DATABASE_URL,
    isolatedDatabase: true,
  });
}

/** A tenant with one branch and the catalog one branch starts with. */
async function seedCatalog(database: Database) {
  const tenant = { id: uuidv7(), name: 'مطعم التجربة' };
  await database.db.insert(tenants).values(tenant);

  const branch = {
    id: uuidv7(),
    tenantId: tenant.id,
    name: 'الفرع الرئيسي',
    code: 'A1',
  };
  await database.db.insert(branches).values(branch);

  const taxRate = {
    id: uuidv7(),
    tenantId: tenant.id,
    branchId: branch.id,
    name: { ar: 'ضريبة القيمة المضافة', fr: 'TVA' },
    rateBp: 1000,
    isDefault: true,
  };
  await database.db.insert(taxRates).values(taxRate);

  const station = {
    id: uuidv7(),
    tenantId: tenant.id,
    branchId: branch.id,
    name: { ar: 'الشواية', fr: 'Grill' },
  };
  await database.db.insert(stations).values(station);

  const category = {
    id: uuidv7(),
    tenantId: tenant.id,
    branchId: branch.id,
    name: { ar: 'السندويشات', fr: 'Sandwiches' },
  };
  await database.db.insert(categories).values(category);

  const item = {
    id: uuidv7(),
    tenantId: tenant.id,
    branchId: branch.id,
    categoryId: category.id,
    name: { ar: 'شاورما', fr: 'Chawarma' },
    type: 'simple' as const,
    price: 3500,
    taxRateId: taxRate.id,
    stationId: station.id,
    prepSeconds: 180,
  };
  await database.db.insert(items).values(item);

  return { tenant, branch, taxRate, station, category, item };
}

/** Runs a statement and reports whether the database accepted it, and why not. */
async function outcome(
  run: () => Promise<unknown>,
): Promise<{ accepted: boolean; error: string }> {
  try {
    await run();
    return { accepted: true, error: '' };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const cause =
      error instanceof Error && error.cause instanceof Error
        ? error.cause.message
        : '';
    return { accepted: false, error: `${message} ${cause}` };
  }
}

describe.each(targets)('catalog schema on $kind', (config) => {
  let database: Database;
  let seeded: Awaited<ReturnType<typeof seedCatalog>>;

  beforeAll(async () => {
    database = await createDatabase(config);
    await runMigrations(database, { migrationsFolder: MIGRATIONS_FOLDER });
    seeded = await seedCatalog(database);
  });

  afterAll(async () => {
    await database?.close();
  });

  it('round-trips the Arabic and French names of an item and of an option', async () => {
    const group = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      name: { ar: 'الإضافات', fr: 'Supplements' },
      maxSelections: 3,
    };
    await database.db.insert(modifierGroups).values(group);

    const option = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      modifierGroupId: group.id,
      name: { ar: 'جبنة إضافية', fr: 'Fromage en plus' },
      priceDelta: 500,
      isDefault: true,
    };
    await database.db.insert(modifierOptions).values(option);
    await database.db
      .insert(itemModifierGroups)
      .values({ itemId: seeded.item.id, modifierGroupId: group.id });

    const [storedItem] = await database.db
      .select()
      .from(items)
      .where(eq(items.id, seeded.item.id));
    const [storedOption] = await database.db
      .select()
      .from(modifierOptions)
      .where(eq(modifierOptions.id, option.id));

    expect(storedItem?.name).toEqual({ ar: 'شاورما', fr: 'Chawarma' });
    expect(storedOption?.name).toEqual({
      ar: 'جبنة إضافية',
      fr: 'Fromage en plus',
    });
    expect(storedOption?.priceDelta).toBe(500);
  });

  it('keeps a combo and its groups of choices together', async () => {
    const combo = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      categoryId: seeded.category.id,
      name: { ar: 'وجبة شاورما' },
      type: 'combo' as const,
      price: 4500,
      taxRateId: seeded.taxRate.id,
    };
    await database.db.insert(items).values(combo);

    const drinks = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      name: { ar: 'المشروبات', fr: 'Boissons' },
    };
    await database.db.insert(categories).values(drinks);

    const side = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      categoryId: drinks.id,
      name: { ar: 'بطاطس', fr: 'Frites' },
      price: 1500,
      taxRateId: seeded.taxRate.id,
    };
    await database.db.insert(items).values(side);

    const group = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      comboItemId: combo.id,
      name: { ar: 'اختر طبقاً جانبياً', fr: 'Choisissez un accompagnement' },
      minSelections: 1,
      maxSelections: 1,
    };
    await database.db.insert(comboGroups).values(group);
    await database.db
      .insert(comboGroupItems)
      .values({ comboGroupId: group.id, itemId: side.id, priceDelta: 0 });

    const [storedGroup] = await database.db
      .select()
      .from(comboGroups)
      .where(eq(comboGroups.id, group.id));
    expect(storedGroup?.comboItemId).toBe(combo.id);
  });

  it('rejects a tax rate above one hundred percent', async () => {
    const result = await outcome(() =>
      database.db.insert(taxRates).values({
        id: uuidv7(),
        tenantId: seeded.tenant.id,
        branchId: seeded.branch.id,
        name: { ar: 'مبالغ فيه' },
        rateBp: 10001,
      }),
    );

    expect(result.accepted).toBe(false);
    expect(result.error).toMatch(/rate_bp_range/i);
  });

  it('accepts a tax rate of exactly one hundred percent', async () => {
    const result = await outcome(() =>
      database.db.insert(taxRates).values({
        id: uuidv7(),
        tenantId: seeded.tenant.id,
        branchId: seeded.branch.id,
        name: { ar: 'المئوية' },
        rateBp: 10000,
      }),
    );

    expect(result.accepted).toBe(true);
  });

  it('allows only one active default rate per branch, and a second once the first is archived', async () => {
    const second = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      name: { ar: 'معدل آخر' },
      rateBp: 2000,
      isDefault: true,
    };

    const rejected = await outcome(() =>
      database.db.insert(taxRates).values(second),
    );
    expect(rejected.accepted).toBe(false);

    await database.db
      .update(taxRates)
      .set({ archivedAt: new Date() })
      .where(eq(taxRates.id, seeded.taxRate.id));

    const accepted = await outcome(() =>
      database.db.insert(taxRates).values(second),
    );
    expect(accepted.accepted).toBe(true);
  });

  it('rejects an item whose type is neither simple nor combo', async () => {
    const bogus = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      categoryId: seeded.category.id,
      name: { ar: 'من نوع مجهول' },
      type: 'meal',
      price: 1000,
      taxRateId: seeded.taxRate.id,
    } as unknown as typeof items.$inferInsert;

    const result = await outcome(() => database.db.insert(items).values(bogus));
    expect(result.accepted).toBe(false);
    expect(result.error).toMatch(/items_type_known/i);
  });

  it('rejects a negative price', async () => {
    const result = await outcome(() =>
      database.db.insert(items).values({
        id: uuidv7(),
        tenantId: seeded.tenant.id,
        branchId: seeded.branch.id,
        categoryId: seeded.category.id,
        name: { ar: 'بثمن سالب' },
        price: -1,
        taxRateId: seeded.taxRate.id,
      }),
    );

    expect(result.accepted).toBe(false);
  });

  it('rejects a name that carries no Arabic text', async () => {
    // The name is invalid on purpose, so the cast sits between TypeScript
    // and the row: the database check, not the compiler, is the witness here.
    const frenchOnly = {
      fr: 'Sans arabe',
    } as unknown as typeof items.$inferInsert.name;
    const result = await outcome(() =>
      database.db.insert(items).values({
        id: uuidv7(),
        tenantId: seeded.tenant.id,
        branchId: seeded.branch.id,
        categoryId: seeded.category.id,
        name: frenchOnly,
        price: 1000,
        taxRateId: seeded.taxRate.id,
      }),
    );

    expect(result.accepted).toBe(false);
  });

  it('refuses a group that demands more than it allows', async () => {
    const result = await outcome(() =>
      database.db.insert(modifierGroups).values({
        id: uuidv7(),
        tenantId: seeded.tenant.id,
        branchId: seeded.branch.id,
        name: { ar: 'متناقض' },
        minSelections: 3,
        maxSelections: 1,
      }),
    );

    expect(result.accepted).toBe(false);
    expect(result.error).toMatch(/min_within_max/i);
  });

  it('rejects the same active category name twice, then accepts it once the old one is archived', async () => {
    const twin = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      name: { ar: 'السندويشات' },
    };

    const rejected = await outcome(() =>
      database.db.insert(categories).values(twin),
    );
    expect(rejected.accepted).toBe(false);

    await database.db
      .update(categories)
      .set({ archivedAt: new Date() })
      .where(eq(categories.id, seeded.category.id));

    const accepted = await outcome(() =>
      database.db.insert(categories).values(twin),
    );
    expect(accepted.accepted).toBe(true);
  });

  it('rejects the same item linked to the same group twice', async () => {
    const [group] = await database.db.select().from(modifierGroups).limit(1);
    if (group === undefined) {
      throw new Error('the modifier group of the first test should exist');
    }

    const result = await outcome(() =>
      database.db
        .insert(itemModifierGroups)
        .values({ itemId: seeded.item.id, modifierGroupId: group.id }),
    );

    expect(result.accepted).toBe(false);
  });

  it('round-trips the kitchen station of an option (M1-4)', async () => {
    const [group] = await database.db.select().from(modifierGroups).limit(1);
    if (group === undefined) {
      throw new Error('the modifier group of the first test should exist');
    }

    const option = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      modifierGroupId: group.id,
      name: { ar: 'بطاطس إضافية', fr: 'Frites en plus' },
      priceDelta: 600,
      stationId: seeded.station.id,
    };
    await database.db.insert(modifierOptions).values(option);

    const [stored] = await database.db
      .select({ stationId: modifierOptions.stationId })
      .from(modifierOptions)
      .where(eq(modifierOptions.id, option.id));
    expect(stored?.stationId).toBe(seeded.station.id);
  });

  it('holds one pre-selected answer per active group, and frees the role once it is archived (M1-4)', async () => {
    const group = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      name: { ar: 'الصلصات', fr: 'Sauces' },
    };
    await database.db.insert(modifierGroups).values(group);

    const first = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      modifierGroupId: group.id,
      name: { ar: 'الحارة' },
      isDefault: true,
    };
    await database.db.insert(modifierOptions).values(first);

    const second = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      modifierGroupId: group.id,
      name: { ar: 'الخفيفة' },
      isDefault: true,
    };
    const rejected = await outcome(() =>
      database.db.insert(modifierOptions).values(second),
    );
    expect(rejected.accepted).toBe(false);
    expect(rejected.error).toMatch(/group_default_key/i);

    // The archived default releases the role: the group may pre-select again.
    await database.db
      .update(modifierOptions)
      .set({ archivedAt: new Date() })
      .where(eq(modifierOptions.id, first.id));
    const accepted = await outcome(() =>
      database.db.insert(modifierOptions).values(second),
    );
    expect(accepted.accepted).toBe(true);
  });

  it('holds one pre-selected choice per combo group (M1-4)', async () => {
    const combo = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      categoryId: seeded.category.id,
      name: { ar: 'وجبة التجربة' },
      type: 'combo' as const,
      price: 5000,
      taxRateId: seeded.taxRate.id,
    };
    await database.db.insert(items).values(combo);

    const group = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      comboItemId: combo.id,
      name: { ar: 'اختر مشروباً' },
    };
    await database.db.insert(comboGroups).values(group);

    const first = {
      comboGroupId: group.id,
      itemId: seeded.item.id,
      isDefault: true,
    };
    await database.db.insert(comboGroupItems).values(first);

    const side = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      categoryId: seeded.category.id,
      name: { ar: 'بطاطس ثانية' },
      price: 1200,
      taxRateId: seeded.taxRate.id,
    };
    await database.db.insert(items).values(side);

    const second = { comboGroupId: group.id, itemId: side.id, isDefault: true };
    const rejected = await outcome(() =>
      database.db.insert(comboGroupItems).values(second),
    );
    expect(rejected.accepted).toBe(false);
    expect(rejected.error).toMatch(/group_default_key/i);
  });
});
