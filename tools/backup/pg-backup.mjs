import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL is required');
  process.exit(1);
}
const outputDir = resolve(process.env.BACKUP_DIR ?? 'backups/postgres');
const retention = Number(process.env.RETENTION ?? '7');
mkdirSync(outputDir, { recursive: true });
const stamp = new Date()
  .toISOString()
  .replaceAll(':', '-')
  .replaceAll('.', '-');
const output = join(outputDir, `restaurant-os-${stamp}.dump`);
const dump = spawnSync(
  'pg_dump',
  ['--format=custom', '--no-owner', '--dbname', databaseUrl, '--file', output],
  {
    stdio: 'inherit',
  },
);
if (dump.status !== 0) {
  process.exit(dump.status ?? 1);
}
writeFileSync(
  `${output}.manifest.json`,
  JSON.stringify(
    {
      format: 'restaurant-os-postgres-dump',
      createdAt: new Date().toISOString(),
      file: output,
      retention,
    },
    null,
    2,
  ),
);
const siblings = readdirSync(outputDir)
  .filter((name) => name.endsWith('.dump'))
  .map((name) => ({ name, at: statSync(join(outputDir, name)).mtimeMs }))
  .sort((left, right) => left.at - right.at);
for (const stale of siblings.slice(
  0,
  Math.max(0, siblings.length - retention),
)) {
  rmSync(join(outputDir, stale.name), { force: true });
  rmSync(join(outputDir, `${stale.name}.manifest.json`), { force: true });
}
console.log(`Live PostgreSQL backup created: ${output}`);
