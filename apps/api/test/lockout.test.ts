import { describe, expect, it } from 'vitest';

import {
  lockSecondsForAttempt,
  secondsRemaining,
} from '../src/modules/auth/lockout.js';

describe('progressive lockout', () => {
  it('does not lock before the fifth wrong attempt', () => {
    expect(lockSecondsForAttempt(0)).toBeUndefined();
    expect(lockSecondsForAttempt(4)).toBeUndefined();
  });

  it('starts at 30 seconds and doubles up to 15 minutes', () => {
    expect(lockSecondsForAttempt(5)).toBe(30);
    expect(lockSecondsForAttempt(6)).toBe(60);
    expect(lockSecondsForAttempt(7)).toBe(120);
    expect(lockSecondsForAttempt(9)).toBe(480);
  });

  it('caps the lock at 15 minutes however many attempts come after', () => {
    expect(lockSecondsForAttempt(10)).toBe(900);
    expect(lockSecondsForAttempt(11)).toBe(900);
    expect(lockSecondsForAttempt(50)).toBe(900);
  });

  it('counts the seconds until a lock passes, at least one', () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    expect(secondsRemaining(new Date('2026-01-01T00:00:29.400Z'), now)).toBe(
      30,
    );
    expect(secondsRemaining(new Date('2026-01-01T00:00:00.400Z'), now)).toBe(1);
    // A stamp in the past (a lock that just expired) asks for no waiting.
    expect(secondsRemaining(new Date('2025-12-31T23:59:59.000Z'), now)).toBe(1);
  });
});
