import { createHmac, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Inject, Injectable } from '@nestjs/common';

import { AppConfig } from '../../config/app-config.js';

/** Bytes of the HMAC key. Enough for SHA-256 against four-digit guesses. */
const KEY_BYTES = 32;

const KEY_FILE_NAME = 'pin-lookup.key';

/**
 * Secret that turns a PIN into its `pin_lookup` digest (plan §5.3, decision P4).
 * It never reaches the database: on a branch it lives in a file under DATA_DIR
 * created on first run; in the cloud it comes from the environment. A copy of
 * the database alone therefore holds no PIN an attacker could search by.
 */
@Injectable()
export class PinLookupKeyService {
  private cached: Promise<Buffer> | undefined;

  constructor(@Inject(AppConfig) private readonly config: AppConfig) {}

  /** Loads the key once and reuses it for the life of the process. */
  get(): Promise<Buffer> {
    this.cached ??= this.load();
    return this.cached;
  }

  private async load(): Promise<Buffer> {
    return loadOrCreateKeyFile(this.config.dataDir);
  }
}

/**
 * Reads the branch's key file, creating it on first run. Callers other than the
 * service (the seed, the tests) share this one path, so everything digests PINs
 * with the same key.
 */
export async function loadOrCreateKeyFile(dataDir: string): Promise<Buffer> {
  const file = join(dataDir, 'secrets', KEY_FILE_NAME);
  const existing = await readFile(file).catch(() => undefined);
  if (existing !== undefined && existing.length >= KEY_BYTES) {
    return existing;
  }

  const key = randomBytes(KEY_BYTES);
  await mkdir(join(dataDir, 'secrets'), { recursive: true });
  await writeFile(file, key, { mode: 0o600 });
  return key;
}

/** The digest a PIN is found by: fast, deterministic, and blind without the key. */
export function pinLookupDigest(pin: string, key: Buffer): string {
  return createHmac('sha256', key).update(pin, 'utf8').digest('hex');
}
