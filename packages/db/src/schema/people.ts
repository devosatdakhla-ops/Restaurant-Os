import {
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import { createdAt, id, tenantId } from './columns.js';
import { users } from './identity.js';
import { orders } from './orders.js';
import { branches, tenants } from './tenancy.js';

export const customers = pgTable(
  'customers',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    name: text('name').notNull(),
    phone: text('phone'),
    email: text('email'),
    address: text('address'),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    index('customers_branch_phone_idx').on(table.branchId, table.phone),
  ],
);

export const attendanceRecords = pgTable(
  'attendance_records',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    employeeId: uuid('employee_id').notNull(),
    kind: text('kind', {
      enum: ['clock_in', 'clock_out', 'break_start', 'break_end'],
    }).notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({ columns: [table.employeeId], foreignColumns: [users.id] }),
  ],
);

export const deliveries = pgTable(
  'deliveries',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    orderId: uuid('order_id').notNull(),
    customerId: uuid('customer_id'),
    status: text('status', {
      enum: ['pending', 'assigned', 'in_transit', 'delivered', 'cancelled'],
    })
      .notNull()
      .default('pending'),
    driverId: uuid('driver_id'),
    feeMinor: integer('fee_minor').notNull().default(0),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({ columns: [table.customerId], foreignColumns: [customers.id] }),
    foreignKey({ columns: [table.driverId], foreignColumns: [users.id] }),
    foreignKey({ columns: [table.orderId], foreignColumns: [orders.id] }),
  ],
);
