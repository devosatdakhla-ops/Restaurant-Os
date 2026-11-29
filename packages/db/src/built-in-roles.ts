import {
  BUILT_IN_ROLE_KEYS,
  BUILT_IN_ROLES,
  type RoleKey,
} from '@ros/shared/permissions';
import { and, eq, inArray } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';

import { type Db } from './client.js';
import { rolePermissions, roles } from './schema/index.js';

/** The id of every built-in role of a tenant, by its stable key. */
export type BuiltInRoleIds = Record<RoleKey, string>;

/**
 * Creates the five built-in roles of a tenant with the permission matrix of
 * `@ros/shared/permissions` (plan §5.4), and answers their ids for `user_roles`.
 *
 * Idempotent: the setup route, the seed and the test fixtures all call it, and
 * a second call gives the same roles back — the conflicting role rows are
 * skipped and the permissions are deduplicated by their primary key, so the
 * matrix of a role that was adjusted afterwards is left alone.
 */
export async function ensureBuiltInRoles(
  db: Db,
  tenantId: string,
): Promise<BuiltInRoleIds> {
  await db
    .insert(roles)
    .values(
      BUILT_IN_ROLES.map((role) => ({
        id: uuidv7(),
        tenantId,
        key: role.key,
        isSystem: true,
      })),
    )
    .onConflictDoNothing({ target: [roles.tenantId, roles.key] });

  const rows = await db
    .select({ id: roles.id, key: roles.key })
    .from(roles)
    .where(
      and(
        eq(roles.tenantId, tenantId),
        inArray(roles.key, [...BUILT_IN_ROLE_KEYS]),
      ),
    );
  const ids = new Map(rows.map((row) => [row.key, row.id]));

  await db
    .insert(rolePermissions)
    .values(
      BUILT_IN_ROLES.flatMap((role) =>
        role.permissions.map((permission) => ({
          roleId: requireId(ids, role.key),
          permission,
        })),
      ),
    )
    .onConflictDoNothing({
      target: [rolePermissions.roleId, rolePermissions.permission],
    });

  return {
    owner: requireId(ids, 'owner'),
    global_manager: requireId(ids, 'global_manager'),
    branch_manager: requireId(ids, 'branch_manager'),
    cashier: requireId(ids, 'cashier'),
    kitchen: requireId(ids, 'kitchen'),
    waiter: requireId(ids, 'waiter'),
    stockkeeper: requireId(ids, 'stockkeeper'),
    accountant: requireId(ids, 'accountant'),
  };
}

function requireId(ids: Map<string, string>, key: RoleKey): string {
  const id = ids.get(key);
  if (id === undefined) {
    throw new Error(`The built-in role "${key}" is missing for its tenant`);
  }
  return id;
}
