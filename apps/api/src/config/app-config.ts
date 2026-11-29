import { Injectable } from '@nestjs/common';

import { type Env, parseEnv, parseTrustedOrigins } from './env.js';

/** Typed, validated configuration. Inject it; never read process.env elsewhere. */
@Injectable()
export class AppConfig {
  private readonly env: Env;

  constructor() {
    // Startup must fail loudly on a bad variable, so parsing cannot be lazy.
    this.env = parseEnv(process.env);
  }

  get port(): number {
    return this.env.PORT;
  }

  get logLevel(): Env['LOG_LEVEL'] {
    return this.env.LOG_LEVEL;
  }

  /** The print worker's poll interval; zero keeps the loop from starting. */
  get printingPollMs(): number {
    return this.env.PRINTING_POLL_MS;
  }

  get dataDir(): string {
    return this.env.DATA_DIR;
  }

  get databaseUrl(): string | undefined {
    return this.env.DATABASE_URL;
  }

  get dbIsolatedDatabase(): boolean {
    return this.env.DB_ISOLATED_DATABASE;
  }

  /** Absolute session lifetime: activity never extends a session past it. */
  get sessionAbsoluteTtl(): Env['SESSION_ABSOLUTE_TTL'] {
    return this.env.SESSION_ABSOLUTE_TTL;
  }

  /** Idle timeout slid by activity. */
  get sessionIdleTtl(): Env['SESSION_IDLE_TTL'] {
    return this.env.SESSION_IDLE_TTL;
  }

  /** Origins whose pages may call this API cross-origin with unsafe methods. */
  get trustedOrigins(): string[] {
    return parseTrustedOrigins(this.env.TRUSTED_ORIGINS);
  }

  /** `Secure` on the session cookie: explicit override or plain HTTP locally. */
  get cookieSecure(): boolean {
    return this.env.COOKIE_SECURE ?? false;
  }
}
