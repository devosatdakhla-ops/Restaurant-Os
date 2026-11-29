import { describe, expect, it } from 'vitest';

import { minor, sumMinors } from './money.js';

describe('minor', () => {
  it('accepts a safe integer, including zero and a negative refund', () => {
    expect(minor(1234)).toBe(1234);
    expect(minor(0)).toBe(0);
    expect(minor(-500)).toBe(-500);
  });

  it.each([1.5, -0.25, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53])(
    'rejects %s, which is not a safe integer',
    (value) => {
      expect(() => minor(value)).toThrow(RangeError);
    },
  );
});

describe('sumMinors', () => {
  it('sums an empty list to zero', () => {
    expect(sumMinors([])).toBe(0);
  });

  it('sums amounts and keeps refunds negative', () => {
    expect(sumMinors([minor(1200), minor(-300), minor(45)])).toBe(945);
  });

  it('rejects a sum that leaves the safe range', () => {
    expect(() => sumMinors([minor(2 ** 53 - 1), minor(1)])).toThrow(RangeError);
  });
});
