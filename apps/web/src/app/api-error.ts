import { ERROR_CODES, type ErrorCode } from '@ros/shared/errors';

const KNOWN_CODES: readonly string[] = Object.values(ERROR_CODES);

function isKnownCode(code: string): code is ErrorCode {
  return KNOWN_CODES.includes(code);
}

/**
 * A request that failed, carrying the server's stable code so a screen can
 * explain why. `status` is the HTTP status, or 0 when no server answered.
 */
export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: unknown;

  constructor(
    code: ErrorCode,
    message: string,
    status: number,
    details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function toKnownCode(code: string): ErrorCode {
  // A code this build does not know (a newer server) must not crash the screen.
  return isKnownCode(code) ? code : ERROR_CODES.internalUnexpected;
}
