import { Injectable } from '@nestjs/common';
import { type Db, rolePermissions, roles, userRoles, users } from '@ros/db';
import { and, asc, eq, inArray } from 'drizzle-orm';

/**
 * Every read and write of the people of the branch (M1-9), on one
 * engine-agnostic executor. Scoping rule of the whole file: the caller
 * resolves the tenant first, and every query filters on it — a user of
 * another tenant is unreachable by id, which is the answer the routes give
 * as 404. The branch does not split the list: the back office manages every
 * person of the tenant, and the floor roles decide what a user may do.
 */

export type UserRow = {
  id: string;
  displayName: string;
  email: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type RoleRow = {
  id: string;
  key: string;
  isSystem: boolean;
  permissions: string[];
};

@Injectable()
export class UsersRepository {
  async listUsers(executor: Db, tenantId: string): Promise<UserRow[]> {
    return executor
      .select({
        id: users.id,
        displayName: users.displayName,
        email: users.email,
        isActive: users.isActive,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
      })
      .from(users)
      .where(eq(users.tenantId, tenantId))
      .orderBy(asc(users.createdAt));
  }

  async findUser(
    executor: Db,
    tenantId: string,
    id: string,
  ): Promise<UserRow | undefined> {
    const [row] = await executor
      .select({
        id: users.id,
        displayName: users.displayName,
        email: users.email,
        isActive: users.isActive,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
      })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.id, id)))
      .limit(1);
    return row;
  }

  /** The role keys of one user, in the order the roles were created. */
  async roleKeysOfUser(executor: Db, userId: string): Promise<string[]> {
    const rows = await executor
      .select({ key: roles.key })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(eq(userRoles.userId, userId))
      .orderBy(asc(roles.createdAt));
    return rows.map((row) => row.key);
  }

  /** The role keys of many users, as one map for the list answer. */
  async roleKeysOfUsers(
    executor: Db,
    userIds: string[],
  ): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    if (userIds.length === 0) {
      return map;
    }
    const rows = await executor
      .select({ userId: userRoles.userId, key: roles.key })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(inArray(userRoles.userId, userIds));
    for (const row of rows) {
      const list = map.get(row.userId) ?? [];
      list.push(row.key);
      map.set(row.userId, list);
    }
    return map;
  }

  async findUserByEmail(
    executor: Db,
    tenantId: string,
    email: string,
  ): Promise<{ id: string } | undefined> {
    const [row] = await executor
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.email, email)))
      .limit(1);
    return row;
  }

  async findUserByPinLookup(
    executor: Db,
    tenantId: string,
    pinLookup: string,
  ): Promise<{ id: string } | undefined> {
    const [row] = await executor
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.pinLookup, pinLookup)))
      .limit(1);
    return row;
  }

  async insertUser(
    executor: Db,
    values: {
      id: string;
      tenantId: string;
      displayName: string;
      email: string | null;
      passwordHash: string | null;
      pinLookup: string | null;
      pinHash: string | null;
    },
  ): Promise<UserRow> {
    await executor.insert(users).values(values);
    const row = await this.findUser(executor, values.tenantId, values.id);
    if (row === undefined) {
      throw new Error('The insert of the user answered no row');
    }
    return row;
  }

  async updateUser(
    executor: Db,
    tenantId: string,
    id: string,
    changes: {
      displayName?: string;
      email?: string | null;
      passwordHash?: string | null;
      pinLookup?: string | null;
      pinHash?: string | null;
      isActive?: boolean;
    },
  ): Promise<UserRow | undefined> {
    await executor
      .update(users)
      .set({ ...changes, updatedAt: new Date() })
      .where(and(eq(users.tenantId, tenantId), eq(users.id, id)));
    return this.findUser(executor, tenantId, id);
  }

  async updateUserRoles(
    executor: Db,
    userId: string,
    roleIds: string[],
  ): Promise<void> {
    await executor.delete(userRoles).where(eq(userRoles.userId, userId));
    if (roleIds.length > 0) {
      await executor
        .insert(userRoles)
        .values(roleIds.map((roleId) => ({ userId, roleId })));
    }
  }

  /** The tenant's roles with the permission keys each one holds. */
  async listRoles(executor: Db, tenantId: string): Promise<RoleRow[]> {
    const roleRows = await executor
      .select({ id: roles.id, key: roles.key, isSystem: roles.isSystem })
      .from(roles)
      .where(eq(roles.tenantId, tenantId))
      .orderBy(asc(roles.createdAt));
    const permissionRows = await executor
      .select({
        roleId: rolePermissions.roleId,
        permission: rolePermissions.permission,
      })
      .from(rolePermissions)
      .innerJoin(roles, eq(roles.id, rolePermissions.roleId))
      .where(eq(roles.tenantId, tenantId));
    return roleRows.map((role) => ({
      ...role,
      permissions: permissionRows
        .filter((row) => row.roleId === role.id)
        .map((row) => row.permission),
    }));
  }

  /** The role ids of the keys, resolved inside the tenant's own rows. */
  async roleIdsOfKeys(
    executor: Db,
    tenantId: string,
    keys: string[],
  ): Promise<string[]> {
    if (keys.length === 0) {
      return [];
    }
    const rows = await executor
      .select({ id: roles.id })
      .from(roles)
      .where(and(eq(roles.tenantId, tenantId), inArray(roles.key, keys)));
    return rows.map((row) => row.id);
  }
}
