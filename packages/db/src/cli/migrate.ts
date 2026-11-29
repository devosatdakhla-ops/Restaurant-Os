import { resolve } from 'node:path';

import {
  countAppliedMigrations,
  createDatabase,
  MIGRATIONS_FOLDER,
  runMigrations,
} from '../index.js';

/**
 * Applies the pending migrations to the database the environment points at.
 *
 *   DATABASE_URL=postgres://... npm run db:migrate   cloud: the PostgreSQL server
 *   DATA_DIR=/path/to/data npm run db:migrate        branch: PGlite under the data directory
 *
 * A branch server also migrates itself at startup, so this is mainly for the cloud.
 */
async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  const database = url
    ? await createDatabase({ kind: 'pg', url })
    : await createDatabase({
        kind: 'pglite',
        dataDir: resolve(process.env.DATA_DIR ?? './data', 'pglite'),
      });

  await runMigrations(database, { migrationsFolder: MIGRATIONS_FOLDER });
  console.log(
    `migrations applied: ${await countAppliedMigrations(database)} (${database.kind}${url ? '' : `, ${database.migrationsSchema} schema`})`,
  );
  await database.close();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
