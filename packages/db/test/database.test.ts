import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  appMeta,
  countAppliedMigrations,
  createDatabase,
  type Database,
  type DatabaseConfig,
  isPostgresUrl,
  MIGRATIONS_FOLDER,
  runMigrations,
} from '../src/index.js';

interface Target {
  label: string;
  config: DatabaseConfig;
}

// The suite runs on PGlite by default. When DATABASE_URL points at a real server (npm run test:pg),
// the same tests also run on PostgreSQL, inside a database created for this run alone. A value that
// is not a postgres:// URL (a `file:` URL exported by an unrelated tool) counts as unset.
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

describe.each(targets)('$label', ({ config }) => {
  let database: Database;

  beforeAll(async () => {
    database = await createDatabase(config);
    await runMigrations(database, { migrationsFolder: MIGRATIONS_FOLDER });
  });

  afterAll(async () => {
    await database?.close();
  });

  it('answers a trivial query', async () => {
    const result = await database.db.execute(sql`select 1 as one`);

    expect(result.rows).toEqual([{ one: 1 }]);
  });

  it('creates the tables the migrations define', async () => {
    await expect(database.db.select().from(appMeta)).resolves.toEqual([]);
  });

  it('applies every migration exactly once', async () => {
    const files = (await readdir(MIGRATIONS_FOLDER)).filter((name) =>
      name.endsWith('.sql'),
    );
    expect(files.length).toBeGreaterThan(0);

    await runMigrations(database, { migrationsFolder: MIGRATIONS_FOLDER });
    expect(await countAppliedMigrations(database)).toBe(files.length);

    await runMigrations(database, { migrationsFolder: MIGRATIONS_FOLDER });
    expect(await countAppliedMigrations(database)).toBe(files.length);
  });

  it('keeps the writes of a transaction that succeeds', async () => {
    await database.db.transaction(async (tx) => {
      await tx
        .insert(appMeta)
        .values({ key: 'committed', value: { ok: true } });
    });

    const rows = await database.db
      .select()
      .from(appMeta)
      .where(eq(appMeta.key, 'committed'));
    expect(rows).toEqual([{ key: 'committed', value: { ok: true } }]);
  });

  it('rolls back a transaction that throws', async () => {
    const attempt = database.db.transaction(async (tx) => {
      await tx
        .insert(appMeta)
        .values({ key: 'rolled-back', value: { ok: true } });
      throw new Error('abort');
    });

    await expect(attempt).rejects.toThrow('abort');

    const rows = await database.db
      .select()
      .from(appMeta)
      .where(eq(appMeta.key, 'rolled-back'));
    expect(rows).toEqual([]);
  });
});

describe('PGlite on disk', () => {
  let dataDir: string;

  beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'ros-db-'));
  });

  afterAll(async () => {
    await rm(dataDir, { recursive: true, force: true });
  });

  it('keeps data after close and reopen', async () => {
    const first = await createDatabase({ kind: 'pglite', dataDir });
    await runMigrations(first, { migrationsFolder: MIGRATIONS_FOLDER });
    await first.db
      .insert(appMeta)
      .values({ key: 'persisted', value: { ok: true } });
    await first.close();

    const second = await createDatabase({ kind: 'pglite', dataDir });
    const rows = await second.db
      .select()
      .from(appMeta)
      .where(eq(appMeta.key, 'persisted'));

    expect(rows).toEqual([{ key: 'persisted', value: { ok: true } }]);
    await second.close();
  });
});
