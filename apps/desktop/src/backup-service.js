import { createHash } from 'node:crypto';
import {
  cp,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { basename, join, relative, resolve } from 'node:path';

async function copyTree(source, destination) {
  await mkdir(destination, { recursive: true });
  const entries = await readdir(source, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === 'backups') continue;
    const from = join(source, entry.name);
    const to = join(destination, entry.name);
    if (entry.isDirectory()) {
      await copyTree(from, to);
    } else if (entry.isFile()) {
      await cp(from, to);
    }
  }
}

async function sha256(filePath) {
  return createHash('sha256')
    .update(await readFile(filePath))
    .digest('hex');
}

async function listFiles(root, relativeRoot = root) {
  const result = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const filePath = join(root, entry.name);
    if (entry.isDirectory()) {
      result.push(...(await listFiles(filePath, relativeRoot)));
    } else if (entry.isFile()) {
      result.push({
        path: relative(relativeRoot, filePath).replaceAll('\\', '/'),
        sha256: await sha256(filePath),
      });
    }
  }
  return result.sort((left, right) => left.path.localeCompare(right.path));
}

export async function createVerifiedBackup({
  dataDir,
  backupsDir,
  retention = 7,
  label,
}) {
  await stat(dataDir);
  await mkdir(backupsDir, { recursive: true });
  const stamp = new Date()
    .toISOString()
    .replaceAll(':', '-')
    .replaceAll('.', '-');
  const finalDir = join(backupsDir, `${stamp}-${label ?? 'backup'}`);
  const stagingDir = `${finalDir}.partial`;
  await rm(stagingDir, { recursive: true, force: true });
  await copyTree(dataDir, stagingDir);

  const files = await listFiles(stagingDir);
  const manifest = {
    format: 'restaurant-os-backup',
    formatVersion: 1,
    createdAt: new Date().toISOString(),
    files,
  };
  await writeFile(
    join(stagingDir, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );

  manifest.files.push({
    path: 'manifest.json',
    sha256: await sha256(join(stagingDir, 'manifest.json')),
  });
  await writeFile(
    join(stagingDir, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  await rename(stagingDir, finalDir);

  const siblings = (await readdir(backupsDir, { withFileTypes: true }))
    .filter(
      (entry) =>
        entry.isDirectory() &&
        !entry.name.endsWith('.partial') &&
        !entry.name.endsWith('.recovery'),
    )
    .map((entry) => entry.name)
    .sort();
  for (const oldName of siblings.slice(
    0,
    Math.max(0, siblings.length - retention),
  )) {
    await rm(join(backupsDir, oldName), { recursive: true, force: true });
  }
  return finalDir;
}

export async function verifyBackup(backupDir) {
  const manifestPath = join(backupDir, 'manifest.json');
  const raw = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (raw.format !== 'restaurant-os-backup' || raw.formatVersion !== 1) {
    throw new Error('Unsupported backup format');
  }

  const manifestFile = raw.files.find((file) => file.path === 'manifest.json');
  if (manifestFile === undefined) {
    throw new Error('Backup manifest is missing');
  }
  const manifestWithHash = {
    ...raw,
    files: raw.files.filter((file) => file.path !== 'manifest.json'),
  };
  const canonicalWithoutManifestHash = `${JSON.stringify(manifestWithHash, null, 2)}\n`;
  const manifestSha = createHash('sha256')
    .update(canonicalWithoutManifestHash)
    .digest('hex');
  if (manifestSha !== manifestFile.sha256) {
    throw new Error('Backup manifest hash is invalid');
  }

  for (const file of raw.files.filter(
    (item) => item.path !== 'manifest.json',
  )) {
    const filePath = resolve(backupDir, file.path);
    const relativePath = relative(resolve(backupDir), filePath);
    if (
      relativePath === '..' ||
      relativePath.startsWith(
        `..${process.platform === 'win32' ? '\\' : '/'}`,
      ) ||
      relativePath.includes('\0')
    ) {
      throw new Error('Backup contains an invalid path');
    }
    if ((await sha256(filePath)) !== file.sha256) {
      throw new Error(`Backup file failed verification: ${file.path}`);
    }
  }
  return raw;
}

export async function restoreVerifiedBackup({ backupDir, dataDir }) {
  await verifyBackup(backupDir);
  const parent = resolve(dataDir, '..');
  const stamp = new Date()
    .toISOString()
    .replaceAll(':', '-')
    .replaceAll('.', '-');
  const recoveryDir = join(parent, `${basename(dataDir)}.pre-restore-${stamp}`);
  const stagingDir = join(parent, `${basename(dataDir)}.restore-${stamp}`);
  await rm(recoveryDir, { recursive: true, force: true });
  await rm(stagingDir, { recursive: true, force: true });

  await cp(backupDir, stagingDir, { recursive: true });
  await rm(join(stagingDir, 'manifest.json'), { force: true });
  await mkdir(dataDir, { recursive: true }).catch(() => {});
  await rename(dataDir, recoveryDir);
  try {
    await rename(stagingDir, dataDir);
  } catch (error) {
    await rm(dataDir, { recursive: true, force: true });
    await rename(recoveryDir, dataDir);
    throw error;
  }
  return dataDir;
}
