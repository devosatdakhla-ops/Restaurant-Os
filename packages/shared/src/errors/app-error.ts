import type { ErrorCode } from './codes.js';

/**
 * Domain error. `code` is stable and machine-readable, so a client can react to
 * it and a test can assert on it. The message is a developer-facing fallback,
 * never user-facing copy.
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly details: unknown;

  constructor(
    code: ErrorCode,
    message: string,
    options: { details?: unknown; cause?: unknown } = {},
  ) {
    super(
      message,
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.name = 'AppError';
    this.code = code;
    this.details = options.details;
  }
}
