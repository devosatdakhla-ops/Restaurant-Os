import { isPostgresUrl } from '@ros/db';
import { z } from 'zod';

const LOG_LEVELS = [
  'silent',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
] as const;

/** A duration the session layer accepts: a positive integer with one of the s/m/h/d units. */
const DURATION_PATTERN = /^\d+(s|m|h|d)$/;

/**
 * Every environment variable the server reads. Anything not declared here is
 * ignored, so a typo in a variable name cannot silently change behavior.
 */
const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  /** Branch: directory holding the local database, uploaded files and backups. */
  DATA_DIR: z.string().min(1).default('./data'),
  /**
   * Cloud: connection string of the PostgreSQL server. When unset, the local
   * PGlite engine is used. A value that is not a postgres:// URL counts as
   * unset: something else exported that name, and the app cannot open such a
   * database (a branch keeps running on PGlite; the cloud role still refuses
   * to start without one — see DbContext).
   */
  DATABASE_URL: z.preprocess(
    (value) =>
      typeof value === 'string' && isPostgresUrl(value) ? value : undefined,
    z.string().url().optional(),
  ),
  /** Absolute session lifetime, and the idle timeout slid by activity. See plan §5.3. */
  SESSION_ABSOLUTE_TTL: z.string().regex(DURATION_PATTERN).default('7d'),
  SESSION_IDLE_TTL: z.string().regex(DURATION_PATTERN).default('12h'),
  /**
   * Origins, comma-separated, whose pages may call the API cross-origin with
   * state-changing requests: the web dev server on another port, and later the
   * hosted web app. The branch web app itself is same-origin and needs no entry.
   */
  TRUSTED_ORIGINS: z.string().default('http://localhost:5173'),
  /**
   * The print worker's poll interval in milliseconds (M2-12). Zero keeps the
   * worker home — the tests drive `runOnce()` by hand.
   */
  PRINTING_POLL_MS: z.coerce.number().int().min(0).max(60_000).default(1_000),
  /**
   * Forces `Secure` on the session cookie. Unset means "derive from the role":
   * secure in the cloud, plain on the branch LAN, which is HTTP in this phase
   * (plan §9.2).
   */
  COOKIE_SECURE: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.stringbool().optional(),
  ),
  /**
   * Tests only, and only together with DATABASE_URL: creates a throwaway database.
   * An empty value counts as unset, since shell profiles often export flags as empty strings.
   */
  DB_ISOLATED_DATABASE: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.stringbool().default(false),
  ),
});

export type Env = z.infer<typeof envSchema>;

/** Splits the comma-separated TRUSTED_ORIGINS value, dropping blanks. */
export function parseTrustedOrigins(raw: string): string[] {
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

export class EnvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EnvError';
  }
}

/** Validates raw environment variables. Throws EnvError naming every invalid key. */
export function parseEnv(raw: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(raw);

  if (!result.success) {
    // Sorted so the report is deterministic regardless of issue order.
    const lines = result.error.issues
      .map(
        (issue) =>
          `- ${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`,
      )
      .sort();
    throw new EnvError(`Invalid environment variables:\n${lines.join('\n')}`);
  }

  return result.data;
}
