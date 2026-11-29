import {
  branchSettings,
  cashMovements,
  type Db,
  devices,
  orders,
  payments,
  refunds,
  type ShiftCountsJson,
  shifts,
  users,
} from '@ros/db';
import { and, eq, isNull, sql } from 'drizzle-orm';

/** The tenant and branch every query of this module is filtered by. */
export interface ShiftScope {
  tenantId: string;
  branchId: string;
}

/** The context a sale and a close read from the branch settings. */
export interface BranchShiftContext {
  /** Selling without an open shift on the till is refused while this stands. */
  requireOpenShift: boolean;
  /** A close whose cash variance passes this, in minor units, needs approval. */
  cashVarianceLimitMinor: number;
}

/** One rate's line of the merged per-rate tax summary. */
export interface ShiftTaxRateLine {
  taxRateId: string;
  taxRateBp: number;
  netMinor: number;
  taxMinor: number;
}

/**
 * The shift's numbers, gathered from the four ledgers it owns. Every sum is
 * one grouped query on the shift's index, so the report costs a few index
 * reads whatever the day carried — and the reports run on demand only,
 * never in the selling path (plan §5.1, R2).
 */
export interface ShiftLedger {
  orders: {
    count: number;
    grossMinor: number;
    discountMinor: number;
    netMinor: number;
    taxMinor: number;
    totalMinor: number;
  };
  /** Every refund the shift took, named kind or not, in minor units. */
  refundedMinor: number;
  /** Payments minus the refunds that name the kind, per tender kind. */
  collectedByKind: ShiftCountsJson;
  /** The per-rate tax summary merged from the orders' snapshots. */
  taxByRate: ShiftTaxRateLine[];
  /** The hand-moved money of the drawer: what came in, what went out. */
  cashInMinor: number;
  cashOutMinor: number;
}

/** Sums the grouped rows of one query into a plain map of minor units. */
function sumByKind(
  rows: Array<{ kind: string; total: number }>,
): ShiftCountsJson {
  const sums: ShiftCountsJson = {};
  for (const row of rows) {
    sums[row.kind] = (sums[row.kind] ?? 0) + row.total;
  }
  return sums;
}

/**
 * Reads and aggregates the shift's money (M3-2). Every query names its scope
 * and its shift explicitly (plan §5.1): a shift asked by id answers only
 * inside the caller's tenant and branch, and the aggregates read the indexes
 * the M2-3 and M3-1 migrations laid down.
 */
export class ShiftsRepository {
  /** Finds the open shift of one device, the till's working envelope. */
  async findOpenByDevice(db: Db, scope: ShiftScope, deviceId: string) {
    const [row] = await db
      .select()
      .from(shifts)
      .where(
        and(
          eq(shifts.tenantId, scope.tenantId),
          eq(shifts.branchId, scope.branchId),
          eq(shifts.deviceId, deviceId),
          isNull(shifts.closedAt),
        ),
      )
      .limit(1);
    return row;
  }

  /** Finds one shift by id inside the scope, open or closed. */
  async findById(db: Db, scope: ShiftScope, shiftId: string) {
    const [row] = await db
      .select()
      .from(shifts)
      .where(
        and(
          eq(shifts.tenantId, scope.tenantId),
          eq(shifts.branchId, scope.branchId),
          eq(shifts.id, shiftId),
        ),
      )
      .limit(1);
    return row;
  }

  /** The device and user names the screens read beside the row. */
  async namesOf(db: Db, scope: ShiftScope, row: typeof shifts.$inferSelect) {
    const [device] = await db
      .select({ name: devices.name })
      .from(devices)
      .where(
        and(eq(devices.tenantId, scope.tenantId), eq(devices.id, row.deviceId)),
      )
      .limit(1);
    const nameOf = async (userId: string | null): Promise<string | null> => {
      if (userId === null) {
        return null;
      }
      const [user] = await db
        .select({ displayName: users.displayName })
        .from(users)
        .where(and(eq(users.tenantId, scope.tenantId), eq(users.id, userId)))
        .limit(1);
      return user?.displayName ?? null;
    };
    return {
      deviceName: device?.name ?? '',
      openedByName: await nameOf(row.openedBy),
      closedByName: await nameOf(row.closedBy),
    };
  }

  /** The live branch rules a sale and a close obey. */
  async getBranchShiftContext(
    db: Db,
    scope: ShiftScope,
  ): Promise<BranchShiftContext> {
    const [row] = await db
      .select({
        requireOpenShift: branchSettings.requireOpenShift,
        cashVarianceLimitMinor: branchSettings.cashVarianceLimitMinor,
      })
      .from(branchSettings)
      .where(
        and(
          eq(branchSettings.tenantId, scope.tenantId),
          eq(branchSettings.branchId, scope.branchId),
          isNull(branchSettings.archivedAt),
        ),
      )
      .limit(1);
    // A branch with no live settings row is not a selling branch: the rules
    // read at the defaults a settings row would carry.
    return {
      requireOpenShift: row?.requireOpenShift ?? true,
      cashVarianceLimitMinor: row?.cashVarianceLimitMinor ?? 5000,
    };
  }

  /**
   * Gathers the shift's four ledgers. The sale ledger counts every order the
   * shift sold — voided ones included, for their refund stands against them;
   * the tender ledger nets the refunds that name a kind off their kind; the
   * drawer ledger sums the hand-moved ins and outs.
   */
  async readLedger(
    db: Db,
    scope: ShiftScope,
    shiftId: string,
  ): Promise<ShiftLedger> {
    const shiftFilter = and(
      eq(orders.tenantId, scope.tenantId),
      eq(orders.branchId, scope.branchId),
      eq(orders.shiftId, shiftId),
    );

    const [saleRow] = await db
      .select({
        count: sql<number>`count(*)::int`,
        grossMinor: sql<number>`coalesce(sum(${orders.grossMinor}), 0)::int`,
        discountMinor: sql<number>`coalesce(sum(${orders.discountMinor}), 0)::int`,
        netMinor: sql<number>`coalesce(sum(${orders.netMinor}), 0)::int`,
        taxMinor: sql<number>`coalesce(sum(${orders.taxMinor}), 0)::int`,
        totalMinor: sql<number>`coalesce(sum(${orders.totalMinor}), 0)::int`,
      })
      .from(orders)
      .where(shiftFilter);

    const taxRows = await db
      .select({
        taxByRate: orders.taxByRate,
      })
      .from(orders)
      .where(shiftFilter);
    const taxByRate = new Map<string, ShiftTaxRateLine>();
    for (const row of taxRows) {
      for (const rate of row.taxByRate ?? []) {
        const merged = taxByRate.get(rate.taxRateId) ?? {
          taxRateId: rate.taxRateId,
          taxRateBp: rate.taxRateBp,
          netMinor: 0,
          taxMinor: 0,
        };
        merged.netMinor += rate.netMinor;
        merged.taxMinor += rate.taxMinor;
        taxByRate.set(rate.taxRateId, merged);
      }
    }

    const paymentRows = await db
      .select({
        kind: payments.kind,
        total: sql<number>`coalesce(sum(${payments.amountMinor}), 0)::int`,
      })
      .from(payments)
      .where(
        and(
          eq(payments.tenantId, scope.tenantId),
          eq(payments.shiftId, shiftId),
        ),
      )
      .groupBy(payments.kind);

    const refundRows = await db
      .select({
        kind: refunds.kind,
        total: sql<number>`coalesce(sum(${refunds.amountMinor}), 0)::int`,
      })
      .from(refunds)
      .where(
        and(eq(refunds.tenantId, scope.tenantId), eq(refunds.shiftId, shiftId)),
      )
      .groupBy(refunds.kind);
    // A refund across mixed tenders names no kind: it nets off nothing here,
    // and the adjustments report (M3-4) shows it whole. The shift's total
    // refunded money counts every row, named or not.
    const refundedMinor = refundRows.reduce((sum, row) => sum + row.total, 0);

    const movementRows = await db
      .select({
        kind: cashMovements.kind,
        total: sql<number>`coalesce(sum(${cashMovements.amountMinor}), 0)::int`,
      })
      .from(cashMovements)
      .where(
        and(
          eq(cashMovements.tenantId, scope.tenantId),
          eq(cashMovements.shiftId, shiftId),
          sql`${cashMovements.kind} in ('cash_in', 'cash_out')`,
        ),
      )
      .groupBy(cashMovements.kind);

    const collected = sumByKind(paymentRows);
    for (const row of refundRows) {
      if (row.kind === null) {
        continue;
      }
      collected[row.kind] = (collected[row.kind] ?? 0) - row.total;
    }
    const moved = sumByKind(movementRows);

    return {
      orders: saleRow ?? {
        count: 0,
        grossMinor: 0,
        discountMinor: 0,
        netMinor: 0,
        taxMinor: 0,
        totalMinor: 0,
      },
      refundedMinor,
      collectedByKind: collected,
      taxByRate: [...taxByRate.values()],
      cashInMinor: moved['cash_in'] ?? 0,
      cashOutMinor: moved['cash_out'] ?? 0,
    };
  }
}
