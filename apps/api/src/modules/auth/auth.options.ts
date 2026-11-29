import {
  type AuthenticationModuleOptions,
  type AuthenticationOptionsFactory,
} from '@nestjs/authentication';
import { Inject, Injectable } from '@nestjs/common';

import { AppConfig } from '../../config/app-config.js';

/**
 * The session configuration the package receives, read from the validated
 * environment rather than hardcoded: the two lifetimes (plan §5.3, with the
 * one-session compromise of plan §9.2), the cookie, and the origins allowed to
 * sign in from another origin (the web dev server on another port).
 */
@Injectable()
export class AuthOptions implements AuthenticationOptionsFactory {
  constructor(@Inject(AppConfig) private readonly config: AppConfig) {}

  createAuthenticationOptions(): AuthenticationModuleOptions {
    const idleMs = durationToMs(this.config.sessionIdleTtl);
    return {
      session: {
        // The env schema already guarantees the `<number><unit>` shape the
        // package's Duration accepts; the cast carries that guarantee over.
        absoluteTtl: this.config.sessionAbsoluteTtl as Duration,
        idleTtl: this.config.sessionIdleTtl as Duration,
        // The package refuses a touch interval longer than the idle timeout:
        // activity would be recorded too rarely, and active users signed out
        // as idle. A quarter of the idle deadline, capped at its usual minute.
        touchInterval: Math.max(1, Math.min(60_000, Math.floor(idleMs / 4))),
        cookie: { secure: this.config.cookieSecure, sameSite: 'strict' },
        trustedOrigins: this.config.trustedOrigins,
        metadata: (request: SessionRequest) => ({
          ip: request.ip ?? null,
          userAgent: request.headers['user-agent'] ?? null,
        }),
      },
    };
  }
}

/** The request facts sign-ins read, structurally the package's own. */
interface SessionRequest {
  headers: { 'user-agent'?: string | string[] };
  ip?: string;
}

type Duration = `${number}s` | `${number}m` | `${number}h` | `${number}d`;

const UNIT_MS: Record<string, number> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

/** Turns a validated duration into milliseconds. */
export function durationToMs(duration: string): number {
  const match = /^(\d+)(s|m|h|d)$/.exec(duration);
  if (match === null) {
    throw new Error(`Not a duration: ${duration}`);
  }
  return Number(match[1]) * UNIT_MS[match[2]!]!;
}
