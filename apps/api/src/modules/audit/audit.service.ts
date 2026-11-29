import { Inject, Injectable } from '@nestjs/common';
import { auditLogs, type Db } from '@ros/db';
import { v7 as uuidv7 } from 'uuid';

import { DbContext } from '../../db/db-context.js';

/** One line of the audit trail. A reason is required for protected actions. */
export interface AuditEntry {
  tenantId: string;
  branchId?: string | null;
  actorUserId?: string | null;
  approverUserId?: string | null;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  reason?: string | null;
  diff?: unknown;
  sessionId?: string | null;
  deviceId?: string | null;
  ip?: string | null;
}

/**
 * Writes a line of the audit trail. The log is append-only: the database
 * refuses updates and deletes (see migration 0001), and no route edits it.
 *
 * `log()` accepts the transaction of the action it records, so a failed
 * action rolls its audit line back with it: a written line means the action
 * happened. The approval helper (`approval.service.ts`) verifies a protected
 * action's PIN in the same transaction.
 */
@Injectable()
export class AuditService {
  constructor(@Inject(DbContext) private readonly db: DbContext) {}

  async log(
    entry: AuditEntry,
    executor: Db | undefined = undefined,
  ): Promise<void> {
    await (executor ?? this.db.db).insert(auditLogs).values({
      id: uuidv7(),
      tenantId: entry.tenantId,
      branchId: entry.branchId ?? null,
      actorUserId: entry.actorUserId ?? null,
      approverUserId: entry.approverUserId ?? null,
      action: entry.action,
      entityType: entry.entityType ?? null,
      entityId: entry.entityId ?? null,
      reason: entry.reason ?? null,
      diff: (entry.diff ?? null) as (typeof auditLogs.$inferInsert)['diff'],
      sessionId: entry.sessionId ?? null,
      deviceId: entry.deviceId ?? null,
      ip: entry.ip ?? null,
    });
  }
}
