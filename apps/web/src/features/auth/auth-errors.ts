import { ERROR_CODES } from '@ros/shared/errors';

import { ApiError } from '../../app/api-error.js';

/** The i18n keys this mapper can answer with. Both language packs define them. */
export type AuthErrorMessageKey =
  | 'login.error.invalidCredentials'
  | 'login.error.locked'
  | 'login.error.lockedGeneric'
  | 'login.error.rateLimited'
  | 'login.error.network'
  | 'login.error.setupRequired'
  | 'login.error.unexpected';

export interface AuthErrorView {
  key: AuthErrorMessageKey;
  /** Interpolation values for the key, such as the seconds a lock asks for. */
  values?: { seconds: number };
}

interface LockDetails {
  retryAfterSeconds?: unknown;
}

/** The seconds a lock asks the user to wait, when the server said so. */
function retrySecondsOf(details: unknown): number | undefined {
  if (
    typeof details !== 'object' ||
    details === null ||
    !('retryAfterSeconds' in details)
  ) {
    return undefined;
  }
  const seconds = (details as LockDetails).retryAfterSeconds;
  return typeof seconds === 'number' && Number.isFinite(seconds)
    ? Math.max(1, Math.ceil(seconds))
    : undefined;
}

/**
 * Turns a failed sign-in into a screen message: one key per cause, an unknown
 * code collapses into the generic one. The copy lives in the language packs,
 * never here, and a wrong answer never says which part of the credentials
 * failed (the server guarantees that; this mapper keeps it that way).
 */
export function describeAuthError(error: unknown): AuthErrorView | undefined {
  if (!(error instanceof ApiError)) {
    return undefined;
  }
  switch (error.code) {
    case ERROR_CODES.authInvalidCredentials:
      return { key: 'login.error.invalidCredentials' };
    case ERROR_CODES.authAccountLocked:
    case ERROR_CODES.authDeviceLocked: {
      const seconds = retrySecondsOf(error.details);
      return seconds === undefined
        ? { key: 'login.error.lockedGeneric' }
        : { key: 'login.error.locked', values: { seconds } };
    }
    case ERROR_CODES.rateLimited:
      return { key: 'login.error.rateLimited' };
    case ERROR_CODES.networkUnreachable:
      return { key: 'login.error.network' };
    case ERROR_CODES.setupRequired:
      return { key: 'login.error.setupRequired' };
    default:
      return { key: 'login.error.unexpected' };
  }
}
