import { describe, expect, it } from 'vitest';

import { AppError } from './app-error.js';
import { ERROR_CODES } from './codes.js';

describe('AppError', () => {
  it('carries a stable code, a message, optional details and an optional cause', () => {
    const cause = new Error('socket hung up');
    const error = new AppError(ERROR_CODES.validationFailed, 'Invalid input', {
      details: [{ path: 'qty' }],
      cause,
    });

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('AppError');
    expect(error.code).toBe(ERROR_CODES.validationFailed);
    expect(error.message).toBe('Invalid input');
    expect(error.details).toEqual([{ path: 'qty' }]);
    expect(error.cause).toBe(cause);
  });

  it('has no details and no cause unless given', () => {
    const error = new AppError(
      ERROR_CODES.internalUnexpected,
      'Something broke',
    );

    expect(error.details).toBeUndefined();
    expect('cause' in error).toBe(false);
  });

  it('keeps a stack trace that points at the place it was created', () => {
    const error = new AppError(ERROR_CODES.validationFailed, 'Invalid input');

    expect(error.stack).toContain('app-error.test.ts');
  });
});
