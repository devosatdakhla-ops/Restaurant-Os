import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { createdAt, id, tenantId, updatedAt } from './columns.js';

/** A company that owns one or many restaurants. All other data belongs to one tenant. */
export const tenants = pgTable('tenants', {
  id: id(),
  name: text('name').notNull(),
  createdAt: createdAt(),
});

/** A restaurant. Inside a branch, the server serves exactly one of these. */
export const branches = pgTable(
  'branches',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    /** Short code printed in invoice numbers, such as `A1`. Unique inside the tenant. */
    code: text('code').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    uniqueIndex('branches_tenant_code_key').on(table.tenantId, table.code),
    index('branches_tenant_idx').on(table.tenantId),
  ],
);

/**
 * The one row that says what this server is: which tenant and branch it holds,
 * and whether it works alone or is linked to a cloud server.
 */
export const nodeSettings = pgTable(
  'node_settings',
  {
    id: smallint('id').primaryKey().default(1),
    /** Null until the first-run setup has been completed. */
    tenantId: uuid('tenant_id'),
    branchId: uuid('branch_id'),
    mode: text('mode', { enum: ['standalone', 'linked'] })
      .notNull()
      .default('standalone'),
    /**
     * The link to the cloud (M4-2), present only in `linked` mode: where the
     * cloud lives, which of its branches this server serves, the token the
     * branch presents on every sync call — a client-side secret, the same
     * trust a browser gives its own session token — and when the link was
     * made. The cloud URL is stored normalized: no trailing slash.
     */
    cloudUrl: text('cloud_url'),
    cloudBranchId: uuid('cloud_branch_id'),
    pairingToken: text('pairing_token'),
    pairedAt: timestamp('paired_at', { withTimezone: true }),
    /**
     * The revision of the settings ledger (M4-3) this branch last applied,
     * saved in the same transaction that applied it: an outage mid-batch
     * rolls the count back, and the next pull resumes exactly from here.
     */
    configRevision: integer('config_revision').notNull().default(0),
    /**
     * The pull's own record (M4-5): when this branch last touched its cloud's
     * settings ledger — by the socket's nudge, by the periodic pull, or by
     * the pull that followed the pairing. Written in the apply transaction
     * itself, so the status screen reads facts, not hopes.
     */
    lastConfigPullAt: timestamp('last_config_pull_at', { withTimezone: true }),
    /**
     * The push's record (M4-5): when the cloud last acknowledged a batch of
     * operations, and through which seq — the numbers the status screen and
     * the cloud's own answer both read.
     */
    lastPushAt: timestamp('last_push_at', { withTimezone: true }),
    lastPushSeq: bigint('last_push_seq', { mode: 'number' })
      .notNull()
      .default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check('node_settings_singleton', sql`${table.id} = 1`),
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    // The four link facts travel together: a linked node has all of them, a
    // standalone node none — half a link is a state that must not exist.
    check(
      'node_settings_link_parts_together',
      sql`(${table.mode} = 'linked') = (${table.cloudUrl} is not null)
        and (${table.mode} = 'linked') = (${table.cloudBranchId} is not null)
        and (${table.mode} = 'linked') = (${table.pairingToken} is not null)
        and (${table.mode} = 'linked') = (${table.pairedAt} is not null)`,
    ),
    check(
      'node_settings_cloud_url_plain',
      sql`${table.cloudUrl} is null or ${table.cloudUrl} <> ''`,
    ),
  ],
);
