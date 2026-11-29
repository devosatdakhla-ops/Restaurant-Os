import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  createVerifiedBackup,
  restoreVerifiedBackup,
  verifyBackup,
} from '../src/backup-service.js';

test('creates, verifies, restores, and retains verified backups', async () => {
  const root = await mkdtemp(join(tmpdir(), 'restaurant-os-backup-'));
  const dataDir = join(root, 'data');
  const backupsDir = join(root, 'backups');
  await mkdir(join(dataDir, 'pglite'), { recursive: true });
  await writeFile(join(dataDir, 'pglite', 'database.bin'), 'current-data');

  try {
    await createVerifiedBackup({
      dataDir,
      backupsDir,
      retention: 2,
      label: 'test',
    });
    await createVerifiedBackup({
      dataDir,
      backupsDir,
      retention: 2,
      label: 'test',
    });

    const names = await readdir(backupsDir);
    assert.equal(names.length, 2);
    const backupDir = join(backupsDir, names[0]);
    await verifyBackup(backupDir);

    await writeFile(
      join(dataDir, 'pglite', 'database.bin'),
      'replacement-data',
    );
    await restoreVerifiedBackup({ backupDir, dataDir });
    assert.equal(
      await readFile(join(dataDir, 'pglite', 'database.bin'), 'utf8'),
      'current-data',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
