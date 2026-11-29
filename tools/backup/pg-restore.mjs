import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const databaseUrl = process.env.DATABASE_URL;
const dumpFile = process.argv[2];
if (!databaseUrl) {
  console.error('DATABASE_URL is required');
  process.exit(1);
}
if (!dumpFile || !existsSync(dumpFile)) {
  console.error(
    'Usage: DATABASE_URL=... node tools/backup/pg-restore.mjs <backup.dump>',
  );
  process.exit(1);
}
const restore = spawnSync(
  'pg_restore',
  ['--clean', '--if-exists', '--no-owner', '--dbname', databaseUrl, dumpFile],
  {
    stdio: 'inherit',
  },
);
process.exit(restore.status ?? 1);
