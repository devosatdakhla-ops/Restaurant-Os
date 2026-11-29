import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import type { BilingualName } from './catalog.js';
import { items } from './catalog.js';
import { archivedAt, createdAt, id, tenantId, updatedAt } from './columns.js';
import { users } from './identity.js';
import { branches, tenants } from './tenancy.js';

export const inventoryUnits = pgTable(
  'inventory_units',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    code: text('code').notNull(),
    name: jsonb('name').$type<BilingualName>().notNull(),
    baseFactor: numeric('base_factor', { precision: 18, scale: 6 })
      .notNull()
      .default('1'),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    uniqueIndex('inventory_units_branch_code_key').on(
      table.branchId,
      table.code,
    ),
  ],
);

export const inventoryMaterials = pgTable(
  'inventory_materials',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    name: jsonb('name').$type<BilingualName>().notNull(),
    sku: text('sku'),
    unitId: uuid('unit_id').notNull(),
    reorderLevel: numeric('reorder_level', { precision: 18, scale: 4 })
      .notNull()
      .default('0'),
    archivedAt: archivedAt(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({
      columns: [table.unitId],
      foreignColumns: [inventoryUnits.id],
    }),
    uniqueIndex('inventory_materials_branch_sku_key')
      .on(table.branchId, table.sku)
      .where(sql`${table.sku} is not null`),
    index('inventory_materials_branch_idx').on(table.branchId),
  ],
);

export const inventoryBalances = pgTable(
  'inventory_balances',
  {
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    materialId: uuid('material_id').notNull(),
    quantity: numeric('quantity', { precision: 18, scale: 4 })
      .notNull()
      .default('0'),
    averageCostMinor: integer('average_cost_minor').notNull().default(0),
    updatedAt: updatedAt(),
  },
  (table) => [
    primaryKey({ columns: [table.branchId, table.materialId] }),
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({
      columns: [table.materialId],
      foreignColumns: [inventoryMaterials.id],
    }),
  ],
);

export const inventoryMovements = pgTable(
  'inventory_movements',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    materialId: uuid('material_id').notNull(),
    kind: text('kind', {
      enum: ['receive', 'issue', 'transfer', 'waste', 'adjust', 'count'],
    }).notNull(),
    quantity: numeric('quantity', { precision: 18, scale: 4 }).notNull(),
    unitCostMinor: integer('unit_cost_minor'),
    reason: text('reason'),
    referenceId: uuid('reference_id'),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({
      columns: [table.materialId],
      foreignColumns: [inventoryMaterials.id],
    }),
    foreignKey({ columns: [table.createdBy], foreignColumns: [users.id] }),
    index('inventory_movements_material_idx').on(
      table.materialId,
      table.createdAt,
    ),
    check('inventory_movement_quantity_nonzero', sql`${table.quantity} <> 0`),
  ],
);

export const inventoryRecipes = pgTable(
  'inventory_recipes',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    itemId: uuid('item_id').notNull(),
    materialId: uuid('material_id').notNull(),
    quantity: numeric('quantity', { precision: 18, scale: 4 }).notNull(),
    unitId: uuid('unit_id').notNull(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({ columns: [table.itemId], foreignColumns: [items.id] }),
    foreignKey({
      columns: [table.materialId],
      foreignColumns: [inventoryMaterials.id],
    }),
    foreignKey({
      columns: [table.unitId],
      foreignColumns: [inventoryUnits.id],
    }),
    uniqueIndex('inventory_recipes_item_material_key').on(
      table.itemId,
      table.materialId,
    ),
    check('inventory_recipe_quantity_positive', sql`${table.quantity} > 0`),
  ],
);

export const inventorySuppliers = pgTable(
  'inventory_suppliers',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    name: text('name').notNull(),
    phone: text('phone'),
    email: text('email'),
    archivedAt: archivedAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
  ],
);

export const inventoryPurchaseOrders = pgTable(
  'inventory_purchase_orders',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    supplierId: uuid('supplier_id').notNull(),
    status: text('status', {
      enum: ['draft', 'approved', 'received', 'cancelled'],
    })
      .notNull()
      .default('draft'),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({
      columns: [table.supplierId],
      foreignColumns: [inventorySuppliers.id],
    }),
    foreignKey({ columns: [table.createdBy], foreignColumns: [users.id] }),
  ],
);

export const inventoryPurchaseLines = pgTable(
  'inventory_purchase_lines',
  {
    id: id(),
    purchaseOrderId: uuid('purchase_order_id').notNull(),
    materialId: uuid('material_id').notNull(),
    quantity: numeric('quantity', { precision: 18, scale: 4 }).notNull(),
    unitCostMinor: integer('unit_cost_minor').notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.purchaseOrderId],
      foreignColumns: [inventoryPurchaseOrders.id],
    }),
    foreignKey({
      columns: [table.materialId],
      foreignColumns: [inventoryMaterials.id],
    }),
  ],
);
