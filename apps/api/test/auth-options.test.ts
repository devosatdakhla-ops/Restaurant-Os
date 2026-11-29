import { describe, expect, it } from 'vitest';

import { durationToMs } from '../src/modules/auth/auth.options.js';

describe('durationToMs', () => {
  it('reads every unit the env schema accepts', () => {
    expect(durationToMs('1s')).toBe(1_000);
    expect(durationToMs('15m')).toBe(900_000);
    expect(durationToMs('12h')).toBe(43_200_000);
    expect(durationToMs('7d')).toBe(604_800_000);
  });

  it('refuses anything else', () => {
    expect(() => durationToMs('12')).toThrow(/duration/i);
    expect(() => durationToMs('twelve hours')).toThrow(/duration/i);
    expect(() => durationToMs('')).toThrow(/duration/i);
  });
});
