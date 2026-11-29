import { Inject, Injectable } from '@nestjs/common';
import { users } from '@ros/db';
import { AUDIT_ACTIONS } from '@ros/shared/audit-actions';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import { BUILT_IN_ROLE_KEYS } from '@ros/shared/permissions';
import {
  type PinResetInput,
  type RoleDto,
  type UserCreateInput,
  type UserDto,
  type UserUpdateInput,
} from '@ros/shared/schemas/users';
import { eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';

import { DbContext } from '../../db/db-context.js';
import { AuditService } from '../audit/audit.service.js';
import { type AuthUser } from '../auth/auth-user.js';
import { pinLookupDigest, PinLookupKeyService } from '../auth/pin-lookup.js';
import { hashPassword, hashPin } from '../auth/secrets.js';
import { type UserRow, UsersRepository } from './users.repository.js';

/** The canonical rank of a role key: the built-in order the screens show. */
const ROLE_RANK: Map<string, number> = new Map(
  BUILT_IN_ROLE_KEYS.map((key, index) => [key, index] as const),
);

/**
 * One order for every answer and every audit line: the built-in order, and
 * a key of a custom role at the end where it was found. The set a user holds
 * is what matters; this order only keeps the screens and the archive stable
 * whatever order the write or the roles' creation used.
 */
function canonizeRoleKeys(keys: string[]): string[] {
  return [...keys].sort(
    (a, b) =>
      (ROLE_RANK.get(a) ?? ROLE_RANK.size) -
      (ROLE_RANK.get(b) ?? ROLE_RANK.size),
  );
}

/** What the audit line carries for a user: facts, never secrets. */
function userSnapshot(
  row: UserRow,
  roleKeys: string[],
): Record<string, unknown> {
  return {
    displayName: row.displayName,
    email: row.email,
    isActive: row.isActive,
    roleKeys: canonizeRoleKeys(roleKeys),
  };
}

/**
 * The people of the branch (M1-9): the list, the creation, the edit, the
 * roles, and the PIN reset — every route behind `users.write` per the route
 * map (plan §5.7).
 *
 * The rules every method keeps:
 *
 * - **A user needs one way to sign in**: floor roles by PIN, back-office
 *   roles by e-mail and password. The schema refuses a body with neither,
 *   and the database's own check refuses a row with neither.
 * - **A secret is written once and never read back**: the PIN becomes an
 *   HMAC lookup digest plus an argon2id hash, the password becomes an
 *   argon2id hash, and neither rides the answer or the audit line. The PIN
 *   reset says that the PIN changed, never what it became.
 * - **Roles are the tenant's own rows**: the keys arrive as the built-in
 *   keys, and the write resolves them inside the caller's tenant, so a role
 *   of another tenant is unreachable. A user holds at least one role.
 * - **Deactivation, never deletion**: a user who left stays readable, and
 *   their orders and audit rows keep pointing at them.
 * - **Every write writes its audit line**, inside the write's own
 *   transaction.
 *
 * Rows are scoped to the caller's tenant: a foreign id answers
 * `users.not_found`, the same as a missing one, so ids stay private.
 */
@Injectable()
export class UsersService {
  constructor(
    @Inject(DbContext) private readonly db: DbContext,
    @Inject(UsersRepository) private readonly repo: UsersRepository,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PinLookupKeyService) private readonly pinKey: PinLookupKeyService,
  ) {}

  async listUsers(user: AuthUser): Promise<UserDto[]> {
    const scope = await this.resolveTenant(user);
    const rows = await this.repo.listUsers(this.db.db, scope);
    const roleMap = await this.repo.roleKeysOfUsers(
      this.db.db,
      rows.map((row) => row.id),
    );
    return rows.map((row) => toUserDto(row, roleMap.get(row.id) ?? []));
  }

  async listRoles(user: AuthUser): Promise<RoleDto[]> {
    const scope = await this.resolveTenant(user);
    const rows = await this.repo.listRoles(this.db.db, scope);
    return rows.map((row) => ({
      key: row.key,
      permissions: row.permissions,
      isSystem: row.isSystem,
    }));
  }

  async createUser(actor: AuthUser, input: UserCreateInput): Promise<UserDto> {
    const scope = await this.resolveTenant(actor);
    const id = uuidv7();
    const row = await this.db.db.transaction(async (tx) => {
      const email = input.email ?? null;
      if (email !== null) {
        await this.assertEmailFree(tx, email, scope, undefined);
      }

      const pinLookup =
        input.pin === undefined
          ? null
          : pinLookupDigest(input.pin, await this.pinKey.get());
      if (
        pinLookup !== null &&
        (await this.repo.findUserByPinLookup(tx, scope, pinLookup)) !==
          undefined
      ) {
        throw new AppError(
          ERROR_CODES.usersPinUnavailable,
          'The PIN digest is already in the tenant',
        );
      }

      const created = await this.repo.insertUser(tx, {
        id,
        tenantId: scope,
        displayName: input.displayName,
        email,
        passwordHash:
          input.password === undefined
            ? null
            : await hashPassword(input.password),
        pinLookup,
        pinHash: input.pin === undefined ? null : await hashPin(input.pin),
      });
      const roleIds = await this.repo.roleIdsOfKeys(tx, scope, input.roleKeys);
      await this.repo.updateUserRoles(tx, id, roleIds);

      await this.audit.log(
        {
          tenantId: scope,
          actorUserId: actor.id,
          action: AUDIT_ACTIONS.usersUserCreated,
          entityType: 'user',
          entityId: id,
          diff: { after: userSnapshot(created, input.roleKeys) },
        },
        tx,
      );
      return created;
    });
    const roleKeys = await this.repo.roleKeysOfUser(this.db.db, row.id);
    return toUserDto(row, roleKeys);
  }

  async updateUser(
    actor: AuthUser,
    id: string,
    input: UserUpdateInput,
  ): Promise<UserDto> {
    const scope = await this.resolveTenant(actor);
    const row = await this.db.db.transaction(async (tx) => {
      const before = await this.repo.findUser(tx, scope, id);
      if (before === undefined) {
        throw new AppError(
          ERROR_CODES.usersNotFound,
          'The user does not exist here',
        );
      }
      const beforeRoleKeys = await this.repo.roleKeysOfUser(tx, id);

      // Clearing the e-mail is a write that must not strand the user without
      // a way to sign in: the database check refuses it, and the service says
      // so before the database does.
      const becomesEmail =
        input.email === undefined ? before.email : (input.email ?? null);
      if (input.email !== undefined && becomesEmail !== null) {
        await this.assertEmailFree(tx, becomesEmail, scope, id);
      }
      const becomesActive = input.isActive ?? before.isActive;
      const roleKeys = input.roleKeys ?? beforeRoleKeys;
      if (roleKeys.length === 0) {
        throw new AppError(
          ERROR_CODES.validationFailed,
          'A user holds at least one role',
          {
            details: { roleKeys: 'A user holds at least one role' },
          },
        );
      }
      if (becomesEmail === null) {
        // The row must keep a PIN to sign in with; the check below would
        // refuse it otherwise, but the service says which field is wrong.
        const hasPin = await this.pinStillPresent(tx, id);
        if (!hasPin) {
          throw new AppError(
            ERROR_CODES.validationFailed,
            'The user needs a way to sign in',
            {
              details: { email: 'Clear the e-mail only when a PIN remains' },
            },
          );
        }
      }

      const updated = await this.repo.updateUser(tx, scope, id, {
        displayName: input.displayName,
        email: input.email,
        isActive: becomesActive,
      });
      if (updated === undefined) {
        throw new AppError(
          ERROR_CODES.usersNotFound,
          'The user does not exist here',
        );
      }
      if (input.roleKeys !== undefined) {
        const roleIds = await this.repo.roleIdsOfKeys(
          tx,
          scope,
          input.roleKeys,
        );
        await this.repo.updateUserRoles(tx, id, roleIds);
      }

      await this.audit.log(
        {
          tenantId: scope,
          actorUserId: actor.id,
          action: AUDIT_ACTIONS.usersUserUpdated,
          entityType: 'user',
          entityId: id,
          diff: {
            before: userSnapshot(before, beforeRoleKeys),
            after: userSnapshot(updated, roleKeys),
          },
        },
        tx,
      );
      return updated;
    });
    const roleKeys = await this.repo.roleKeysOfUser(this.db.db, row.id);
    return toUserDto(row, roleKeys);
  }

  async resetPin(
    actor: AuthUser,
    id: string,
    input: PinResetInput,
  ): Promise<UserDto> {
    const scope = await this.resolveTenant(actor);
    const row = await this.db.db.transaction(async (tx) => {
      const before = await this.repo.findUser(tx, scope, id);
      if (before === undefined) {
        throw new AppError(
          ERROR_CODES.usersNotFound,
          'The user does not exist here',
        );
      }

      const pinLookup = pinLookupDigest(input.pin, await this.pinKey.get());
      const holder = await this.repo.findUserByPinLookup(tx, scope, pinLookup);
      if (holder !== undefined && holder.id !== id) {
        throw new AppError(
          ERROR_CODES.usersPinUnavailable,
          'The PIN digest is already in the tenant',
        );
      }

      // The PIN itself never rides the audit line: the row says the PIN
      // changed, never what it became.
      const updated = await this.repo.updateUser(tx, scope, id, {
        pinLookup,
        pinHash: await hashPin(input.pin),
      });
      if (updated === undefined) {
        throw new AppError(
          ERROR_CODES.usersNotFound,
          'The user does not exist here',
        );
      }

      await this.audit.log(
        {
          tenantId: scope,
          actorUserId: actor.id,
          action: AUDIT_ACTIONS.usersPinReset,
          entityType: 'user',
          entityId: id,
        },
        tx,
      );
      return updated;
    });
    const roleKeys = await this.repo.roleKeysOfUser(this.db.db, row.id);
    return toUserDto(row, roleKeys);
  }

  /** Whether the user still holds a PIN, for the e-mail-clearing guard. */
  private async pinStillPresent(
    executor: Parameters<UsersRepository['findUser']>[0],
    id: string,
  ): Promise<boolean> {
    const [row] = await executor
      .select({ pinLookup: users.pinLookup })
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    return row?.pinLookup != null;
  }

  /**
   * Whether an address may be written. A tenant holds it once — the same
   * answer whether the holder is here or, in the cloud (M4-1), in another
   * tenant of the same server: the sign-in of the cloud resolves an address
   * across tenants, so a second holder would leave the account unreachable,
   * and the write is refused before it happens.
   */
  private async assertEmailFree(
    executor: Parameters<UsersRepository['findUser']>[0],
    email: string,
    tenantId: string,
    exceptUserId: string | undefined,
  ): Promise<void> {
    const sameTenant =
      (await this.repo.findUserByEmail(executor, tenantId, email)) !==
      undefined;
    if (sameTenant) {
      throw new AppError(
        ERROR_CODES.usersEmailTaken,
        'The e-mail is already in the tenant',
      );
    }
    const foreign = await executor
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    const holder = foreign[0];
    if (holder !== undefined && holder.id !== exceptUserId) {
      throw new AppError(
        ERROR_CODES.usersEmailTaken,
        'The e-mail is already on this cloud server, in another tenant',
      );
    }
  }

  /** The tenant every query of this request is scoped to: the session's own. */
  private resolveTenant(user: AuthUser): string {
    return user.tenantId;
  }
}

// ---------------------------------------------------------------------------
// The DTO mapping
// ---------------------------------------------------------------------------

function toUserDto(row: UserRow, roleKeys: string[]): UserDto {
  return {
    id: row.id,
    displayName: row.displayName,
    email: row.email,
    isActive: row.isActive,
    roleKeys: canonizeRoleKeys(roleKeys),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
