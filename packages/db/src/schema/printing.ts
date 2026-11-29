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
  uuid,
} from 'drizzle-orm/pg-core';

import type { JsonValue } from '../types.js';
import type { BilingualName } from './catalog.js';
import { createdAt, id, tenantId, updatedAt } from './columns.js';
import { orders } from './orders.js';
import { printers } from './settings.js';
import { branches, tenants } from './tenancy.js';

/**
 * The print queue (M2-3, worker in M2-12): every invoice, kitchen ticket,
 * drawer kick and report is a permanent row before it is bytes on a wire. The
 * worker picks queued jobs in creation order, marks them `printing`, and on
 * failure backs off exponentially — the row keeps its attempts and its last
 * error, and a job is never deleted: the history of what printed is the
 * branch's answer to "the customer says the receipt never came".
 */

/** What a job renders, as the worker reads it at print time (§5.11). */
export interface PrintJobPayloadJson {
  /** The receipt prints the order as its row holds it; nothing else names an order. */
  orderNumber?: string;
  /** The bilingual title a test page or a report prints above its body. */
  title?: BilingualName;
  /** Free per-kind content, kept small: the heavy data lives in its tables. */
  extra?: JsonValue;
}

export const printJobs = pgTable(
  'print_jobs',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    /**
     * The printer the job goes to; null lets the worker resolve the branch's
     * current default for the job's purpose at print time (M2-12) — a sale
     * made before a printer was configured still queues, and fixing the
     * settings rescues the waiting job. A test page names its printer here.
     */
    printerId: uuid('printer_id'),
    /** The order the job prints; a test page and a drawer kick print none. */
    orderId: uuid('order_id'),
    kind: text('kind', {
      enum: ['receipt', 'kitchen', 'drawer', 'test', 'report'],
    }).notNull(),
    /** What the worker renders at print time; the receipt draws from the order row. */
    payload: jsonb('payload')
      .$type<PrintJobPayloadJson>()
      .notNull()
      .default({}),
    status: text('status', { enum: ['queued', 'printing', 'done', 'failed'] })
      .notNull()
      .default('queued'),
    attempts: integer('attempts').notNull().default(0),
    /** When the worker may try again; null means now. Backoff sets it forward. */
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    lastError: text('last_error'),
    printedAt: timestamp('printed_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({ columns: [table.printerId], foreignColumns: [printers.id] }),
    foreignKey({
      columns: [table.orderId],
      foreignColumns: [orders.id],
    }).onDelete('cascade'),
    index('print_jobs_tenant_idx').on(table.tenantId),
    // The worker polls its branch's queue here, in order and one status at a time.
    index('print_jobs_branch_status_idx').on(table.branchId, table.status),
    index('print_jobs_branch_created_idx').on(table.branchId, table.createdAt),
    index('print_jobs_order_idx').on(table.orderId),
    // No uniqueness on (order, kind): a reprint is a legitimate second receipt
    // job, and each attempt keeps its own row and its own outcome.
    check(
      'print_jobs_kind_known',
      sql`${table.kind} in ('receipt', 'kitchen', 'drawer', 'test', 'report')`,
    ),
    check(
      'print_jobs_status_known',
      sql`${table.status} in ('queued', 'printing', 'done', 'failed')`,
    ),
    check('print_jobs_attempts_nonnegative', sql`${table.attempts} >= 0`),
  ],
);
