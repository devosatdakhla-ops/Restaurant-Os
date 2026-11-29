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

import { id, tenantId } from './columns.js';
import { users } from './identity.js';
import { branches, tenants } from './tenancy.js';

export const accountingAccounts = pgTable(
  'accounting_accounts',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    type: text('type', {
      enum: ['asset', 'liability', 'equity', 'revenue', 'expense'],
    }).notNull(),
    parentId: uuid('parent_id'),
    isSystem: integer('is_system').notNull().default(0),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({ columns: [table.parentId], foreignColumns: [table.id] }),
    uniqueIndex('accounting_accounts_branch_code_key').on(
      table.branchId,
      table.code,
    ),
  ],
);

export const accountingPeriods = pgTable(
  'accounting_periods',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    startDate: text('start_date').notNull(),
    endDate: text('end_date').notNull(),
    status: text('status', { enum: ['open', 'closed'] })
      .notNull()
      .default('open'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedBy: uuid('closed_by'),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({ columns: [table.closedBy], foreignColumns: [users.id] }),
  ],
);

export const accountingJournals = pgTable(
  'accounting_journals',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    periodId: uuid('period_id'),
    sourceType: text('source_type').notNull(),
    sourceId: uuid('source_id').notNull(),
    description: text('description').notNull(),
    postedAt: timestamp('posted_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({
      columns: [table.periodId],
      foreignColumns: [accountingPeriods.id],
    }),
    uniqueIndex('accounting_journals_source_key').on(
      table.branchId,
      table.sourceType,
      table.sourceId,
    ),
  ],
);

export const accountingJournalLines = pgTable(
  'accounting_journal_lines',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id').notNull(),
    journalId: uuid('journal_id').notNull(),
    accountId: uuid('account_id').notNull(),
    debitMinor: integer('debit_minor').notNull().default(0),
    creditMinor: integer('credit_minor').notNull().default(0),
    memo: text('memo'),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    foreignKey({
      columns: [table.journalId],
      foreignColumns: [accountingJournals.id],
    }),
    foreignKey({
      columns: [table.accountId],
      foreignColumns: [accountingAccounts.id],
    }),
    index('accounting_lines_journal_idx').on(table.journalId),
    check(
      'accounting_line_money',
      sql`${table.debitMinor} >= 0 and ${table.creditMinor} >= 0 and (${table.debitMinor} = 0 or ${table.creditMinor} = 0)`,
    ),
  ],
);
