import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { createdAt, id, tenantId, updatedAt } from './columns.js';
import { users } from './identity.js';
import { orders } from './orders.js';
import { branches, tenants } from './tenancy.js';

export const floorZones = pgTable(
  'floor_zones',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    name: text('name').notNull(),
    sort: integer('sort').notNull().default(0),
    isActive: integer('is_active').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    index('floor_zones_branch_idx').on(table.branchId),
  ],
);

export const floorTables = pgTable(
  'floor_tables',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    zoneId: uuid('zone_id').notNull(),
    number: text('number').notNull(),
    seats: integer('seats').notNull().default(4),
    state: text('state', {
      enum: ['available', 'occupied', 'reserved', 'unavailable'],
    })
      .notNull()
      .default('available'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({ columns: [table.zoneId], foreignColumns: [floorZones.id] }),
    uniqueIndex('floor_tables_branch_number_key').on(
      table.branchId,
      table.number,
    ),
    index('floor_tables_zone_idx').on(table.zoneId),
    check('floor_tables_seats_positive', sql`${table.seats} > 0`),
  ],
);

export const tableSessions = pgTable(
  'table_sessions',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    tableId: uuid('table_id').notNull(),
    waiterId: uuid('waiter_id').notNull(),
    orderId: uuid('order_id'),
    status: text('status', { enum: ['open', 'closed'] })
      .notNull()
      .default('open'),
    openedAt: timestamp('opened_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({ columns: [table.tableId], foreignColumns: [floorTables.id] }),
    foreignKey({ columns: [table.waiterId], foreignColumns: [users.id] }),
    foreignKey({ columns: [table.orderId], foreignColumns: [orders.id] }),
    index('table_sessions_table_status_idx').on(table.tableId, table.status),
  ],
);
