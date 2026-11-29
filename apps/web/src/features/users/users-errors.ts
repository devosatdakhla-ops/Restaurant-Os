import { ERROR_CODES, type ErrorCode } from '@ros/shared/errors';

import { ApiError } from '../../app/api-error.js';

/**
 * The message a failed people write shows, as an i18n key the screen
 * translates. The server's codes are stable, so the mapping covers the codes
 * the users routes answer with — and anything else, a broken network or a
 * surprise, falls to the generic line.
 */
export function describeUsersErrorKey(error: unknown): string {
  const code =
    error instanceof ApiError ? (error.code as ErrorCode) : undefined;

  switch (code) {
    case ERROR_CODES.usersEmailTaken:
      return 'admin.errors.emailTaken';
    case ERROR_CODES.usersPinUnavailable:
      return 'admin.errors.pinUnavailable';
    case ERROR_CODES.usersNotFound:
      return 'admin.errors.notFound';
    case ERROR_CODES.validationFailed:
    case ERROR_CODES.requestInvalid:
      return 'admin.errors.invalid';
    case ERROR_CODES.rateLimited:
      return 'admin.errors.rateLimited';
    case ERROR_CODES.networkUnreachable:
      return 'admin.errors.network';
    default:
      return 'admin.errors.unexpected';
  }
}
