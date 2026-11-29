import { Inject, Injectable } from '@nestjs/common';
import {
  branches,
  branchSettings,
  ensureBuiltInRoles,
  nodeSettings,
  tenants,
  userRoles,
  users,
} from '@ros/db';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import {
  type SetupRequest,
  type SetupResponse,
} from '@ros/shared/schemas/setup';
import { eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';

import { DbContext } from '../../db/db-context.js';
import { hashPassword } from '../auth/secrets.js';

/** What `GET /setup/status` reads. */
export interface SetupStatus {
  completed: boolean;
}

/**
 * The first-run setup: binds this server to a restaurant (plan §5.2). One
 * transaction creates the tenant, the five built-in roles and the owner,
 * and fills the `node_settings` singleton that says what this server
 * serves. The branch adds the branch row and its settings; the cloud stops
 * at the tenant and the owner (M4-1) — branches are born later, through the
 * pairing of M4-2, each with its own code.
 *
 * The singleton row is the once-ever lock: the claim is an insert of the row
 * with null tenants (`on conflict do nothing`), and a second request — or a
 * concurrent one, or one racing a crashed run — reads the row after the
 * winner's commit and finds it bound, so it refuses with `setup.completed`.
 * A crashed setup rolls the row back and leaves nothing behind.
 */
@Injectable()
export class SetupService {
  constructor(@Inject(DbContext) private readonly db: DbContext) {}

  async status(): Promise<SetupStatus> {
    const [node] = await this.db.db
      .select({ tenantId: nodeSettings.tenantId })
      .from(nodeSettings)
      .limit(1);
    return {
      completed: node?.tenantId !== null && node?.tenantId !== undefined,
    };
  }

  async setUp(input: SetupRequest): Promise<SetupResponse> {
    const passwordHash = await hashPassword(input.owner.password);
    return this.db.db.transaction(async (tx) => {
      // The claim: the unique id=1 makes two setups mutually exclusive, and
      // the row the winner committed carries the tenant, so the loser reads
      // it and refuses. No `.returning()` here: it does not survive the union
      // of the two engines' builders.
      await tx.insert(nodeSettings).values({ id: 1 }).onConflictDoNothing();
      const [node] = await tx
        .select({ tenantId: nodeSettings.tenantId })
        .from(nodeSettings)
        .where(eq(nodeSettings.id, 1));
      if (node?.tenantId !== null && node?.tenantId !== undefined) {
        throw new AppError(
          ERROR_CODES.setupCompleted,
          'The first-run setup is already completed',
        );
      }

      const tenantId = uuidv7();
      const ownerId = uuidv7();

      await tx
        .insert(tenants)
        .values({ id: tenantId, name: input.restaurantName });

      // The branch is born with its settings row: the invoice template, the
      // limits and the defaults a sale reads are a branch fact from the first
      // day, not something the first order discovers missing. The cloud has
      // no branch here: a branch of the cloud exists only through pairing.
      const branchId = uuidv7();
      await tx.insert(branches).values({
        id: branchId,
        tenantId,
        name: input.branchName,
        code: input.branchCode,
      });
      await tx
        .insert(branchSettings)
        .values({ id: uuidv7(), tenantId, branchId });
      const roleIds = await ensureBuiltInRoles(tx, tenantId);

      await tx.insert(users).values({
        id: ownerId,
        tenantId,
        branchId: null,
        displayName: input.owner.displayName,
        email: input.owner.email,
        passwordHash,
      });
      await tx
        .insert(userRoles)
        .values({ userId: ownerId, roleId: roleIds.owner });

      await tx
        .update(nodeSettings)
        .set({ tenantId, branchId, updatedAt: new Date() })
        .where(eq(nodeSettings.id, 1));

      return { tenantId, branchId, ownerId };
    });
  }
}
