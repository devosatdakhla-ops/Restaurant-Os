import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { type OnModuleDestroy } from '@nestjs/common';
import {
  createDatabase,
  type Database,
  type DatabaseKind,
  type Db,
  runMigrations,
} from '@ros/db';
import { sql } from 'drizzle-orm';

import type { AppConfig } from '../config/app-config.js';
import { EnvError } from '../config/env.js';
import { findMigrationsFolder } from './migrations-folder.js';

export interface DatabaseStatus {
  kind: DatabaseKind;
  status: 'up' | 'down';
}

/**
 * Opens the engine on a branch. A first run has no data directory yet, and the
 * engine creates one level of it at most, so the path is created here first.
 */
async function openLocalDatabase(dataDir: string): Promise<Database> {
  await mkdir(dataDir, { recursive: true });
  return createDatabase({ kind: 'pglite', dataDir });
}

/**
 * The one gateway to the database. Services inject it and query through `db`,
 * so the engine behind it (PGlite in a branch, PostgreSQL in the cloud) never
 * leaks into application code. It owns the connection: closing the app closes it.
 */
export class DbContext implements OnModuleDestroy {
  private closed = false;

  private constructor(
    private readonly database: Database,
    private readonly migrationsFolder: string,
  ) {}

  get db(): Db {
    return this.database.db;
  }

  get kind(): DatabaseKind {
    return this.database.kind;
  }

  static async create(config: AppConfig): Promise<DbContext> {
    if (
      process.env.NODE_ENV === 'production' &&
      config.databaseUrl === undefined
    ) {
      throw new EnvError('DATABASE_URL is required in production');
    }
    const database =
      config.databaseUrl === undefined
        ? await openLocalDatabase(join(config.dataDir, 'pglite'))
        : await createDatabase({
            kind: 'pg',
            url: config.databaseUrl,
            isolatedDatabase: config.dbIsolatedDatabase,
          });
    return new DbContext(database, findMigrationsFolder(import.meta.url));
  }

  /**
   * Applies the pending migrations, in order. Idempotent. On PostgreSQL a
   * transaction-level advisory lock serializes concurrent startup (multiple
   * cloud containers behind one database); PGlite is single-writer by design,
   * so no lock is needed there.
   */
  async migrate(): Promise<void> {
    if (this.kind === 'pg') {
      // A fixed application-wide key; released with the session/transaction.
      await this.db.execute(
        sql`select pg_advisory_lock(hashtext('ros:migrate'))`,
      );
      try {
        await runMigrations(this.database, {
          migrationsFolder: this.migrationsFolder,
        });
      } finally {
        await this.db.execute(
          sql`select pg_advisory_unlock(hashtext('ros:migrate'))`,
        );
      }
      return;
    }
    await runMigrations(this.database, {
      migrationsFolder: this.migrationsFolder,
    });
  }

  /** Never throws: health reporting must work when the database is the thing that is broken. */
  async checkDatabase(): Promise<DatabaseStatus> {
    try {
      await this.database.db.execute(sql`select 1`);
      return { kind: this.kind, status: 'up' };
    } catch {
      return { kind: this.kind, status: 'down' };
    }
  }

  async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    await this.database.close();
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }
}
