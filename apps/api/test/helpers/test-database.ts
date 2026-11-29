import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { isPostgresUrl } from '@ros/db';

/** Only a postgres:// URL names a server the tests could open; anything else sharing the
 * variable's name (a `file:` URL exported by an unrelated tool) counts as unset. */
const onPostgres =
  process.env.DATABASE_URL !== undefined &&
  isPostgresUrl(process.env.DATABASE_URL);

/** Engine the API tests run against: PGlite by default, PostgreSQL under `npm run test:pg`. */
export const DATABASE_KIND = onPostgres ? 'pg' : 'pglite';

/**
 * Sets the database environment before the app reads it, and returns a function that
 * removes whatever this run created.
 */
export async function prepareTestDatabase(): Promise<() => Promise<void>> {
  if (onPostgres) {
    // Every test file gets a database of its own, so files running in parallel never collide.
    // `closeTestApp` drops it when the app closes.
    process.env.DB_ISOLATED_DATABASE = '1';
    return async () => undefined;
  }

  const root = await mkdtemp(join(tmpdir(), 'ros-api-'));
  // Deliberately missing: a real first run starts with no data directory at all,
  // and the server has to create it itself.
  const dataDir = join(root, 'fresh', 'data');
  process.env.DATA_DIR = dataDir;
  return () => rm(root, { recursive: true, force: true });
}
