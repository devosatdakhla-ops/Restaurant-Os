import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { createdAt, id, tenantId, updatedAt } from './columns.js';
import { branches, tenants } from './tenancy.js';

/**
 * A set of permissions. Every tenant gets its own copy of the built-in roles
 * (`isSystem`), so a tenant can adjust them later without touching other tenants.
 */
export const roles = pgTable(
  'roles',
  {
    id: id(),
    tenantId: tenantId(),
    /** Stable key, such as `cashier`. Code refers to keys, never to display names. */
    key: text('key').notNull(),
    isSystem: boolean('is_system').notNull().default(false),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    uniqueIndex('roles_tenant_key_key').on(table.tenantId, table.key),
  ],
);

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: uuid('role_id').notNull(),
    /** Permission key, such as `orders.void`. The list of keys lives in @ros/shared. */
    permission: text('permission').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.roleId, table.permission] }),
    foreignKey({
      columns: [table.roleId],
      foreignColumns: [roles.id],
    }).onDelete('cascade'),
  ],
);

/**
 * A person who can sign in: cashier, kitchen staff, a manager, the owner.
 *
 * Two ways to sign in, and a user needs at least one:
 * - by e-mail and password (back office),
 * - by PIN alone (cashier and kitchen screens). PINs are short, so a PIN is
 *   stored twice: `pinLookup` finds the user by PIN, and `pinHash` verifies it
 *   slowly. See `users` in apps/api/src/modules/auth for how both are built.
 */
export const users = pgTable(
  'users',
  {
    id: id(),
    tenantId: tenantId(),
    /** Null means the user may work in every branch of the tenant. */
    branchId: uuid('branch_id'),
    displayName: text('display_name').notNull(),
    /** Always stored in lower case. */
    email: text('email'),
    passwordHash: text('password_hash'),
    pinLookup: text('pin_lookup'),
    pinHash: text('pin_hash'),
    /** A user who left is deactivated, never deleted: orders and audit rows point at them. */
    isActive: boolean('is_active').notNull().default(true),
    failedPasswordAttempts: integer('failed_password_attempts')
      .notNull()
      .default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    index('users_tenant_idx').on(table.tenantId),
    uniqueIndex('users_tenant_email_key')
      .on(table.tenantId, table.email)
      .where(sql`${table.email} is not null`),
    uniqueIndex('users_tenant_pin_lookup_key')
      .on(table.tenantId, table.pinLookup)
      .where(sql`${table.pinLookup} is not null`),
    check(
      'users_email_lowercase',
      sql`${table.email} is null or ${table.email} = lower(${table.email})`,
    ),
    check(
      'users_has_a_way_to_sign_in',
      sql`${table.email} is not null or ${table.pinLookup} is not null`,
    ),
    check(
      'users_pin_lookup_and_hash_together',
      sql`(${table.pinLookup} is null) = (${table.pinHash} is null)`,
    ),
  ],
);

export const userRoles = pgTable(
  'user_roles',
  {
    userId: uuid('user_id').notNull(),
    roleId: uuid('role_id').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.roleId] }),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.roleId],
      foreignColumns: [roles.id],
    }).onDelete('cascade'),
  ],
);

/**
 * A screen or till that talks to the server. Shifts are opened per device, and
 * it is also what a failed PIN attempt is counted against.
 */
export const devices = pgTable(
  'devices',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid('branch_id'),
    /** Given by the manager in settings. Null for a device that introduced itself. */
    name: text('name'),
    kind: text('kind', { enum: ['pos', 'kds', 'board', 'admin'] })
      .notNull()
      .default('pos'),
    failedPinAttempts: integer('failed_pin_attempts').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.branchId], foreignColumns: [branches.id] }),
    index('devices_tenant_branch_idx').on(table.tenantId, table.branchId),
  ],
);

/**
 * A signed-in browser. The browser holds a random token; only its hash is
 * stored here, keyed by the hash: the session store reads and deletes by it,
 * which makes every session operation a single statement.
 *
 * The store is the one implementation of the `SessionStore` contract of
 * `@nestjs/authentication`, so its fields carry the contract's names: `extra`
 * (the user read along with the session) is built by the JOIN, never stored.
 */
export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    tenantId: tenantId(),
    userId: uuid('user_id').notNull(),
    deviceId: uuid('device_id'),
    /** How the user proved who they are: `pin` on the floor, `password` in the office. */
    kind: text('kind', { enum: ['pin', 'password'] }).notNull(),
    /**
     * SHA-256 of the token, in hex. Text rather than char(64): the contract
     * stores ids verbatim, and char() pads a shorter id with spaces, which
     * breaks the round-trip.
     */
    tokenHash: text('token_hash').notNull(),
    /** The two-factor state, once the app grows one. Null until then. */
    mfa: text('mfa', { enum: ['pending', 'verified'] }),
    /**
     * What the request that signed in carried: IP, user agent, and whatever
     * else the app adds. The session store round-trips it verbatim; the `ip`
     * of a sign-in is answered from `metadata->>'ip'`.
     */
    metadata: jsonb('metadata').notNull().default({}),
    createdAt: createdAt(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Set when the user signs out, or when a manager ends the session. */
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    foreignKey({ columns: [table.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [table.userId], foreignColumns: [users.id] }),
    foreignKey({ columns: [table.deviceId], foreignColumns: [devices.id] }),
    uniqueIndex('sessions_token_hash_key').on(table.tokenHash),
    index('sessions_tenant_user_idx').on(table.tenantId, table.userId),
  ],
);
