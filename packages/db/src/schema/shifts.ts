import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { createdAt, id, tenantId, updatedAt } from './columns.js';
import { devices, users } from './identity.js';
import { branches, tenants } from './tenancy.js';

/**
 * The shifts of the till and the cash that moved inside them (M3-1). The
 * shift is the financial envelope of a work session: it opens with a float,
 * collects the payments the POS takes (orders and payments carry `shift_id`
 * from M2-3), records every hand-operated cash movement, and closes once
 * with a counted drawer and a stored Z report — closed, it is frozen: the
 * database itself refuses to edit or delete it, whatever the connection.
 */

/** The two ways a shift ends: counted normally, or forced shut by a manager. */
export const SHIFT_CLOSE_MODES = ['normal', 'forced'] as const;

/** What the close counted, per tender kind, in minor units (M3-2). */
export type ShiftCountsJson = Record<string, number>;

/**
 * The Z report frozen at close (M3-2): the whole report as it was printed,
 * so a later read answers from the stored report, not from a re-computation
 * over data that may have moved since. The reports API computes the same
 * shape live for X, and the parity test proves the two agree.
 */
export interface ShiftZReportJson {
  /** The shift this report belongs to, and the window it covers. */
  shiftId: string;
  openedAt: string;
  closedAt: string | null;
  closeMode: 'normal' | 'forced' | null;
  /** Sales the shift took, by the order ledger, voids included. */
  grossMinor: number;
  discountMinor: number;
  netMinor: number;
  taxMinor: number;
  /** What the customers were charged after discounts: the takings. */
  totalMinor: number;
  refundedMinor: number;
  /** Money collected, per tender kind: payments minus refunds on the kind. */
  collectedByKind: ShiftCountsJson;
  /** The per-rate tax summary merged from the orders' snapshots. */
  taxByRate: Array<{
    taxRateId: string;
    taxRateBp: number;
    netMinor: number;
    taxMinor: number;
  }>;
  /** How many orders the shift sold, voids included. */
  orderCount: number;
  /** The drawer arithmetic the close counts against. */
  openingFloatMinor: number;
  cashInMinor: number;
  cashOutMinor: number;
  expectedCashMinor: number;
  /** What the close counted, and the difference: null when no count was taken. */
  countedByKind: ShiftCountsJson | null;
  varianceMinor: number | null;
}

const inList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

/**
 * One shift of one device: open, it is the only open shift that device has
 * (a partial unique index holds that); closed, it is frozen. The counted
 * drawer and the Z report travel on the row itself, so the closing act is
 * one transaction that stores everything it printed.
 */
export const shifts = pgTable(
  'shifts',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    /** The till the shift runs on; one open shift per device at most. */
    deviceId: uuid('device_id').notNull(),
    /** The user who opened it with the float. */
    openedBy: uuid('opened_by').notNull(),
    openedAt: timestamp('opened_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** The cash put in the drawer at open: the float every count starts from. */
    openingFloatMinor: integer('opening_float_minor').notNull().default(0),
    /** Null while the shift runs; the close fills it with `closedBy` and the mode. */
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedBy: uuid('closed_by'),
    closeMode: text('close_mode', { enum: [...SHIFT_CLOSE_MODES] }),
    /** The reason a forced close carries; a normal close needs none. */
    closeReason: text('close_reason'),
    /** What the close counted per tender kind; null while the shift runs. */
    countedByKind: jsonb('counted_by_kind').$type<ShiftCountsJson>(),
    /** The Z report as it was printed, frozen once at close (M3-2). */
    zReport: jsonb('z_report').$type<ShiftZReportJson>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({ columns: [table.deviceId], foreignColumns: [devices.id] }),
    foreignKey({ columns: [table.openedBy], foreignColumns: [users.id] }),
    foreignKey({ columns: [table.closedBy], foreignColumns: [users.id] }),
    // One open shift per till: a second open on the same device is refused.
    uniqueIndex('shifts_device_open_key')
      .on(table.deviceId)
      .where(sql`${table.closedAt} is null`),
    index('shifts_tenant_idx').on(table.tenantId),
    index('shifts_branch_opened_idx').on(table.branchId, table.openedAt),
    check('shifts_float_nonnegative', sql`${table.openingFloatMinor} >= 0`),
    // The close travels as one fact: time, user and mode together or not at all.
    check(
      'shifts_close_parts_together',
      sql`(${table.closedAt} is null) = (${table.closedBy} is null)
        and (${table.closedAt} is null) = (${table.closeMode} is null)`,
    ),
    check(
      'shifts_close_mode_known',
      sql`${table.closeMode} is null or ${table.closeMode} in (${inList(SHIFT_CLOSE_MODES)})`,
    ),
    // A forced close names why; a counted close may close in silence.
    check(
      'shifts_forced_needs_reason',
      sql`${table.closeMode} is distinct from 'forced'
        or (${table.closeReason} is not null and ${table.closeReason} <> '')`,
    ),
    // The Z report is born with the close, not before and not after.
    check(
      'shifts_report_at_close',
      sql`(${table.closedAt} is null) = (${table.zReport} is null)`,
    ),
  ],
);

/**
 * One hand-operated event on the drawer: cash taken in or paid out with a
 * reason and an approval, or the drawer opened with nothing moving. Written
 * once, never edited; the shift's expected cash is the float plus the ins
 * minus the outs plus the cash sales, and every row here is part of that sum.
 */
export const cashMovements = pgTable(
  'cash_movements',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    /** The shift the movement belongs to; closed shifts take no more. */
    shiftId: uuid('shift_id').notNull(),
    kind: text('kind', {
      enum: ['cash_in', 'cash_out', 'drawer_open'],
    }).notNull(),
    /** Money that moved: the ins and outs carry it, an open moves none. */
    amountMinor: integer('amount_minor').notNull(),
    /** Why the money moved; an opening of the drawer may move nothing. */
    reason: text('reason'),
    /** The user whose PIN approved the movement, as `ApprovalService` answered. */
    approverId: uuid('approver_id').notNull(),
    deviceId: uuid('device_id'),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({ columns: [table.shiftId], foreignColumns: [shifts.id] }),
    foreignKey({ columns: [table.approverId], foreignColumns: [users.id] }),
    foreignKey({ columns: [table.deviceId], foreignColumns: [devices.id] }),
    foreignKey({ columns: [table.createdBy], foreignColumns: [users.id] }),
    index('cash_movements_tenant_idx').on(table.tenantId),
    index('cash_movements_shift_idx').on(table.shiftId),
    index('cash_movements_branch_created_idx').on(
      table.branchId,
      table.createdAt,
    ),
    check(
      'cash_movements_kind_known',
      sql`${table.kind} in ('cash_in', 'cash_out', 'drawer_open')`,
    ),
    // Money moves with a named why; the drawer alone opens empty-handed.
    check(
      'cash_movements_money_rules',
      sql`(${table.kind} in ('cash_in', 'cash_out') and ${table.amountMinor} > 0
            and ${table.reason} is not null and ${table.reason} <> '')
        or (${table.kind} = 'drawer_open' and ${table.amountMinor} = 0)`,
    ),
  ],
);
