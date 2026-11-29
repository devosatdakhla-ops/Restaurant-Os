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
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { archivedAt, createdAt, id, tenantId, updatedAt } from './columns.js';
import { branches, tenants } from './tenancy.js';

/**
 * A display name kept in one column: Arabic is mandatory because the floor
 * works in it, French is optional because the menus of Casablanca ask for it.
 * One column keeps the tables small and the queries of the cashier one read.
 */
export interface BilingualName {
  ar: string;
  fr?: string;
}

/** Rejects a jsonb name that has no Arabic text, whatever else it may carry. */
const nameHasArabic = (name: SQLWrapper) =>
  check(
    'name_has_arabic',
    sql`(${name} ->> 'ar') is not null and (${name} ->> 'ar') <> ''`,
  );

/**
 * A VAT rate, in basis points: 1000 means 10 %, and 10000 is the ceiling of
 * 100 %. Selling prices are tax-inclusive, so a rate is all a line needs to
 * split its total into net and tax.
 */
export const taxRates = pgTable(
  'tax_rates',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    name: jsonb('name').$type<BilingualName>().notNull(),
    rateBp: integer('rate_bp').notNull(),
    /** New items take this rate by default, so the cashier never picks one. */
    isDefault: boolean('is_default').notNull().default(false),
    archivedAt: archivedAt(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    index('tax_rates_tenant_idx').on(table.tenantId),
    index('tax_rates_branch_archived_idx').on(table.branchId, table.archivedAt),
    check(
      'tax_rates_rate_bp_range',
      sql`${table.rateBp} >= 0 and ${table.rateBp} <= 10000`,
    ),
    nameHasArabic(table.name),
    // One active default per branch: a second would leave the picker guessing.
    uniqueIndex('tax_rates_branch_default_key')
      .on(table.branchId)
      .where(sql`${table.archivedAt} is null and ${table.isDefault}`),
  ],
);

/** A kitchen counter, such as grill or drinks, that KDS screens filter by. */
export const stations = pgTable(
  'stations',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    name: jsonb('name').$type<BilingualName>().notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: archivedAt(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    index('stations_tenant_idx').on(table.tenantId),
    index('stations_branch_archived_idx').on(table.branchId, table.archivedAt),
    nameHasArabic(table.name),
  ],
);

/** A group of items on the menu, in the order the cashier sees them. */
export const categories = pgTable(
  'categories',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    name: jsonb('name').$type<BilingualName>().notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: archivedAt(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    index('categories_tenant_idx').on(table.tenantId),
    index('categories_branch_archived_idx').on(
      table.branchId,
      table.archivedAt,
    ),
    nameHasArabic(table.name),
    // Two active categories with one Arabic name would be the same button twice.
    uniqueIndex('categories_branch_active_name_key')
      .on(table.branchId, sql`${table.name} ->> 'ar'`)
      .where(sql`${table.archivedAt} is null`),
  ],
);

/**
 * A thing the restaurant sells. A `simple` item is one button; a `combo` sells
 * with its `combo_groups` of choices. The price is tax-inclusive, in minor
 * units (centimes), because that is what the menu says and what the customer
 * pays. Items are archived, never deleted: past orders keep pointing at them.
 */
export const items = pgTable(
  'items',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    categoryId: uuid('category_id').notNull(),
    name: jsonb('name').$type<BilingualName>().notNull(),
    /**
     * The free text the editor carries, in either language, both optional —
     * unlike the name, no side is mandatory (M1-7).
     */
    description: jsonb('description').$type<Partial<BilingualName>>(),
    /** The URL the upload answered (M1-5); the menu does not carry it, the editor does. */
    imageUrl: text('image_url'),
    type: text('type', { enum: ['simple', 'combo'] })
      .notNull()
      .default('simple'),
    price: integer('price').notNull(),
    taxRateId: uuid('tax_rate_id').notNull(),
    /** Null for an item the kitchen never prepares, such as a bottled drink. */
    stationId: uuid('station_id'),
    /** The seconds the kitchen plans for this item; the KDS timer starts from it. */
    prepSeconds: integer('prep_seconds').notNull().default(0),
    sortOrder: integer('sort_order').notNull().default(0),
    /** Toggled at 86 for an item that ran out; archived stays the removal path. */
    isAvailable: boolean('is_available').notNull().default(true),
    archivedAt: archivedAt(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({
      columns: [table.categoryId],
      foreignColumns: [categories.id],
    }),
    foreignKey({ columns: [table.taxRateId], foreignColumns: [taxRates.id] }),
    foreignKey({ columns: [table.stationId], foreignColumns: [stations.id] }),
    index('items_tenant_idx').on(table.tenantId),
    index('items_branch_archived_idx').on(table.branchId, table.archivedAt),
    index('items_category_idx').on(table.categoryId),
    index('items_tax_rate_idx').on(table.taxRateId),
    index('items_station_idx').on(table.stationId),
    // The column is `text` in SQL, so the database, not only TypeScript, holds the two words.
    check('items_type_known', sql`${table.type} in ('simple', 'combo')`),
    check('items_price_nonnegative', sql`${table.price} >= 0`),
    check('items_prep_seconds_nonnegative', sql`${table.prepSeconds} >= 0`),
    nameHasArabic(table.name),
  ],
);

/** A question the cashier answers when an item is ordered, such as cooking or extras. */
export const modifierGroups = pgTable(
  'modifier_groups',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    name: jsonb('name').$type<BilingualName>().notNull(),
    /** 0 or more; 1 makes the question unavoidable before the line is added. */
    minSelections: integer('min_selections').notNull().default(0),
    /** Null means as many as the options allow. */
    maxSelections: integer('max_selections'),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: archivedAt(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    index('modifier_groups_tenant_idx').on(table.tenantId),
    index('modifier_groups_branch_archived_idx').on(
      table.branchId,
      table.archivedAt,
    ),
    check('modifier_groups_min_nonnegative', sql`${table.minSelections} >= 0`),
    check(
      'modifier_groups_max_positive',
      sql`${table.maxSelections} is null or ${table.maxSelections} >= 1`,
    ),
    check(
      'modifier_groups_min_within_max',
      sql`${table.maxSelections} is null or ${table.minSelections} <= ${table.maxSelections}`,
    ),
    nameHasArabic(table.name),
  ],
);

/** Which groups an item asks about, and in which order on the item screen. */
export const itemModifierGroups = pgTable(
  'item_modifier_groups',
  {
    itemId: uuid('item_id').notNull(),
    modifierGroupId: uuid('modifier_group_id').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.itemId, table.modifierGroupId] }),
    foreignKey({
      columns: [table.itemId],
      foreignColumns: [items.id],
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.modifierGroupId],
      foreignColumns: [modifierGroups.id],
    }).onDelete('cascade'),
    index('item_modifier_groups_group_idx').on(table.modifierGroupId),
  ],
);

/**
 * One answer inside a modifier group, with what it adds to the line price and
 * where the kitchen prepares it. The station is optional: an option inherits
 * the item's station when the answer needs no separate counter, and points at
 * one when "add fries" belongs to the fryer while the sandwich belongs to the
 * grill (M1-4).
 */
export const modifierOptions = pgTable(
  'modifier_options',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    modifierGroupId: uuid('modifier_group_id').notNull(),
    name: jsonb('name').$type<BilingualName>().notNull(),
    /**
     * In minor units, and allowed negative: a "without salad" that costs less
     * is a promise the kitchen and the receipt both have to keep.
     */
    priceDelta: integer('price_delta').notNull().default(0),
    /** Null for an answer the item's own station already covers. */
    stationId: uuid('station_id'),
    /** Toggled at 86 for an answer that ran out, like the item's own flag (M2-9). */
    isAvailable: boolean('is_available').notNull().default(true),
    /** Pre-selected when the item screen opens, so the common answer is one tap. */
    isDefault: boolean('is_default').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: archivedAt(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({
      columns: [table.modifierGroupId],
      foreignColumns: [modifierGroups.id],
    }),
    foreignKey({ columns: [table.stationId], foreignColumns: [stations.id] }),
    index('modifier_options_tenant_idx').on(table.tenantId),
    index('modifier_options_branch_archived_idx').on(
      table.branchId,
      table.archivedAt,
    ),
    index('modifier_options_group_idx').on(table.modifierGroupId),
    index('modifier_options_station_idx').on(table.stationId),
    // One pre-selected answer per active group: a second would leave the item
    // screen with two answers already ticked.
    uniqueIndex('modifier_options_group_default_key')
      .on(table.modifierGroupId)
      .where(sql`${table.archivedAt} is null and ${table.isDefault}`),
    nameHasArabic(table.name),
  ],
);

/**
 * One part of a combo, such as "choose a side". `comboItemId` must point at an
 * item of type `combo`; a check cannot reach another table, so the API holds
 * that rule.
 */
export const comboGroups = pgTable(
  'combo_groups',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    comboItemId: uuid('combo_item_id').notNull(),
    name: jsonb('name').$type<BilingualName>().notNull(),
    minSelections: integer('min_selections').notNull().default(1),
    maxSelections: integer('max_selections'),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: archivedAt(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({
      columns: [table.comboItemId],
      foreignColumns: [items.id],
    }).onDelete('cascade'),
    index('combo_groups_tenant_idx').on(table.tenantId),
    index('combo_groups_branch_archived_idx').on(
      table.branchId,
      table.archivedAt,
    ),
    index('combo_groups_item_idx').on(table.comboItemId),
    check('combo_groups_min_nonnegative', sql`${table.minSelections} >= 0`),
    check(
      'combo_groups_max_positive',
      sql`${table.maxSelections} is null or ${table.maxSelections} >= 1`,
    ),
    check(
      'combo_groups_min_within_max',
      sql`${table.maxSelections} is null or ${table.minSelections} <= ${table.maxSelections}`,
    ),
    nameHasArabic(table.name),
  ],
);

/**
 * What may fill a combo group, and what a dearer choice adds to the price.
 * The choice is a `simple` item: the API refuses a combo as a component, which
 * is what keeps a meal from ever containing itself — directly, or through
 * another meal (M1-4). One choice per group is the default, pre-selected so
 * the common combo rings up in one tap.
 */
export const comboGroupItems = pgTable(
  'combo_group_items',
  {
    comboGroupId: uuid('combo_group_id').notNull(),
    itemId: uuid('item_id').notNull(),
    priceDelta: integer('price_delta').notNull().default(0),
    isDefault: boolean('is_default').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.comboGroupId, table.itemId] }),
    foreignKey({
      columns: [table.comboGroupId],
      foreignColumns: [comboGroups.id],
    }).onDelete('cascade'),
    foreignKey({ columns: [table.itemId], foreignColumns: [items.id] }),
    index('combo_group_items_item_idx').on(table.itemId),
    // One pre-selected choice per group: a second would leave the cashier
    // screen guessing what the combo opens with.
    uniqueIndex('combo_group_items_group_default_key')
      .on(table.comboGroupId)
      .where(sql`${table.isDefault}`),
  ],
);
