import { eq, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  branches,
  cashMovements,
  createDatabase,
  type Database,
  type DatabaseConfig,
  devices,
  isPostgresUrl,
  MIGRATIONS_FOLDER,
  orders,
  payments,
  runMigrations,
  shifts,
  tenants,
  tenderTypes,
  users,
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

/**
 * What a shift needs around it: a tenant and its branch, a device till, two
 * users (one opens, one closes), and a cash tender for the payment side.
 */
async function seedShifts(database: Database) {
  const tenant = { id: uuidv7(), name: 'مطاعم الوردية' };
  await database.db.insert(tenants).values(tenant);

  const branch = {
    id: uuidv7(),
    tenantId: tenant.id,
    name: 'فرع الوسط',
    code: 'SW',
  };
  await database.db.insert(branches).values(branch);

  const opener = {
    id: uuidv7(),
    tenantId: tenant.id,
    branchId: branch.id,
    email: 'opener@shifts.test',
    displayName: 'رشيد يفتح',
  };
  const closer = {
    id: uuidv7(),
    tenantId: tenant.id,
    branchId: branch.id,
    email: 'closer@shifts.test',
    displayName: 'أمين يغلق',
  };
  await database.db.insert(users).values([opener, closer]);

  const till = {
    id: uuidv7(),
    tenantId: tenant.id,
    branchId: branch.id,
    name: 'كاشير الصالة',
    kind: 'pos' as const,
  };
  await database.db.insert(devices).values(till);

  const cashTender = {
    id: uuidv7(),
    tenantId: tenant.id,
    branchId: branch.id,
    key: 'cash',
    name: { ar: 'نقداً', fr: 'Espèces' },
    kind: 'cash' as const,
    opensDrawer: true,
  };
  await database.db.insert(tenderTypes).values(cashTender);

  return { tenant, branch, opener, closer, till, cashTender };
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

/** An open shift ready to insert, with the fields the common paths fill. */
function shiftOf(
  seeded: Awaited<ReturnType<typeof seedShifts>>,
  overrides: Partial<typeof shifts.$inferInsert> = {},
): typeof shifts.$inferInsert {
  return {
    id: uuidv7(),
    tenantId: seeded.tenant.id,
    branchId: seeded.branch.id,
    deviceId: seeded.till.id,
    openedBy: seeded.opener.id,
    ...overrides,
  };
}

/**
 * Opens a shift on a till of its own: the one-open-shift-per-device rule is
 * the schema's own law, so every scenario works on a fresh device.
 */
async function openShift(
  database: Database,
  seeded: Awaited<ReturnType<typeof seedShifts>>,
  overrides: Partial<typeof shifts.$inferInsert> = {},
) {
  const till = {
    id: uuidv7(),
    tenantId: seeded.tenant.id,
    branchId: seeded.branch.id,
    name: `كاشير ${uuidv7().slice(0, 8)}`,
    kind: 'pos' as const,
  };
  await database.db.insert(devices).values(till);
  const shift = shiftOf(seeded, { deviceId: till.id, ...overrides });
  await database.db.insert(shifts).values(shift);
  return { till, shift };
}

describe.each(targets)('the shifts schema on $kind', (config) => {
  let database: Database;
  let seeded: Awaited<ReturnType<typeof seedShifts>>;

  beforeAll(async () => {
    database = await createDatabase(config);
    await runMigrations(database, { migrationsFolder: MIGRATIONS_FOLDER });
    seeded = await seedShifts(database);
  });

  afterAll(async () => {
    await database?.close();
  });

  it('stores an open shift with its float and reads it back', async () => {
    const { shift } = await openShift(database, seeded, {
      openingFloatMinor: 50_000,
    });

    const [stored] = await database.db
      .select()
      .from(shifts)
      .where(eq(shifts.id, shift.id));
    expect(stored).toMatchObject({
      openingFloatMinor: 50_000,
      closedAt: null,
      closeMode: null,
      zReport: null,
    });
  });

  it('refuses a second open shift on the same device, and allows one elsewhere', async () => {
    const { till } = await openShift(database, seeded);
    const twin = await outcome(() =>
      database.db.insert(shifts).values(shiftOf(seeded, { deviceId: till.id })),
    );
    expect(twin.accepted).toBe(false);
    expect(twin.error).toContain('shifts_device_open_key');

    const otherTill = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      name: 'كاشير النافذة الثانية',
      kind: 'pos' as const,
    };
    await database.db.insert(devices).values(otherTill);
    const elsewhere = await outcome(() =>
      database.db
        .insert(shifts)
        .values(shiftOf(seeded, { deviceId: otherTill.id })),
    );
    expect(elsewhere.accepted).toBe(true);
  });

  it('closes a shift once with its count and its Z report, then freezes the row', async () => {
    const { shift } = await openShift(database, seeded);

    const zReport = {
      shiftId: shift.id,
      openedAt: new Date().toISOString(),
      closedAt: new Date().toISOString(),
      closeMode: 'normal' as const,
      grossMinor: 4500,
      discountMinor: 0,
      netMinor: 3750,
      taxMinor: 750,
      totalMinor: 4500,
      refundedMinor: 0,
      collectedByKind: { cash: 4500 },
      taxByRate: [],
      orderCount: 1,
      openingFloatMinor: 50_000,
      cashInMinor: 0,
      cashOutMinor: 0,
      expectedCashMinor: 54_500,
      countedByKind: { cash: 54_500 },
      varianceMinor: 0,
    };
    const closed = await outcome(() =>
      database.db
        .update(shifts)
        .set({
          closedAt: new Date(),
          closedBy: seeded.closer.id,
          closeMode: 'normal',
          countedByKind: { cash: 54_500 },
          zReport,
        })
        .where(eq(shifts.id, shift.id)),
    );
    expect(closed.accepted).toBe(true);

    const [stored] = await database.db
      .select()
      .from(shifts)
      .where(eq(shifts.id, shift.id));
    expect(stored?.zReport).toMatchObject({
      expectedCashMinor: 54_500,
      varianceMinor: 0,
    });

    // المغلقُ مجمد: لا تعديل ولا حذف ولا تفريغ — من أي اتصالٍ كان. نصّ
    // الرفض يبتلعه PGlite، فالإثباتُ بالرفضِ نفسه وببقاءِ السطرِ كما هو.
    const edit = await outcome(() =>
      database.db
        .update(shifts)
        .set({ openingFloatMinor: 1 })
        .where(eq(shifts.id, shift.id)),
    );
    expect(edit.accepted).toBe(false);

    const remove = await outcome(() =>
      database.db.delete(shifts).where(eq(shifts.id, shift.id)),
    );
    expect(remove.accepted).toBe(false);

    const truncate = await outcome(async () => {
      await database.db.execute(sql`truncate table "shifts"`);
    });
    expect(truncate.accepted).toBe(false);
    const [stillThere] = await database.db
      .select()
      .from(shifts)
      .where(eq(shifts.id, shift.id));
    expect(stillThere).toMatchObject({
      openingFloatMinor: 0,
      zReport: zReport,
    });

    // والوردية المفتوحة تُعدَّل: الفريزُ على المغلقِ لا على العامل.
    await openShift(database, seeded, { openingFloatMinor: 60_000 });
    const [running] = await database.db
      .select()
      .from(shifts)
      .where(eq(shifts.openingFloatMinor, 60_000));
    const touchRunning = await outcome(() =>
      database.db
        .update(shifts)
        .set({ openingFloatMinor: 65_000 })
        .where(eq(shifts.id, running!.id)),
    );
    expect(touchRunning.accepted).toBe(true);
  });

  it('refuses a close without its parts, a forced close without a reason, and a report before close', async () => {
    const { shift: half } = await openShift(database, seeded);
    const timeOnly = await outcome(() =>
      database.db
        .update(shifts)
        .set({ closedAt: new Date() })
        .where(eq(shifts.id, half.id)),
    );
    expect(timeOnly.accepted).toBe(false);
    expect(timeOnly.error).toContain('shifts_close_parts_together');

    const { shift: forcedSilent } = await openShift(database, seeded);
    const noReason = await outcome(() =>
      database.db
        .update(shifts)
        .set({
          closedAt: new Date(),
          closedBy: seeded.closer.id,
          closeMode: 'forced',
        })
        .where(eq(shifts.id, forcedSilent.id)),
    );
    expect(noReason.accepted).toBe(false);
    expect(noReason.error).toContain('shifts_forced_needs_reason');

    const { shift: reportEarly } = await openShift(database, seeded);
    const early = await outcome(() =>
      database.db
        .update(shifts)
        .set({
          zReport: { grossMinor: 0 } as (typeof shifts.$inferInsert)['zReport'],
        })
        .where(eq(shifts.id, reportEarly.id)),
    );
    expect(early.accepted).toBe(false);
    expect(early.error).toContain('shifts_report_at_close');
  });

  it('takes cash movements with their reason and approver, and refuses the shapeless ones', async () => {
    const { shift } = await openShift(database, seeded);

    const cashIn = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      shiftId: shift.id,
      kind: 'cash_in' as const,
      amountMinor: 20_000,
      reason: 'شحن الدرج من الخزنة',
      approverId: seeded.closer.id,
      createdBy: seeded.opener.id,
    };
    await database.db.insert(cashMovements).values(cashIn);
    const [stored] = await database.db
      .select()
      .from(cashMovements)
      .where(eq(cashMovements.id, cashIn.id));
    expect(stored).toMatchObject({ kind: 'cash_in', amountMinor: 20_000 });

    const silentIn = await outcome(() =>
      database.db
        .insert(cashMovements)
        .values({ ...cashIn, id: uuidv7(), reason: undefined }),
    );
    expect(silentIn.accepted).toBe(false);
    expect(silentIn.error).toContain('cash_movements_money_rules');

    const emptyDrawer = await outcome(() =>
      database.db.insert(cashMovements).values({
        ...cashIn,
        id: uuidv7(),
        kind: 'drawer_open',
        amountMinor: 15_000,
        reason: null,
      }),
    );
    expect(emptyDrawer.accepted).toBe(false);

    const openOk = await outcome(() =>
      database.db.insert(cashMovements).values({
        ...cashIn,
        id: uuidv7(),
        kind: 'drawer_open',
        amountMinor: 0,
        reason: null,
      }),
    );
    expect(openOk.accepted).toBe(true);

    const freeMoney = await outcome(() =>
      database.db.insert(cashMovements).values({
        ...cashIn,
        id: uuidv7(),
        kind: 'cash_out',
        amountMinor: 0,
      }),
    );
    expect(freeMoney.accepted).toBe(false);
  });

  it('ties orders and payments to the shift they sold in, and refuses strangers', async () => {
    const { shift } = await openShift(database, seeded);

    const sold = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      orderType: 'takeaway' as const,
      shiftId: shift.id,
      status: 'pending' as const,
      sentAt: new Date(),
      totalMinor: 4500,
      paidMinor: 4500,
      createdBy: seeded.opener.id,
    };
    await database.db.insert(orders).values(sold);
    const payment = {
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      orderId: sold.id,
      tenderTypeId: seeded.cashTender.id,
      kind: 'cash' as const,
      amountMinor: 4500,
      shiftId: shift.id,
      createdBy: seeded.opener.id,
    };
    await database.db.insert(payments).values(payment);
    const [paidRow] = await database.db
      .select()
      .from(payments)
      .where(eq(payments.id, payment.id));
    expect(paidRow?.shiftId).toBe(shift.id);

    const stranger = await outcome(() =>
      database.db
        .insert(orders)
        .values({ ...sold, id: uuidv7(), shiftId: uuidv7() }),
    );
    expect(stranger.accepted).toBe(false);
  });
});
