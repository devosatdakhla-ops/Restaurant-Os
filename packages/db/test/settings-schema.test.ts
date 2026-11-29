import { eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  branches,
  branchSettings,
  createDatabase,
  type Database,
  type DatabaseConfig,
  devices,
  isPostgresUrl,
  kdsDevices,
  MIGRATIONS_FOLDER,
  nodeSettings,
  printers,
  runMigrations,
  stations,
  tenants,
  tenderTypes,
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

/** A tenant with one branch, one station, one device and the node row that names the branch. */
async function seedSettings(database: Database) {
  const tenant = { id: uuidv7(), name: 'مطعم التجربة' };
  await database.db.insert(tenants).values(tenant);

  const branch = {
    id: uuidv7(),
    tenantId: tenant.id,
    name: 'الفرع الرئيسي',
    code: 'A1',
  };
  await database.db.insert(branches).values(branch);

  await database.db
    .insert(nodeSettings)
    .values({ tenantId: tenant.id, branchId: branch.id, mode: 'standalone' });

  const station = {
    id: uuidv7(),
    tenantId: tenant.id,
    branchId: branch.id,
    name: { ar: 'المقلي', fr: 'Friture' },
  };
  await database.db.insert(stations).values(station);

  const device = {
    id: uuidv7(),
    tenantId: tenant.id,
    branchId: branch.id,
    kind: 'kds' as const,
  };
  await database.db.insert(devices).values(device);

  return { tenant, branch, station, device };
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

describe.each(targets)('settings schema on $kind', (config) => {
  let database: Database;
  let seeded: Awaited<ReturnType<typeof seedSettings>>;

  beforeAll(async () => {
    database = await createDatabase(config);
    await runMigrations(database, { migrationsFolder: MIGRATIONS_FOLDER });
    seeded = await seedSettings(database);
  });

  afterAll(async () => {
    await database?.close();
  });

  it('holds the branch, the server mode and nothing else in the node row', async () => {
    const [node] = await database.db.select().from(nodeSettings);
    expect(node).toMatchObject({
      id: 1,
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      mode: 'standalone',
    });

    const second = await outcome(() =>
      database.db.insert(nodeSettings).values({ mode: 'linked' }),
    );
    expect(second.accepted).toBe(false);
  });

  it('writes branch settings with the numbering template as the default', async () => {
    await database.db.insert(branchSettings).values({
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      legalName: 'شركة التجربة للتموين',
      ice: '002345678000090',
      ifNumber: '40567890',
      rcNumber: '78945',
      address: 'شارع محمد الخامس 12، الدار البيضاء',
      phone: '0522000000',
      invoiceHeader: 'مرحباً بكم',
      invoiceFooter: 'شكراً لزيارتكم',
    });

    const [stored] = await database.db
      .select()
      .from(branchSettings)
      .where(eq(branchSettings.branchId, seeded.branch.id));

    expect(stored).toMatchObject({
      legalName: 'شركة التجربة للتموين',
      discountMaxBp: 1000,
      cashVarianceLimitMinor: 5000,
    });
    expect(stored?.invoiceNumberTemplate).toBe(
      '{BRANCH}-{YYYYMMDD}-{SEQ:00000}',
    );
    expect(stored?.archivedAt).toBeNull();
  });

  it('keeps exactly one live settings row, and keeps the old one when it is replaced', async () => {
    const rejected = await outcome(() =>
      database.db.insert(branchSettings).values({
        id: uuidv7(),
        tenantId: seeded.tenant.id,
        branchId: seeded.branch.id,
      }),
    );
    expect(rejected.accepted).toBe(false);

    await database.db
      .update(branchSettings)
      .set({ archivedAt: new Date() })
      .where(eq(branchSettings.branchId, seeded.branch.id));

    const replacement = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      discountMaxBp: 2000,
    };
    const accepted = await outcome(() =>
      database.db.insert(branchSettings).values(replacement),
    );
    expect(accepted.accepted).toBe(true);

    const rows = await database.db.select().from(branchSettings);
    expect(rows).toHaveLength(2);
    const live = rows.find((row) => row.archivedAt === null);
    expect(live?.discountMaxBp).toBe(2000);
  });

  it('refuses a tcp printer without an address, and accepts the dummy channel without one', async () => {
    const tcp = await outcome(() =>
      database.db.insert(printers).values({
        id: uuidv7(),
        tenantId: seeded.tenant.id,
        branchId: seeded.branch.id,
        name: 'طابعة الكاشير',
        channel: 'tcp',
      }),
    );
    expect(tcp.accepted).toBe(false);
    expect(tcp.error).toMatch(/tcp_needs_address/i);

    const dummy = await outcome(() =>
      database.db.insert(printers).values({
        id: uuidv7(),
        tenantId: seeded.tenant.id,
        branchId: seeded.branch.id,
        name: 'طابعة اختبار',
        channel: 'dummy',
        purpose: 'kitchen',
        stationId: seeded.station.id,
      }),
    );
    expect(dummy.accepted).toBe(true);
  });

  it('keeps one active tender per key, and keeps the archived one beside it', async () => {
    const cash = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      key: 'cash',
      name: { ar: 'نقداً', fr: 'Espèces' },
      kind: 'cash' as const,
      opensDrawer: true,
      sortOrder: 1,
    };
    await database.db.insert(tenderTypes).values(cash);

    const twin = await outcome(() =>
      database.db.insert(tenderTypes).values({
        id: uuidv7(),
        tenantId: seeded.tenant.id,
        branchId: seeded.branch.id,
        key: 'cash',
        name: { ar: 'نقداً أيضاً' },
        kind: 'cash',
      }),
    );
    expect(twin.accepted).toBe(false);

    await database.db
      .update(tenderTypes)
      .set({ archivedAt: new Date() })
      .where(eq(tenderTypes.id, cash.id));

    const fresh = await outcome(() =>
      database.db.insert(tenderTypes).values({
        id: uuidv7(),
        tenantId: seeded.tenant.id,
        branchId: seeded.branch.id,
        key: 'cash',
        name: { ar: 'نقداً' },
        kind: 'cash',
        opensDrawer: true,
      }),
    );
    expect(fresh.accepted).toBe(true);
  });

  it('rejects a tender kind outside cash, card and other', async () => {
    const bogus = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      key: 'crypto',
      name: { ar: 'عملة رقمية' },
      kind: 'bitcoin',
    } as unknown as typeof tenderTypes.$inferInsert;

    const result = await outcome(() =>
      database.db.insert(tenderTypes).values(bogus),
    );
    expect(result.accepted).toBe(false);
    expect(result.error).toMatch(/tender_types_kind_known/i);
  });

  it('links a kitchen screen to its station and to its device', async () => {
    await database.db.insert(kdsDevices).values({
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      name: 'شاشة المقلي',
      stationId: seeded.station.id,
      deviceId: seeded.device.id,
    });

    const [screen] = await database.db.select().from(kdsDevices);
    expect(screen).toMatchObject({
      name: 'شاشة المقلي',
      stationId: seeded.station.id,
      deviceId: seeded.device.id,
      archivedAt: null,
    });
  });
});
