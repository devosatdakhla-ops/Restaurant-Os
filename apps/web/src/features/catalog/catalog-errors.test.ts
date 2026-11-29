import { ERROR_CODES } from '@ros/shared/errors';
import { describe, expect, it } from 'vitest';

import { ApiError } from '../../app/api-error.js';
import { describeAdminErrorKey } from './catalog-errors.js';

/** Every refusal the server can send the back office, and the line it earns. */
describe('describeAdminErrorKey', () => {
  it('maps the known codes to their keys', () => {
    expect(
      describeAdminErrorKey(
        new ApiError(ERROR_CODES.catalogNameTaken, 'x', 409),
      ),
    ).toBe('admin.errors.nameTaken');
    expect(
      describeAdminErrorKey(
        new ApiError(ERROR_CODES.catalogNotFound, 'x', 404),
      ),
    ).toBe('admin.errors.notFound');
    expect(
      describeAdminErrorKey(
        new ApiError(ERROR_CODES.settingsNotFound, 'x', 404),
      ),
    ).toBe('admin.errors.notFound');
    expect(
      describeAdminErrorKey(
        new ApiError(ERROR_CODES.catalogArchived, 'x', 409),
      ),
    ).toBe('admin.errors.archivedRef');
    expect(
      describeAdminErrorKey(
        new ApiError(ERROR_CODES.settingsTenderKeyTaken, 'x', 409),
      ),
    ).toBe('admin.errors.tenderKeyTaken');
    expect(
      describeAdminErrorKey(
        new ApiError(ERROR_CODES.settingsDefaultExists, 'x', 409),
      ),
    ).toBe('admin.errors.defaultExists');
    expect(
      describeAdminErrorKey(
        new ApiError(ERROR_CODES.validationFailed, 'x', 400),
      ),
    ).toBe('admin.errors.invalid');
    expect(
      describeAdminErrorKey(
        new ApiError(ERROR_CODES.networkUnreachable, 'x', 0),
      ),
    ).toBe('admin.errors.network');
  });

  it('falls back to the generic line for the codes it does not know', () => {
    expect(describeAdminErrorKey(new Error('boom'))).toBe(
      'admin.errors.unexpected',
    );
    expect(
      describeAdminErrorKey(
        new ApiError(ERROR_CODES.internalUnexpected, 'x', 500),
      ),
    ).toBe('admin.errors.unexpected');
  });
});
