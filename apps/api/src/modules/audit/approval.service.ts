import { Inject, Injectable } from '@nestjs/common';
import { type Db, rolePermissions, userRoles, users } from '@ros/db';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import { and, eq } from 'drizzle-orm';

import { DbContext } from '../../db/db-context.js';
import { pinLookupDigest, PinLookupKeyService } from '../auth/pin-lookup.js';
import { verifyPin } from '../auth/secrets.js';

/** What a protected action hands over for approval (spec §3.7, plan §5.3). */
export interface ApprovalInput {
  /** The PIN the request carried, from `approval: { pin }`. Validated here. */
  pin: unknown;
  /** The permission the approver must hold, such as `orders.void`. */
  permission: string;
  /** The tenant whose users may approve: always the actor's own. */
  tenantId: string;
}

/** The approver the PIN named; the action's audit line records them. */
export interface Approval {
  approverUserId: string;
}

/**
 * Verifies the approval of a protected action, inside the action's own
 * transaction (plan §5.3). The PIN names the approver — a manager, not
 * necessarily the caller — and four failures answer one error with no hint
 * which of them happened: a PIN that is not a PIN, a PIN nobody in the
 * tenant carries, a wrong PIN, or a PIN whose user does not hold the
 * required permission (the cashier's PIN approves nothing).
 *
 * All three reads run on the executor the caller passes, so a later failure
 * of the action rolls the whole thing back — and no audit line is written,
 * because the line itself is written in the same transaction.
 */
@Injectable()
export class ApprovalService {
  constructor(
    @Inject(DbContext) private readonly db: DbContext,
    @Inject(PinLookupKeyService) private readonly pinKeys: PinLookupKeyService,
  ) {}

  async approve(
    input: ApprovalInput,
    executor: Db | undefined = undefined,
  ): Promise<Approval> {
    const db = executor ?? this.db.db;

    if (
      typeof input.pin !== 'string' ||
      /^\d{4,8}$/.test(input.pin) === false
    ) {
      throw approvalDenied();
    }

    const lookup = pinLookupDigest(input.pin, await this.pinKeys.get());
    const [approver] = await db
      .select({ id: users.id, pinHash: users.pinHash })
      .from(users)
      .where(
        and(eq(users.tenantId, input.tenantId), eq(users.pinLookup, lookup)),
      )
      .limit(1);

    if (approver === undefined || approver.pinHash === null) {
      throw approvalDenied();
    }
    if (!(await verifyPin(approver.pinHash, input.pin))) {
      throw approvalDenied();
    }

    // The approver is whoever the PIN named; they must hold the permission
    // themselves, whether or not they are the actor. One keyed row is proof.
    const [held] = await db
      .select({ permission: rolePermissions.permission })
      .from(userRoles)
      .innerJoin(rolePermissions, eq(rolePermissions.roleId, userRoles.roleId))
      .where(
        and(
          eq(userRoles.userId, approver.id),
          eq(rolePermissions.permission, input.permission),
        ),
      )
      .limit(1);

    if (held === undefined) {
      throw approvalDenied();
    }
    return { approverUserId: approver.id };
  }
}

function approvalDenied(): AppError {
  return new AppError(ERROR_CODES.approvalDenied, 'The approval was refused');
}
