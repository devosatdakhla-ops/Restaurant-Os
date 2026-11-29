import { ERROR_CODES } from '@ros/shared/errors';
import { describe, expect, it } from 'vitest';

import { ApiError } from '../../app/api-error.js';
import { describeUsersErrorKey } from './users-errors.js';

/** Every refusal the server can send the people pages, and the line it earns. */
describe('describeUsersErrorKey', () => {
  it('maps the known codes to their keys', () => {
    expect(
      describeUsersErrorKey(
        new ApiError(ERROR_CODES.usersEmailTaken, 'x', 409),
      ),
    ).toBe('admin.errors.emailTaken');
    expect(
      describeUsersErrorKey(
        new ApiError(ERROR_CODES.usersPinUnavailable, 'x', 409),
      ),
    ).toBe('admin.errors.pinUnavailable');
    expect(
      describeUsersErrorKey(new ApiError(ERROR_CODES.usersNotFound, 'x', 404)),
    ).toBe('admin.errors.notFound');
    expect(
      describeUsersErrorKey(
        new ApiError(ERROR_CODES.validationFailed, 'x', 400),
      ),
    ).toBe('admin.errors.invalid');
    expect(
      describeUsersErrorKey(new ApiError(ERROR_CODES.rateLimited, 'x', 429)),
    ).toBe('admin.errors.rateLimited');
    expect(
      describeUsersErrorKey(
        new ApiError(ERROR_CODES.networkUnreachable, 'x', 0),
      ),
    ).toBe('admin.errors.network');
  });

  it('falls back to the generic line for the codes it does not know', () => {
    expect(describeUsersErrorKey(new Error('boom'))).toBe(
      'admin.errors.unexpected',
    );
    expect(
      describeUsersErrorKey(
        new ApiError(ERROR_CODES.internalUnexpected, 'x', 500),
      ),
    ).toBe('admin.errors.unexpected');
  });
});
