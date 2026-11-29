import { sql, type SQLWrapper } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import type { BilingualName } from './catalog.js';
import { stations } from './catalog.js';
import { archivedAt, createdAt, id, tenantId, updatedAt } from './columns.js';
import { devices } from './identity.js';
import { branches, tenants } from './tenancy.js';

/** Rejects a jsonb name that has no Arabic text, whatever else it may carry. */
const nameHasArabic = (name: SQLWrapper) =>
  check(
    'name_has_arabic',
    sql`(${name} ->> 'ar') is not null and (${name} ->> 'ar') <> ''`,
  );

/**
 * A way the customer pays, such as cash or card. `kind` is what the X and Z
 * reports group by, `opensDrawer` is what a cash tender does to the drawer,
 * and `requiresReference` is what a card slip leaves behind.
 */
export const tenderTypes = pgTable(
  'tender_types',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    /** Stable key, such as `cash`. Code refers to keys, never to display names. */
    key: text('key').notNull(),
    name: jsonb('name').$type<BilingualName>().notNull(),
    kind: text('kind', { enum: ['cash', 'card', 'other'] })
      .notNull()
      .default('other'),
    opensDrawer: boolean('opens_drawer').notNull().default(false),
    requiresReference: boolean('requires_reference').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: archivedAt(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    index('tender_types_tenant_idx').on(table.tenantId),
    index('tender_types_branch_archived_idx').on(
      table.branchId,
      table.archivedAt,
    ),
    // One active row per key, so the payment screen shows every tender once.
    uniqueIndex('tender_types_branch_active_key')
      .on(table.branchId, table.key)
      .where(sql`${table.archivedAt} is null`),
    check(
      'tender_types_kind_known',
      sql`${table.kind} in ('cash', 'card', 'other')`,
    ),
    nameHasArabic(table.name),
  ],
);

/**
 * A printer the branch server reaches. The `dummy` channel prints nowhere and
 * answers everything, so the system runs before the hardware exists; `tcp` is
 * the kitchen-and-receipt reality on port 9100; `usb` arrives with hardware.
 */
export const printers = pgTable(
  'printers',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    /** A label the manager gave the device, not a display name on a menu. */
    name: text('name').notNull(),
    channel: text('channel', { enum: ['tcp', 'usb', 'dummy'] }).notNull(),
    /** `host:port` for `tcp`; nothing for the `dummy` channel and, for now, `usb`. */
    address: text('address'),
    purpose: text('purpose', { enum: ['receipt', 'kitchen'] })
      .notNull()
      .default('receipt'),
    /**
     * The printer a purpose falls back to: receipts go to the default receipt
     * printer, and a kitchen ticket with no station printer goes to the
     * default kitchen printer. One active default per purpose (M1-5).
     */
    isDefault: boolean('is_default').notNull().default(false),
    /** A kitchen printer serves one station; null means it serves them all. */
    stationId: uuid('station_id'),
    copies: integer('copies').notNull().default(1),
    archivedAt: archivedAt(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({ columns: [table.stationId], foreignColumns: [stations.id] }),
    index('printers_tenant_idx').on(table.tenantId),
    index('printers_branch_archived_idx').on(table.branchId, table.archivedAt),
    check(
      'printers_channel_known',
      sql`${table.channel} in ('tcp', 'usb', 'dummy')`,
    ),
    check(
      'printers_purpose_known',
      sql`${table.purpose} in ('receipt', 'kitchen')`,
    ),
    check(
      'printers_copies_range',
      sql`${table.copies} >= 1 and ${table.copies} <= 4`,
    ),
    check(
      'printers_tcp_needs_address',
      sql`${table.channel} <> 'tcp' or ${table.address} is not null`,
    ),
    // One active default per purpose, so the print queue always knows where a
    // receipt or a kitchen ticket goes without asking.
    uniqueIndex('printers_branch_active_default')
      .on(table.branchId, table.purpose)
      .where(sql`${table.isDefault} and ${table.archivedAt} is null`),
  ],
);

/** A kitchen display screen and what it shows, kept apart from its login device. */
export const kdsDevices = pgTable(
  'kds_devices',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    name: text('name').notNull(),
    /** Null shows every station; otherwise the screen belongs to one counter. */
    stationId: uuid('station_id'),
    /** The row in `devices` this screen signs in from, once it is registered. */
    deviceId: uuid('device_id'),
    archivedAt: archivedAt(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({ columns: [table.stationId], foreignColumns: [stations.id] }),
    foreignKey({ columns: [table.deviceId], foreignColumns: [devices.id] }),
    index('kds_devices_tenant_idx').on(table.tenantId),
    index('kds_devices_branch_archived_idx').on(
      table.branchId,
      table.archivedAt,
    ),
  ],
);

/**
 * The settings of one branch: what the invoice prints, what the rules limit,
 * and how its numbers are formed. Written as a new active row while the old
 * one is archived, so every change leaves the previous values behind it.
 */
export const branchSettings = pgTable(
  'branch_settings',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    /** The legal identity printed on the invoice, as Moroccan receipts carry it. */
    legalName: text('legal_name'),
    ice: text('ice'),
    ifNumber: text('if_number'),
    rcNumber: text('rc_number'),
    cnssNumber: text('cnss_number'),
    address: text('address'),
    phone: text('phone'),
    /** The two free texts of the invoice: one above the lines, one at the bottom. */
    invoiceHeader: text('invoice_header'),
    invoiceFooter: text('invoice_footer'),
    /** A manual discount above this share, in basis points, is refused. */
    discountMaxBp: integer('discount_max_bp').notNull().default(1000),
    /** Closing a shift whose cash differs from the expected total above this, in minor units, needs approval. */
    cashVarianceLimitMinor: integer('cash_variance_limit_minor')
      .notNull()
      .default(5000),
    /** Selling without an open shift on the till is refused while this stands, which is the default. */
    requireOpenShift: boolean('require_open_shift').notNull().default(true),
    /** `{BRANCH}`, `{YYYYMMDD}` and `{SEQ:00000}` are the parts the numbering fills. */
    invoiceNumberTemplate: text('invoice_number_template')
      .notNull()
      .default('{BRANCH}-{YYYYMMDD}-{SEQ:00000}'),
    archivedAt: archivedAt(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    index('branch_settings_tenant_idx').on(table.tenantId),
    index('branch_settings_branch_archived_idx').on(
      table.branchId,
      table.archivedAt,
    ),
    // Exactly one live settings row per branch; the archive keeps the old ones.
    uniqueIndex('branch_settings_branch_active_key')
      .on(table.branchId)
      .where(sql`${table.archivedAt} is null`),
    check(
      'branch_settings_discount_max_bp_range',
      sql`${table.discountMaxBp} >= 0 and ${table.discountMaxBp} <= 10000`,
    ),
    check(
      'branch_settings_cash_variance_nonnegative',
      sql`${table.cashVarianceLimitMinor} >= 0`,
    ),
  ],
);
