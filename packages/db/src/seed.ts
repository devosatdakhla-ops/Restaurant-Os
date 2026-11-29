import { BUILT_IN_ROLE_KEYS, type RoleKey } from '@ros/shared/permissions';
import { eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';

import { ensureBuiltInRoles } from './built-in-roles.js';
import type { Db } from './client.js';
import {
  branches,
  branchSettings,
  nodeSettings,
  printers,
  tenants,
  userRoles,
  users,
} from './schema/index.js';

/**
 * The seed data of one demo restaurant, ready to insert. The secrets arrive
 * already hashed and already looked up: this file is data only, and the
 * hashing (argon2id) and the PIN lookup key stay where they belong — with the
 * secrets of the server that will verify them (`apps/api/src/cli/seed.ts`).
 */

export interface SeedOwner {
  displayName: string;
  /** Already normalized to lower case; the unique index demands it. */
  email: string;
  /** An argon2id hash the server can verify. */
  passwordHash: string;
}

export interface SeedStaffMember {
  roleKey: Exclude<RoleKey, 'owner'>;
  displayName: string;
  /** The HMAC digest the server finds the user by (decision P4). */
  pinLookup: string;
  /** An argon2id hash the server can verify. */
  pinHash: string;
}

export interface SeedInput {
  tenantName: string;
  branchName: string;
  branchCode: string;
  owner: SeedOwner;
  staff: SeedStaffMember[];
}

/** What the seed created, for the CLI to print. */
export interface SeedResult {
  tenantId: string;
  branchId: string;
  ownerId: string;
  /** One row per user: the owner by e-mail, the staff by PIN. */
  users: { roleKey: RoleKey | 'owner'; displayName: string; how: string }[];
}

/**
 * Creates the demo restaurant: a tenant, a branch, the five built-in roles,
 * the owner and the staff, and the node that binds this server to the branch.
 *
 * The whole restaurant is one transaction, and the `node_settings` singleton
 * row is the mutex: it is inserted first, and an existing row means the
 * server is already bound, so the seed answers `null` and inserts nothing —
 * running it twice is safe, and a crashed run leaves nothing half-written.
 */
export async function createDemoRestaurant(
  db: Db,
  input: SeedInput,
): Promise<SeedResult | null> {
  return db.transaction(async (tx) => {
    // The same claim the setup route makes: insert the singleton first, then
    // read what it carries — a bound tenant means the seed ran before.
    await tx.insert(nodeSettings).values({ id: 1 }).onConflictDoNothing();
    const [node] = await tx
      .select({ tenantId: nodeSettings.tenantId })
      .from(nodeSettings)
      .where(eq(nodeSettings.id, 1));
    if (node?.tenantId !== null && node?.tenantId !== undefined) {
      return null; // Already bound to a tenant (or the seed ran before).
    }

    const tenantId = uuidv7();
    const branchId = uuidv7();
    const ownerId = uuidv7();

    await tx.insert(tenants).values({ id: tenantId, name: input.tenantName });
    await tx.insert(branches).values({
      id: branchId,
      tenantId,
      name: input.branchName,
      code: input.branchCode,
    });
    // The branch settings with the defaults, as the first-run setup does: a
    // sale reads the template and the limits from an active row, not from code.
    await tx
      .insert(branchSettings)
      .values({ id: uuidv7(), tenantId, branchId });
    // The demo restaurant prints to the dummy channel: the system runs and
    // the bytes are collected for review before any hardware exists (M1-5).
    await tx.insert(printers).values({
      id: uuidv7(),
      tenantId,
      branchId,
      name: 'طابعة الكاشير',
      channel: 'dummy',
      purpose: 'receipt',
      isDefault: true,
    });

    const roleIds = await ensureBuiltInRoles(tx, tenantId);

    await tx.insert(users).values({
      id: ownerId,
      tenantId,
      branchId: null,
      displayName: input.owner.displayName,
      email: input.owner.email,
      passwordHash: input.owner.passwordHash,
    });
    await tx
      .insert(userRoles)
      .values({ userId: ownerId, roleId: roleIds.owner });

    const staffIds = new Map<Exclude<RoleKey, 'owner'>, string>();
    await tx.insert(users).values(
      input.staff.map((member) => {
        const id = uuidv7();
        staffIds.set(member.roleKey, id);
        return {
          id,
          tenantId,
          branchId,
          displayName: member.displayName,
          pinLookup: member.pinLookup,
          pinHash: member.pinHash,
        };
      }),
    );
    await tx.insert(userRoles).values(
      input.staff.map((member) => ({
        userId: staffIds.get(member.roleKey)!,
        roleId: roleIds[member.roleKey],
      })),
    );

    await tx
      .update(nodeSettings)
      .set({ tenantId, branchId, updatedAt: new Date() })
      .where(eq(nodeSettings.id, 1));

    return {
      tenantId,
      branchId,
      ownerId,
      users: [
        {
          roleKey: 'owner' as const,
          displayName: input.owner.displayName,
          how: input.owner.email,
        },
        ...BUILT_IN_ROLE_KEYS.filter((key) => key !== 'owner').map((key) => {
          const member = input.staff.find(
            (candidate) => candidate.roleKey === key,
          );
          return {
            roleKey: key as RoleKey,
            displayName: member?.displayName ?? '',
            how: 'PIN',
          };
        }),
      ],
    };
  });
}
