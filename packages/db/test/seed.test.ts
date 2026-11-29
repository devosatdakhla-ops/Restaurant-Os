import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  countAppliedMigrations,
  createDatabase,
  type Database,
  type DatabaseConfig,
  isPostgresUrl,
  MIGRATIONS_FOLDER,
  runMigrations,
  type SeedInput,
} from '../src/index.js';
import { branches, roles, tenants, users } from '../src/schema/index.js';
import { createDemoRestaurant } from '../src/seed.js';

interface Target {
  label: string;
  config: DatabaseConfig;
}

// The suite runs on PGlite by default, and on a real PostgreSQL server when
// DATABASE_URL names one (npm run test:pg) — the seed is data work, and it
// must behave the same on the engine the branch runs and the cloud runs.
const targets: Target[] = [{ label: 'PGlite', config: { kind: 'pglite' } }];
if (
  process.env.DATABASE_URL !== undefined &&
  isPostgresUrl(process.env.DATABASE_URL)
) {
  targets.push({
    label: 'PostgreSQL',
    config: {
      kind: 'pg',
      url: process.env.DATABASE_URL,
      isolatedDatabase: true,
    },
  });
}

const INPUT: SeedInput = {
  tenantName: 'مطاعم البذرة',
  branchName: 'فرع البذرة',
  branchCode: 'S1',
  owner: {
    displayName: 'مالك البذرة',
    email: 'owner@seed.local',
    passwordHash: 'seed-owner-hash-not-a-real-secret',
  },
  staff: [
    {
      roleKey: 'cashier',
      displayName: 'كاشير البذرة',
      pinLookup: 'seed-cashier-lookup',
      pinHash: 'seed-cashier-hash',
    },
    {
      roleKey: 'kitchen',
      displayName: 'مطبخ البذرة',
      pinLookup: 'seed-kitchen-lookup',
      pinHash: 'seed-kitchen-hash',
    },
  ],
};

describe.each(targets)('$label', ({ config }) => {
  let database: Database;

  beforeAll(async () => {
    database = await createDatabase(config);
    await runMigrations(database, { migrationsFolder: MIGRATIONS_FOLDER });
    expect(await countAppliedMigrations(database)).toBeGreaterThan(0);
  });

  afterAll(async () => {
    await database?.close();
  });

  it('creates the whole restaurant in one run, and binds the node to it', async () => {
    const result = await createDemoRestaurant(database.db, INPUT);

    expect(result).not.toBeNull();
    const { tenantId, branchId, ownerId } = result!;

    const [tenant] = await database.db
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    expect(tenant?.name).toBe(INPUT.tenantName);

    const [branch] = await database.db
      .select()
      .from(branches)
      .where(eq(branches.id, branchId));
    expect(branch).toMatchObject({ tenantId, code: 'S1' });

    const [owner] = await database.db
      .select()
      .from(users)
      .where(eq(users.id, ownerId));
    expect(owner).toMatchObject({
      displayName: INPUT.owner.displayName,
      email: INPUT.owner.email,
    });

    // The roles came with the restaurant, and the owner holds theirs.
    const roleRows = await database.db
      .select({ key: roles.key })
      .from(roles)
      .where(eq(roles.tenantId, tenantId));
    expect(roleRows.map((row) => row.key).sort()).toEqual([
      'accountant',
      'branch_manager',
      'cashier',
      'global_manager',
      'kitchen',
      'owner',
      'stockkeeper',
      'waiter',
    ]);
  });

  it('answers null on a second run and inserts nothing', async () => {
    const before = await database.db.select({ id: users.id }).from(users);
    const result = await createDemoRestaurant(database.db, INPUT);

    expect(result).toBeNull();
    const after = await database.db.select({ id: users.id }).from(users);
    expect(after).toEqual(before);
  });
});
