import { ERROR_CODES, type ErrorCode } from '@ros/shared/errors';

import { ApiError } from '../../app/api-error.js';

/**
 * The message a failed write shows, as an i18n key the screen translates.
 * The server's codes are stable, so the mapping is exhaustive over the codes
 * the catalog and the settings can answer with — and anything else, a broken
 * network or a surprise, falls to the generic line.
 */
export function describeAdminErrorKey(error: unknown): string {
  const code =
    error instanceof ApiError ? (error.code as ErrorCode) : undefined;

  switch (code) {
    case ERROR_CODES.catalogNameTaken:
      return 'admin.errors.nameTaken';
    case ERROR_CODES.catalogNotFound:
    case ERROR_CODES.settingsNotFound:
      return 'admin.errors.notFound';
    case ERROR_CODES.catalogArchived:
      return 'admin.errors.archivedRef';
    case ERROR_CODES.catalogAlreadyAttached:
      return 'admin.errors.alreadyAttached';
    case ERROR_CODES.settingsTenderKeyTaken:
      return 'admin.errors.tenderKeyTaken';
    case ERROR_CODES.catalogDefaultExists:
    case ERROR_CODES.settingsDefaultExists:
      return 'admin.errors.defaultExists';
    // A meal cannot enter its own choices: the server owns the refusal, and
    // the message says so in the manager's language (M1-8).
    case ERROR_CODES.catalogComboCycle:
      return 'admin.errors.comboCycle';
    case ERROR_CODES.catalogComboExpected:
      return 'admin.errors.comboExpected';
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
