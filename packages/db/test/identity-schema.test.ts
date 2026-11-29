import { eq, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  auditLogs,
  branches,
  createDatabase,
  type Database,
  type DatabaseConfig,
  devices,
  isPostgresUrl,
  MIGRATIONS_FOLDER,
  nodeSettings,
  rolePermissions,
  roles,
  runMigrations,
  sessions,
  tenants,
  userRoles,
  users,
} from '../src/index.js';

const targets: DatabaseConfig[] = [{ kind: 'pglite' }];
if (
  process.env.DATABASE_URL !== undefined &&
  isPostgresUrl(process.env.DATABASE_URL)
) {
  targets.push({
    kind: 'pg',
    url: process.env.DATABASE_URL,
    isolatedDatabase: true,
  });
}

/** A tenant with one branch, one role, one user who signs in by PIN, one device and one session. */
async function seedIdentity(database: Database) {
  const tenant = { id: uuidv7(), name: 'مطعم التجربة' };
  await database.db.insert(tenants).values(tenant);

  const branch = {
    id: uuidv7(),
    tenantId: tenant.id,
    name: 'الفرع الرئيسي',
    code: 'A1',
  };
  await database.db.insert(branches).values(branch);

  const role = {
    id: uuidv7(),
    tenantId: tenant.id,
    key: 'cashier',
    isSystem: true,
  };
  await database.db.insert(roles).values(role);

  const user = {
    id: uuidv7(),
    tenantId: tenant.id,
    branchId: branch.id,
    displayName: 'خالد',
    pinLookup: 'a'.repeat(64),
    pinHash: 'argon2id$example',
  };
  await database.db.insert(users).values(user);
  await database.db
    .insert(userRoles)
    .values({ userId: user.id, roleId: role.id });
  await database.db
    .insert(rolePermissions)
    .values({ roleId: role.id, permission: 'orders.create' });

  const device = {
    id: uuidv7(),
    tenantId: tenant.id,
    branchId: branch.id,
    kind: 'pos' as const,
  };
  await database.db.insert(devices).values(device);

  const session = {
    id: uuidv7(),
    tenantId: tenant.id,
    userId: user.id,
    deviceId: device.id,
    kind: 'pin' as const,
    tokenHash: 'b'.repeat(64),
    expiresAt: new Date(Date.now() + 3_600_000),
  };
  await database.db.insert(sessions).values(session);

  return { tenant, branch, role, user, device, session };
}

/**
 * Runs a statement and reports whether the database accepted it, and why not.
 * The query builder wraps the database's own error, so that message is included.
 */
async function outcome(
  run: () => Promise<unknown>,
): Promise<{ accepted: boolean; error: string }> {
  try {
    await run();
    return { accepted: true, error: '' };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const cause =
      error instanceof Error && error.cause instanceof Error
        ? error.cause.message
        : '';
    return { accepted: false, error: `${message} ${cause}` };
  }
}

describe.each(targets)('identity schema on $kind', (config) => {
  let database: Database;
  let seeded: Awaited<ReturnType<typeof seedIdentity>>;

  beforeAll(async () => {
    database = await createDatabase(config);
    await runMigrations(database, { migrationsFolder: MIGRATIONS_FOLDER });
    seeded = await seedIdentity(database);
  });

  afterAll(async () => {
    await database?.close();
  });

  it('links a user to a tenant, a branch, a role, a device and a session', async () => {
    const [user] = await database.db
      .select()
      .from(users)
      .where(eq(users.id, seeded.user.id));
    const [links] = await database.db
      .select({ permission: rolePermissions.permission, roleKey: roles.key })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .innerJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
      .where(eq(userRoles.userId, seeded.user.id));
    const [session] = await database.db
      .select()
      .from(sessions)
      .where(eq(sessions.id, seeded.session.id));

    expect(user).toMatchObject({
      displayName: 'خالد',
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      isActive: true,
    });
    expect(links).toEqual({ roleKey: 'cashier', permission: 'orders.create' });
    expect(session).toMatchObject({
      userId: seeded.user.id,
      deviceId: seeded.device.id,
      kind: 'pin',
    });
  });

  it('rejects a user whose tenant does not exist', async () => {
    const result = await outcome(() =>
      database.db.insert(users).values({
        id: uuidv7(),
        tenantId: uuidv7(),
        displayName: 'غريب',
        pinLookup: 'c'.repeat(64),
        pinHash: 'x',
      }),
    );

    expect(result.accepted).toBe(false);
  });

  it('allows a given PIN inside one tenant only', async () => {
    const sameTenant = await outcome(() =>
      database.db.insert(users).values({
        id: uuidv7(),
        tenantId: seeded.tenant.id,
        displayName: 'مقلّد',
        pinLookup: seeded.user.pinLookup,
        pinHash: 'argon2id$other',
      }),
    );

    expect(sameTenant.accepted).toBe(false);
    expect(sameTenant.error).toMatch(/pin_lookup|unique/i);
  });

  it('lets the same PIN exist in another tenant', async () => {
    const otherTenant = { id: uuidv7(), name: 'مطعم آخر' };
    await database.db.insert(tenants).values(otherTenant);

    const result = await outcome(() =>
      database.db.insert(users).values({
        id: uuidv7(),
        tenantId: otherTenant.id,
        displayName: 'خالد أيضاً',
        pinLookup: seeded.user.pinLookup,
        pinHash: 'argon2id$other',
      }),
    );

    expect(result.accepted).toBe(true);
  });

  it('lets several users have no PIN at all', async () => {
    await database.db.insert(users).values({
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      displayName: 'بلا رمز',
      email: 'a@example.ma',
    });

    const result = await outcome(() =>
      database.db.insert(users).values({
        id: uuidv7(),
        tenantId: seeded.tenant.id,
        displayName: 'بلا رمز أيضاً',
        email: 'b@example.ma',
      }),
    );

    expect(result.accepted).toBe(true);
  });

  it('rejects the same e-mail twice in a tenant', async () => {
    const result = await outcome(() =>
      database.db.insert(users).values({
        id: uuidv7(),
        tenantId: seeded.tenant.id,
        displayName: 'منسوخ',
        email: 'a@example.ma',
      }),
    );

    expect(result.accepted).toBe(false);
    expect(result.error).toMatch(/unique/i);
  });

  it('stores e-mail addresses in lower case only', async () => {
    const result = await outcome(() =>
      database.db.insert(users).values({
        id: uuidv7(),
        tenantId: seeded.tenant.id,
        displayName: 'مختلط',
        email: 'Mixed@Example.ma',
      }),
    );

    expect(result.accepted).toBe(false);
  });

  it('rejects a user who has no way to sign in', async () => {
    const result = await outcome(() =>
      database.db.insert(users).values({
        id: uuidv7(),
        tenantId: seeded.tenant.id,
        displayName: 'لا شيء',
      }),
    );

    expect(result.accepted).toBe(false);
  });

  it('rejects a PIN lookup without its verification hash', async () => {
    const result = await outcome(() =>
      database.db.insert(users).values({
        id: uuidv7(),
        tenantId: seeded.tenant.id,
        displayName: 'ناقص',
        pinLookup: 'd'.repeat(64),
      }),
    );

    expect(result.accepted).toBe(false);
  });

  it('rejects the same permission twice for a role', async () => {
    const result = await outcome(() =>
      database.db
        .insert(rolePermissions)
        .values({ roleId: seeded.role.id, permission: 'orders.create' }),
    );

    expect(result.accepted).toBe(false);
  });

  it('keeps the audit log append-only', async () => {
    await database.db.insert(auditLogs).values({
      id: uuidv7(),
      tenantId: seeded.tenant.id,
      action: 'user.signed_in',
      actorUserId: seeded.user.id,
    });

    const update = await outcome(() =>
      database.db
        .update(auditLogs)
        .set({ action: 'nothing.happened' })
        .where(eq(auditLogs.tenantId, seeded.tenant.id)),
    );
    const remove = await outcome(() =>
      database.db
        .delete(auditLogs)
        .where(eq(auditLogs.tenantId, seeded.tenant.id)),
    );
    const truncate = await outcome(() =>
      database.db.execute(sql`truncate table audit_logs`),
    );
    const rows = await database.db
      .select({ count: sql<number>`count(*)::int` })
      .from(auditLogs)
      .where(eq(auditLogs.tenantId, seeded.tenant.id));

    expect(update).toMatchObject({ accepted: false });
    expect(remove).toMatchObject({ accepted: false });
    expect(truncate).toMatchObject({ accepted: false });
    expect(rows[0]?.count).toBe(1);
  });

  it('holds exactly one node setting', async () => {
    await database.db.insert(nodeSettings).values({
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      mode: 'standalone',
    });

    const second = await outcome(() =>
      database.db.insert(nodeSettings).values({ mode: 'standalone' }),
    );
    const [setting] = await database.db.select().from(nodeSettings);

    expect(second.accepted).toBe(false);
    expect(setting).toMatchObject({
      tenantId: seeded.tenant.id,
      branchId: seeded.branch.id,
      mode: 'standalone',
    });
  });
});
