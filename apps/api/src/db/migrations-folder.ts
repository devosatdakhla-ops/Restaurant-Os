import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Finds the SQL migrations for the server. In production they are copied next to
 * the bundle; in development they stay in the database package's source tree.
 *
 * `moduleUrl` is the URL of the module that calls this: `import.meta.url`.
 */
export function findMigrationsFolder(moduleUrl: string): string {
  const candidates = [
    // apps/api/dist/main.ts is bundled to dist/main.js, so "./migrations" is dist/migrations.
    fileURLToPath(new URL('./migrations', moduleUrl)),
    // apps/api/src/db/x.ts running from source: four levels up is the repository root.
    fileURLToPath(new URL('../../../../packages/db/migrations', moduleUrl)),
  ];

  const found = candidates.find((candidate) => existsSync(candidate));
  if (found === undefined) {
    throw new Error(
      `Migrations folder not found. Looked in: ${candidates.join(', ')}`,
    );
  }
  return found;
}
