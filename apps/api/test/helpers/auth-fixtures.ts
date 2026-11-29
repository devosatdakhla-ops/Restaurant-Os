import {
  branches,
  type BuiltInRoleIds,
  type Db,
  devices,
  ensureBuiltInRoles,
  nodeSettings,
  tenants,
  userRoles,
  users,
} from '@ros/db';
import { BUILT_IN_ROLE_KEYS, type RoleKey } from '@ros/shared/permissions';
import { v7 as uuidv7 } from 'uuid';

import {
  loadOrCreateKeyFile,
  pinLookupDigest,
} from '../../src/modules/auth/pin-lookup.js';
import { hashPassword, hashPin } from '../../src/modules/auth/secrets.js';

/**
 * One tenant, ready to sign in: the five built-in roles, a user in each of
 * them (the owner by e-mail, the rest by PIN), and a named till. Uses the
 * same role seeding the setup route will use (M0-11), and the same hashing
 * and key-file functions the server uses, so stored secrets verify through
 * the routes.
 */

export const OWNER_EMAIL = 'owner@test.local';
export const OWNER_PASSWORD = 'owner-password-1';
/** The PIN of every role that signs in by PIN, unique per tenant. */
export const ROLE_PINS: Record<Exclude<RoleKey, 'owner'>, string> = {
  cashier: '1234',
  kitchen: '4567',
  branch_manager: '2345',
  global_manager: '3456',
  waiter: '5678',
  stockkeeper: '6789',
  accountant: '7890',
};
export const CASHIER_PIN = ROLE_PINS.cashier;

export interface AuthFixtures {
  tenantId: string;
  branchId: string;
  roleIds: BuiltInRoleIds;
  ownerId: string;
  cashierId: string;
  /** One user per built-in role, to exercise the permission matrix. */
  userIds: Record<RoleKey, string>;
  /** The till whose failed PIN attempts count against it (decision P5). */
  deviceId: string;
}

const NAMES: Record<RoleKey, string> = {
  owner: 'سليم المالك',
  global_manager: 'أمين المدير العام',
  branch_manager: 'رشيد مدير الفرع',
  cashier: 'هدى الكاشير',
  kitchen: 'كمال المطبخ',
  waiter: 'سامر النادل',
  stockkeeper: 'سناء أمين المخزن',
  accountant: 'نادية المحاسبة',
};

export async function seedAuthFixtures(db: Db): Promise<AuthFixtures> {
  const tenantId = uuidv7();
  const branchId = uuidv7();
  const deviceId = uuidv7();

  await db.insert(tenants).values({ id: tenantId, name: 'مطاعم الأصالة' });
  await db
    .insert(branches)
    .values({ id: branchId, tenantId, name: 'الفرع الرئيسي', code: 'A1' });
  await db
    .insert(nodeSettings)
    .values({ id: 1, tenantId, branchId, mode: 'standalone' });

  const roleIds = await ensureBuiltInRoles(db, tenantId);

  // The secrets are hashed before the insert: every user row must carry a way
  // to sign in in the same statement (the `users_has_a_way_to_sign_in` check),
  // and argon2id is slow on purpose.
  const ownerHash = await hashPassword(OWNER_PASSWORD);
  // The PIN digest uses the same key file the server digests with, whether the
  // server has already created it or this fixture runs first.
  const key = await loadOrCreateKeyFile(process.env.DATA_DIR ?? './data');
  const pinCredentials = new Map<
    Exclude<RoleKey, 'owner'>,
    { pinLookup: string; pinHash: string }
  >();
  for (const roleKey of BUILT_IN_ROLE_KEYS.filter(
    (roleKey) => roleKey !== 'owner',
  )) {
    pinCredentials.set(roleKey, {
      pinLookup: pinLookupDigest(ROLE_PINS[roleKey], key),
      pinHash: await hashPin(ROLE_PINS[roleKey]),
    });
  }

  // The owner signs in by e-mail from the back office; the floor roles sign in
  // by PIN alone, bound to the branch they work in.
  const userIds = {} as Record<RoleKey, string>;
  await db.insert(users).values(
    BUILT_IN_ROLE_KEYS.map((key) => ({
      id: (userIds[key] = uuidv7()),
      tenantId,
      branchId: key === 'owner' ? null : branchId,
      displayName: NAMES[key],
      email: key === 'owner' ? OWNER_EMAIL : null,
      passwordHash: key === 'owner' ? ownerHash : null,
      pinLookup:
        key === 'owner' ? null : (pinCredentials.get(key)?.pinLookup ?? null),
      pinHash:
        key === 'owner' ? null : (pinCredentials.get(key)?.pinHash ?? null),
    })),
  );
  await db.insert(userRoles).values(
    BUILT_IN_ROLE_KEYS.map((key) => ({
      userId: userIds[key],
      roleId: roleIds[key],
    })),
  );

  await db.insert(devices).values({
    id: deviceId,
    tenantId,
    branchId,
    name: 'كاشير النافذة الأولى',
    kind: 'pos',
  });

  return {
    tenantId,
    branchId,
    roleIds,
    ownerId: userIds.owner,
    cashierId: userIds.cashier,
    userIds,
    deviceId,
  };
}
