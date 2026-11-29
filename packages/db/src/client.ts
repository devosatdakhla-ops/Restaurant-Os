import { randomUUID } from 'node:crypto';

import { PGlite } from '@electric-sql/pglite';
import {
  drizzle as drizzlePg,
  type NodePgDatabase,
} from 'drizzle-orm/node-postgres';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
import {
  drizzle as drizzlePglite,
  type PgliteDatabase,
} from 'drizzle-orm/pglite';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import { Pool } from 'pg';

import { quoteIdentifier } from './quote-identifier.js';
import * as schema from './schema.js';

export type Schema = typeof schema;

/**
 * What every part of the application sees, whichever engine is behind it:
 * PGlite inside a branch, PostgreSQL in the cloud. Both expose the same query
 * builder, so repositories are written once and run on either.
 */
export type Db = PgliteDatabase<Schema> | NodePgDatabase<Schema>;

export type DatabaseKind = 'pglite' | 'pg';

export type DatabaseConfig =
  /** In-process PostgreSQL. Without `dataDir` it lives in memory, which suits tests. */
  | { kind: 'pglite'; dataDir?: string }
  /**
   * PostgreSQL over the network.
   * `isolatedDatabase` creates a throwaway database that `close()` drops, so test
   * files running in parallel never see each other's tables. Never use it outside tests.
   */
  | { kind: 'pg'; url: string; isolatedDatabase?: boolean };

export interface Database {
  readonly kind: DatabaseKind;
  readonly db: Db;
  /** Schema that holds the migration ledger. */
  readonly migrationsSchema: string;
  /**
   * Applies the pending migrations in order. Safe to call on every startup: an already
   * applied migration is never applied twice.
   */
  applyMigrations(options: { migrationsFolder: string }): Promise<void>;
  close(): Promise<void>;
}

/** Drizzle's default name for the schema that holds its migration ledger. */
const DEFAULT_MIGRATIONS_SCHEMA = 'drizzle';

/**
 * Whether a URL names a PostgreSQL server this factory could open. Only
 * `postgres://` and `postgresql://` count: another value that shares the
 * `DATABASE_URL` name (a `file:` URL exported by an unrelated tool, for
 * example) is not a database, and code that picks an engine by it must treat
 * it as absent rather than try to connect and crash.
 */
export function isPostgresUrl(url: string): boolean {
  return /^postgres(ql)?:\/\//.test(url);
}

/** The same server URL, pointing at another database on that server. */
function urlForDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

export async function createDatabase(
  config: DatabaseConfig,
): Promise<Database> {
  if (config.kind === 'pglite') {
    // In-memory unless a directory is given: a branch passes its data directory, tests pass nothing.
    const client = new PGlite(
      config.dataDir === undefined ? undefined : { dataDir: config.dataDir },
    );
    const db = drizzlePglite({ client, schema });

    return {
      kind: 'pglite',
      db,
      migrationsSchema: DEFAULT_MIGRATIONS_SCHEMA,
      applyMigrations: (options) =>
        migratePglite(db, {
          ...options,
          migrationsSchema: DEFAULT_MIGRATIONS_SCHEMA,
        }),
      close: () => client.close(),
    };
  }

  const testDatabase =
    config.isolatedDatabase === true
      ? `ros_test_${randomUUID().replaceAll('-', '')}`
      : undefined;

  // A throwaway database is created, and later dropped, through the server's maintenance database.
  const maintenance =
    testDatabase === undefined
      ? undefined
      : new Pool({
          connectionString: urlForDatabase(config.url, 'postgres'),
          max: 1,
        });
  if (maintenance !== undefined && testDatabase !== undefined) {
    await maintenance.query(`create database ${quoteIdentifier(testDatabase)}`);
  }

  const pool = new Pool({
    connectionString:
      testDatabase === undefined
        ? config.url
        : urlForDatabase(config.url, testDatabase),
    max: 10,
  });
  const db = drizzlePg({ client: pool, schema });

  return {
    kind: 'pg',
    db,
    migrationsSchema: DEFAULT_MIGRATIONS_SCHEMA,
    applyMigrations: (options) =>
      migratePg(db, {
        ...options,
        migrationsSchema: DEFAULT_MIGRATIONS_SCHEMA,
      }),
    async close() {
      // The pool relays an idle client's error upward, and a client that is
      // force-terminated by the drop below while its socket is still closing
      // raises exactly that. Swallow it: the pool is going away either way.
      pool.on('error', () => {});
      try {
        await pool.end();
      } finally {
        try {
          if (maintenance !== undefined && testDatabase !== undefined) {
            // WITH FORCE ends anything still connected, so a test that leaked a client cannot block cleanup.
            await maintenance.query(
              `drop database ${quoteIdentifier(testDatabase)} with (force)`,
            );
          }
        } finally {
          await maintenance?.end();
        }
      }
    },
  };
}
