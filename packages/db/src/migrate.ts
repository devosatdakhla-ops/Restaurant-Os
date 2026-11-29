import { fileURLToPath } from 'node:url';

import { sql } from 'drizzle-orm';

import type { Database } from './client.js';
import { quoteIdentifier } from './quote-identifier.js';

/** Applies the pending migrations of `database`, in order. See `Database.applyMigrations`. */
export async function runMigrations(
  database: Database,
  options: { migrationsFolder: string },
): Promise<void> {
  await database.applyMigrations(options);
}

/** Number of rows in the migration ledger, which is the number of applied migrations. */
export async function countAppliedMigrations(
  database: Database,
): Promise<number> {
  const ledger = `${quoteIdentifier(database.migrationsSchema)}."__drizzle_migrations"`;
  const result = await database.db.execute(
    sql`select count(*)::int as count from ${sql.raw(ledger)}`,
  );
  const row = result.rows[0] as { count: number } | undefined;
  return row?.count ?? 0;
}

/**
 * Absolute path of the SQL migrations in this package's source tree. Only valid when the
 * package runs from source (tests, the CLI). A bundled server must pass its own copy.
 */
export const MIGRATIONS_FOLDER = fileURLToPath(
  new URL('../migrations', import.meta.url),
);
