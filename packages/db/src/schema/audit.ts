import {
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  uuid,
} from 'drizzle-orm/pg-core';

import type { JsonValue } from '../types.js';
import { createdAt, id, tenantId } from './columns.js';
import { tenants } from './tenancy.js';

/**
 * What happened, who did it, and why. The record of anything that touches money
 * or access, and the first place an owner looks after a doubt.
 *
 * Rows are never updated and never deleted. Application code has no path that
 * does either, and a database trigger refuses it regardless of who connects.
 *
 * User references carry no foreign key on purpose: an audit row must survive
 * even the removal of the person it mentions.
 */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id'),
    /** Null when nobody is signed in, for example at a failed sign-in. */
    actorUserId: uuid('actor_user_id'),
    /** The manager who approved a protected action, when one was required. */
    approverUserId: uuid('approver_user_id'),
    /** Stable key, such as `orders.voided`. The list lives in @ros/shared. */
    action: text('action').notNull(),
    entityType: text('entity_type'),
    entityId: text('entity_id'),
    /** Required for every protected action. */
    reason: text('reason'),
    /** What changed, as `{ before, after }` when the change is about stored values. */
    diff: jsonb('diff').$type<JsonValue>(),
    sessionId: uuid('session_id'),
    deviceId: uuid('device_id'),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    index('audit_logs_tenant_created_at_idx').on(
      table.tenantId,
      table.createdAt,
    ),
    index('audit_logs_tenant_action_idx').on(table.tenantId, table.action),
    index('audit_logs_tenant_actor_idx').on(table.tenantId, table.actorUserId),
  ],
);
