import { type ErrorCode } from '@ros/shared/errors';
import { describe, expect, it } from 'vitest';

import { ApiError } from '../../app/api-error.js';
import { describeAuthError } from './auth-errors.js';

function apiError(code: ErrorCode, details?: unknown): ApiError {
  return new ApiError(code, 'test message', 400, details);
}

describe('describeAuthError', () => {
  it('answers nothing when there is no error to describe', () => {
    expect(describeAuthError(null)).toBeUndefined();
    expect(describeAuthError('not an error')).toBeUndefined();
  });

  it('hides which part of the credentials failed', () => {
    expect(describeAuthError(apiError('auth.invalid_credentials'))).toEqual({
      key: 'login.error.invalidCredentials',
    });
  });

  it('counts down the seconds a lock asked for', () => {
    expect(
      describeAuthError(
        apiError('auth.device_locked', { retryAfterSeconds: 41.2 }),
      ),
    ).toEqual({
      key: 'login.error.locked',
      values: { seconds: 42 },
    });
    expect(
      describeAuthError(
        apiError('auth.account_locked', { retryAfterSeconds: 0 }),
      ),
    ).toEqual({
      key: 'login.error.locked',
      values: { seconds: 1 },
    });
  });

  it('answers without a clock when the server said nothing about the wait', () => {
    expect(describeAuthError(apiError('auth.account_locked'))).toEqual({
      key: 'login.error.lockedGeneric',
    });
    expect(
      describeAuthError(
        apiError('auth.device_locked', { retryAfterSeconds: 'soon' }),
      ),
    ).toEqual({ key: 'login.error.lockedGeneric' });
  });

  it('recognizes the throttled, offline and unfinished-setup causes', () => {
    expect(describeAuthError(apiError('rate_limited'))).toEqual({
      key: 'login.error.rateLimited',
    });
    expect(describeAuthError(apiError('network.unreachable'))).toEqual({
      key: 'login.error.network',
    });
    expect(describeAuthError(apiError('setup.required'))).toEqual({
      key: 'login.error.setupRequired',
    });
  });

  it('collapses every code it does not know into the generic message', () => {
    expect(describeAuthError(apiError('http.forbidden'))).toEqual({
      key: 'login.error.unexpected',
    });
    expect(describeAuthError(apiError('internal.unexpected'))).toEqual({
      key: 'login.error.unexpected',
    });
  });
});
