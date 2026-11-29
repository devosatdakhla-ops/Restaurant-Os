import { describe, expect, it } from 'vitest';

import {
  currentUserSchema,
  passwordSignInSchema,
  pinSchema,
  pinSignInSchema,
} from './auth.js';

describe('pinSchema', () => {
  it('accepts 4 to 8 digits', () => {
    expect(pinSchema.safeParse('1234').success).toBe(true);
    expect(pinSchema.safeParse('12345678').success).toBe(true);
  });

  it('refuses anything that is not 4 to 8 digits', () => {
    expect(pinSchema.safeParse('123').success).toBe(false);
    expect(pinSchema.safeParse('123456789').success).toBe(false);
    expect(pinSchema.safeParse('12a4').success).toBe(false);
    expect(pinSchema.safeParse('١٢٣٤').success).toBe(false);
    expect(pinSchema.safeParse('').success).toBe(false);
  });
});

describe('pinSignInSchema', () => {
  it('accepts a PIN with an optional device', () => {
    const parsed = pinSignInSchema.parse({
      pin: '1234',
      deviceId: '0d3bd13f-1b2e-4a3c-8a2d-3f0e4b5c6d7e',
    });
    expect(parsed.pin).toBe('1234');
  });

  it('refuses an unknown extra field', () => {
    expect(pinSignInSchema.safeParse({ pin: '1234', save: true }).success).toBe(
      false,
    );
  });
});

describe('passwordSignInSchema', () => {
  it('trims the address and stores it lower case', () => {
    const parsed = passwordSignInSchema.parse({
      email: '  OWNER@Example.COM ',
      password: 'long-enough-1',
    });
    expect(parsed.email).toBe('owner@example.com');
  });

  it('refuses a short or over-long password', () => {
    expect(
      passwordSignInSchema.safeParse({ email: 'a@b.co', password: 'short' })
        .success,
    ).toBe(false);
    expect(
      passwordSignInSchema.safeParse({
        email: 'a@b.co',
        password: 'x'.repeat(73),
      }).success,
    ).toBe(false);
  });
});

describe('currentUserSchema', () => {
  it('round-trips the shape the routes answer', () => {
    const user = {
      id: '0d3bd13f-1b2e-4a3c-8a2d-3f0e4b5c6d7e',
      displayName: 'هدى',
      email: null,
      branchId: null,
      deviceId: null,
      roles: ['cashier'],
    };
    expect(currentUserSchema.parse(user)).toEqual(user);
  });
});
