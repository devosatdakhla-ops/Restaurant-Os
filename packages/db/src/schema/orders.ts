import { LINE_STATUSES, ORDER_STATUSES } from '@ros/shared/order/order-state';
import { PAYMENT_STATUSES } from '@ros/shared/order/payment-state';
import { sql, type SQLWrapper } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import type { BilingualName } from './catalog.js';
import { items, stations, taxRates } from './catalog.js';
import { createdAt, id, tenantId, updatedAt } from './columns.js';
import { devices, users } from './identity.js';
import { tenderTypes } from './settings.js';
import { shifts } from './shifts.js';
import { branches, tenants } from './tenancy.js';

/**
 * The orders that were sold and the money that moved for them (M2-3). Every
 * money column is `integer` minor units, every price and name on a line is a
 * snapshot taken at sale time, so a receipt drawn next month prints what the
 * customer actually paid — not what the menu says today.
 */

/** Rejects a jsonb name that has no Arabic text, whatever else it may carry. */
const nameHasArabic = (name: SQLWrapper) =>
  check(
    'name_has_arabic',
    sql`(${name} ->> 'ar') is not null and (${name} ->> 'ar') <> ''`,
  );

/** Builds the `in (...)` list of a check from the domain constants themselves. */
const inList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

/** The discount an order was sold with, as the cart carried it (M2-2). */
export type OrderDiscountJson =
  | { kind: 'percent'; percentBp: number }
  | { kind: 'amount'; amountMinor: number };

/** One rate of the per-rate tax summary the receipt prints. */
export interface OrderTaxRateSummaryJson {
  taxRateId: string;
  taxRateBp: number;
  grossMinor: number;
  discountMinor: number;
  netMinor: number;
  taxMinor: number;
}

/** A chosen modifier option, as priced at sale time (M2-2). */
export interface OrderLineOptionJson {
  modifierGroupId: string;
  optionId: string;
  name: BilingualName;
  priceDelta: number;
  /** The option's own counter, or null for the item's station. */
  stationId: string | null;
}

/** A combo choice as priced or defaulted at sale time (M2-2). */
export interface OrderLineComboChoiceJson {
  comboGroupId: string;
  itemId: string;
  name: BilingualName;
  priceDelta: number;
  /** The choice's own counter, or null for the combo item's station. */
  stationId: string | null;
}

/** One line's share of a partial refund (M2-6). */
export interface RefundLineJson {
  orderLineId: string;
  amountMinor: number;
}

/**
 * A counter of numbers for one branch, one purpose, one day (§5.10): the
 * invoice sequence lives here, allocated inside the order transaction by
 * `INSERT … ON CONFLICT DO UPDATE SET value = value + 1 RETURNING value`, so
 * two cashiers placing at once take two numbers and neither waits. The row is
 * created with `value` 1 directly, and incremented on the conflict path.
 */
export const sequences = pgTable(
  'sequences',
  {
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    /** What the counter counts, such as `invoice` for invoice numbers. */
    scope: text('scope').notNull(),
    /** `YYYYMMDD`, the same shape the invoice template's `{YYYYMMDD}` fills. */
    day: text('day').notNull(),
    value: integer('value').notNull().default(0),
    updatedAt: updatedAt(),
  },
  (table) => [
    primaryKey({ columns: [table.branchId, table.scope, table.day] }),
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    check('sequences_scope_known', sql`${table.scope} in ('invoice')`),
    check('sequences_day_yyyymmdd', sql`${table.day} ~ '^[0-9]{8}$'`),
    check('sequences_value_nonnegative', sql`${table.value} >= 0`),
  ],
);

/**
 * One order, placed or parked. A parked cart carries its priced totals but no
 * invoice number and no payment; placing fills the invoice in the transaction
 * that also takes the sequence. The status machine lives in `@ros/shared`
 * (M2-1) — the column holds only what it let through.
 */
export const orders = pgTable(
  'orders',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    /** The invoice number as the branch template formed it; parked carts have none. */
    invoiceNumber: text('invoice_number'),
    /** The raw sequence value inside that number; the screens' short number. */
    invoiceValue: integer('invoice_value'),
    status: text('status', { enum: [...ORDER_STATUSES] })
      .notNull()
      .default('parked'),
    orderType: text('order_type', {
      enum: ['dine_in', 'takeaway', 'delivery'],
    }).notNull(),
    tableNumber: text('table_number'),
    tableId: uuid('table_id'),
    /** The delivery customer, taken at sale time and printed on the receipt. */
    deliveryName: text('delivery_name'),
    deliveryPhone: text('delivery_phone'),
    deliveryAddress: text('delivery_address'),
    // The priced totals, as the engine answered at sale time. All minor units.
    grossMinor: integer('gross_minor').notNull().default(0),
    discountMinor: integer('discount_minor').notNull().default(0),
    netMinor: integer('net_minor').notNull().default(0),
    taxMinor: integer('tax_minor').notNull().default(0),
    totalMinor: integer('total_minor').notNull().default(0),
    /** The discount that produced those totals, for the audit and the Z report. */
    discount: jsonb('discount').$type<OrderDiscountJson>(),
    /** The per-rate tax summary the receipt prints, as priced at sale time. */
    taxByRate: jsonb('tax_by_rate').$type<OrderTaxRateSummaryJson[]>(),
    quantityTotal: integer('quantity_total').notNull().default(0),
    /** The longest prep among the lines: when the kitchen plans to finish. */
    prepSecondsMax: integer('prep_seconds_max').notNull().default(0),
    // The payment ledger, computed from the numbers (M2-1) and stored with them.
    paymentStatus: text('payment_status', { enum: [...PAYMENT_STATUSES] })
      .notNull()
      .default('unpaid'),
    paidMinor: integer('paid_minor').notNull().default(0),
    refundedMinor: integer('refunded_minor').notNull().default(0),
    /** The key the POS sent with `place`; a replay with the same key finds this row. */
    idempotencyKey: text('idempotency_key'),
    /** The device that created the order, for the audit and the shift (M3). */
    deviceId: uuid('device_id'),
    createdBy: uuid('created_by'),
    /** The shift the order sold in, filled at payment; the FK arrives with M3-1. */
    shiftId: uuid('shift_id'),
    /** When the order went to the kitchen; parked carts have none. */
    sentAt: timestamp('sent_at', { withTimezone: true }),
    readyAt: timestamp('ready_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    /** The reason a void carries; the database refuses a voided order without one. */
    voidReason: text('void_reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({ columns: [table.deviceId], foreignColumns: [devices.id] }),
    foreignKey({ columns: [table.createdBy], foreignColumns: [users.id] }),
    // The shift an order sold in (M3-1): filled at payment, read by the Z report.
    foreignKey({ columns: [table.shiftId], foreignColumns: [shifts.id] }),
    index('orders_tenant_idx').on(table.tenantId),
    // The day's work is read by sent time: lists, the board, the reports.
    index('orders_branch_sent_idx').on(table.branchId, table.sentAt),
    index('orders_branch_shift_idx').on(table.branchId, table.shiftId),
    index('orders_branch_status_idx').on(table.branchId, table.status),
    // One invoice number inside the tenant, and only placed orders carry one.
    uniqueIndex('orders_tenant_invoice_key')
      .on(table.tenantId, table.invoiceNumber)
      .where(sql`${table.invoiceNumber} is not null`),
    // A replayed `place` with the same key lands on the first order, not a twin.
    uniqueIndex('orders_branch_idempotency_key')
      .on(table.branchId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} is not null`),
    check(
      'orders_status_known',
      sql`${table.status} in (${inList(ORDER_STATUSES)})`,
    ),
    check(
      'orders_type_known',
      sql`${table.orderType} in ('dine_in', 'takeaway', 'delivery')`,
    ),
    check(
      'orders_payment_status_known',
      sql`${table.paymentStatus} in (${inList(PAYMENT_STATUSES)})`,
    ),
    check(
      'orders_money_nonnegative',
      sql`${table.grossMinor} >= 0 and ${table.discountMinor} >= 0 and ${table.netMinor} >= 0
        and ${table.taxMinor} >= 0 and ${table.totalMinor} >= 0
        and ${table.paidMinor} >= 0 and ${table.refundedMinor} >= 0`,
    ),
    // The ledger rules of M2-1, held by the database too: the paid total never
    // passes the order total, and the refunded total never passes the paid.
    check(
      'orders_paid_within_total',
      sql`${table.paidMinor} <= ${table.totalMinor}`,
    ),
    check(
      'orders_refunded_within_paid',
      sql`${table.refundedMinor} <= ${table.paidMinor}`,
    ),
    check(
      'orders_dine_in_needs_table',
      sql`${table.orderType} <> 'dine_in' or ${table.tableNumber} is not null`,
    ),
    check(
      'orders_delivery_needs_customer',
      sql`${table.orderType} <> 'delivery' or (${table.deliveryName} is not null
        and ${table.deliveryPhone} is not null and ${table.deliveryAddress} is not null)`,
    ),
    check(
      'orders_customer_belongs_to_delivery',
      sql`${table.orderType} = 'delivery' or (${table.deliveryName} is null
        and ${table.deliveryPhone} is null and ${table.deliveryAddress} is null)`,
    ),
    check(
      'orders_takeaway_has_no_table',
      sql`${table.orderType} = 'dine_in' or ${table.tableNumber} is null`,
    ),
    // An invoice number and its sequence value come together or not at all.
    check(
      'orders_invoice_parts_together',
      sql`(${table.invoiceNumber} is null) = (${table.invoiceValue} is null)`,
    ),
    check(
      'orders_voided_needs_reason',
      sql`${table.status} <> 'voided' or ${table.voidReason} is not null`,
    ),
  ],
);

/**
 * One line of an order, with the sale-time snapshot (M2-3): the name as it
 * read, the unit price as it was, the tax rate as it stood — so a reprint and
 * a report both speak of the sale, not of the menu as it is today.
 */
export const orderLines = pgTable(
  'order_lines',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    orderId: uuid('order_id').notNull(),
    /** The line's place in the order, so a reprint keeps the order of the sale. */
    lineNo: integer('line_no').notNull(),
    kind: text('kind', { enum: ['item', 'delivery'] })
      .notNull()
      .default('item'),
    /** The item sold; the delivery fee line has none — its name travels alone. */
    itemId: uuid('item_id'),
    name: jsonb('name').$type<BilingualName>().notNull(),
    quantity: integer('quantity').notNull(),
    /** The unit price after options and combo choices, before discount and tax. */
    unitPriceMinor: integer('unit_price_minor').notNull(),
    /** The chosen options as priced: ids, names, deltas and their stations. */
    options: jsonb('options')
      .$type<OrderLineOptionJson[]>()
      .notNull()
      .default([]),
    /** The combo choices as priced or defaulted. */
    comboChoices: jsonb('combo_choices')
      .$type<OrderLineComboChoiceJson[]>()
      .notNull()
      .default([]),
    grossMinor: integer('gross_minor').notNull(),
    discountMinor: integer('discount_minor').notNull().default(0),
    netMinor: integer('net_minor').notNull(),
    taxMinor: integer('tax_minor').notNull(),
    taxRateId: uuid('tax_rate_id').notNull(),
    /** The rate as it stood at sale time; `tax_rates` may change tomorrow. */
    taxRateBp: integer('tax_rate_bp').notNull(),
    /** The item's kitchen counter; the delivery fee has none. */
    stationId: uuid('station_id'),
    prepSeconds: integer('prep_seconds').notNull().default(0),
    /** The kitchen line state (M2-1); parked cart lines wait in `pending`. */
    lineStatus: text('line_status', { enum: [...LINE_STATUSES] })
      .notNull()
      .default('pending'),
    /** When the line was bumped ready; null while it cooks or waits (M2-8). */
    readyAt: timestamp('ready_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    // A discarded parked cart takes its lines with it; placed orders never go.
    foreignKey({
      columns: [table.orderId],
      foreignColumns: [orders.id],
    }).onDelete('cascade'),
    foreignKey({ columns: [table.itemId], foreignColumns: [items.id] }),
    foreignKey({ columns: [table.taxRateId], foreignColumns: [taxRates.id] }),
    foreignKey({ columns: [table.stationId], foreignColumns: [stations.id] }),
    index('order_lines_tenant_idx').on(table.tenantId),
    index('order_lines_order_idx').on(table.orderId),
    // The KDS screen of a station reads its lines; a combo choice can name a
    // second station through its snapshot (M2-7), so the column is indexed too.
    index('order_lines_station_idx').on(table.stationId),
    uniqueIndex('order_lines_order_no_key').on(table.orderId, table.lineNo),
    check('order_lines_kind_known', sql`${table.kind} in ('item', 'delivery')`),
    check(
      'order_lines_status_known',
      sql`${table.lineStatus} in (${inList(LINE_STATUSES)})`,
    ),
    check('order_lines_quantity_positive', sql`${table.quantity} >= 1`),
    check(
      'order_lines_unit_price_nonnegative',
      sql`${table.unitPriceMinor} >= 0`,
    ),
    check(
      'order_lines_money_nonnegative',
      sql`${table.grossMinor} >= 0 and ${table.discountMinor} >= 0
        and ${table.netMinor} >= 0 and ${table.taxMinor} >= 0`,
    ),
    check(
      'order_lines_tax_rate_bp_range',
      sql`${table.taxRateBp} >= 0 and ${table.taxRateBp} <= 10000`,
    ),
    check(
      'order_lines_prep_seconds_nonnegative',
      sql`${table.prepSeconds} >= 0`,
    ),
    // The delivery fee line has no item; an item line always names its item.
    check(
      'order_lines_kind_matches_item',
      sql`(${table.kind} = 'delivery') = (${table.itemId} is null)`,
    ),
    nameHasArabic(table.name),
  ],
);

/**
 * One payment taken on an order. A payment is written once and never edited:
 * corrections travel the refund path. Cash records what the customer handed
 * over and what went back as change; the drawer flag rides with it (M2-6).
 */
export const payments = pgTable(
  'payments',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    orderId: uuid('order_id').notNull(),
    tenderTypeId: uuid('tender_type_id').notNull(),
    /** The tender kind at payment time, so reports never join to read the past. */
    kind: text('kind', { enum: ['cash', 'card', 'other'] }).notNull(),
    amountMinor: integer('amount_minor').notNull(),
    /** Cash only: what the customer handed over, and what came back. */
    tenderedMinor: integer('tendered_minor'),
    changeMinor: integer('change_minor'),
    /** Whether this payment opens the drawer; cash does, the others do not. */
    opensDrawer: boolean('opens_drawer').notNull().default(false),
    /** What a card slip leaves behind, when the tender asks for one. */
    reference: text('reference'),
    /** The shift the payment landed in, filled at payment; the FK comes with M3-1. */
    shiftId: uuid('shift_id'),
    deviceId: uuid('device_id'),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({
      columns: [table.orderId],
      foreignColumns: [orders.id],
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.tenderTypeId],
      foreignColumns: [tenderTypes.id],
    }),
    foreignKey({ columns: [table.deviceId], foreignColumns: [devices.id] }),
    foreignKey({ columns: [table.createdBy], foreignColumns: [users.id] }),
    // The shift the payment landed in (M3-1): the X and Z reports group by it.
    foreignKey({ columns: [table.shiftId], foreignColumns: [shifts.id] }),
    index('payments_tenant_idx').on(table.tenantId),
    index('payments_order_idx').on(table.orderId),
    index('payments_branch_created_idx').on(table.branchId, table.createdAt),
    index('payments_shift_idx').on(table.shiftId),
    check(
      'payments_kind_known',
      sql`${table.kind} in ('cash', 'card', 'other')`,
    ),
    check('payments_amount_positive', sql`${table.amountMinor} > 0`),
    // Cash alone hands over more than it owes; a card payment has neither.
    check(
      'payments_cash_tendered_covers_amount',
      sql`${table.tenderedMinor} is null or ${table.tenderedMinor} >= ${table.amountMinor}`,
    ),
    check(
      'payments_change_matches_tendered',
      sql`${table.changeMinor} is null or (${table.tenderedMinor} is not null
        and ${table.changeMinor} = ${table.tenderedMinor} - ${table.amountMinor})`,
    ),
    check(
      'payments_non_cash_has_no_tendered',
      sql`${table.kind} = 'cash' or (${table.tenderedMinor} is null and ${table.changeMinor} is null)`,
    ),
  ],
);

/**
 * One refund of money already taken (M2-6): whole or partial, by lines or by
 * amount, with the reason the approval demanded and the approver who gave it.
 * Written once; the order's ledger holds the running total.
 */
export const refunds = pgTable(
  'refunds',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    orderId: uuid('order_id').notNull(),
    /** The payment the money went back on; a whole-order refund names one. */
    paymentId: uuid('payment_id'),
    /** The tender kind the money went back on, when the refund names a payment. */
    kind: text('kind', { enum: ['cash', 'card', 'other'] }),
    /** The shift the refund happened in, filled at the act (M3-2). */
    shiftId: uuid('shift_id'),
    amountMinor: integer('amount_minor').notNull(),
    reason: text('reason').notNull(),
    /** The user whose PIN approved the refund, as `ApprovalService` answered. */
    approverId: uuid('approver_id').notNull(),
    /** The lines the refund covered with each share; null refunds the whole order. */
    lines: jsonb('lines').$type<RefundLineJson[]>(),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({
      columns: [table.orderId],
      foreignColumns: [orders.id],
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.paymentId],
      foreignColumns: [payments.id],
    }).onDelete('cascade'),
    // The refund's shift and kind (M3-2): the Z report reads the cash that
    // left the drawer from here, not from a guess.
    foreignKey({ columns: [table.shiftId], foreignColumns: [shifts.id] }),
    foreignKey({ columns: [table.approverId], foreignColumns: [users.id] }),
    foreignKey({ columns: [table.createdBy], foreignColumns: [users.id] }),
    index('refunds_tenant_idx').on(table.tenantId),
    index('refunds_order_idx').on(table.orderId),
    index('refunds_branch_created_idx').on(table.branchId, table.createdAt),
    index('refunds_shift_idx').on(table.shiftId),
    check('refunds_amount_positive', sql`${table.amountMinor} > 0`),
    check('refunds_reason_present', sql`${table.reason} <> ''`),
    // A refund that names a payment carries that payment's kind; one that
    // does not (a whole-order refund across mixed tenders) names neither.
    check(
      'refunds_kind_with_payment',
      sql`(${table.paymentId} is null) = (${table.kind} is null)`,
    ),
  ],
);
