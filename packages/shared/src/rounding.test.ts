import { describe, expect, it } from 'vitest';

import { roundHalfUp, roundRatioHalfUp } from './rounding.js';

describe('roundHalfUp', () => {
  it.each([
    [0.5, 1],
    [1.5, 2],
    [2.5, 3],
    [0.49, 0],
    [1.49, 1],
    [0, 0],
    [-0.5, -1],
    [-1.5, -2],
    [-2.5, -3],
    [-1.49, -1],
  ])('rounds %s half away from zero to %s', (value, expected) => {
    expect(roundHalfUp(value)).toBe(expected);
  });

  it('does not round 0.49999999999999994 up', () => {
    // Adding 0.5 to this value gives exactly 1.0 in binary floating point.
    expect(roundHalfUp(0.49999999999999994)).toBe(0);
  });
});

describe('roundRatioHalfUp', () => {
  it.each([
    [1, 2, 1],
    [3, 2, 2],
    [5, 2, 3],
    [7, 2, 4],
    [-1, 2, -1],
    [-3, 2, -2],
    [0, 7, 0],
    [10000, 12000, 1],
    [25000, 12000, 2],
    [20000, 3, 6667],
    [1, 3, 0],
    [2, 3, 1],
  ])(
    'rounds %s / %s half away from zero to %s',
    (numerator, denominator, expected) => {
      expect(roundRatioHalfUp(numerator, denominator)).toBe(expected);
    },
  );

  it('is exact where binary floating point drifts', () => {
    // In floating point 1.005 * 100 is 100.49999999999999, which rounds down.
    expect(Math.round(1.005 * 100)).toBe(100);
    expect(roundRatioHalfUp(1005, 10)).toBe(101);
  });

  it('rejects inputs it cannot round exactly', () => {
    expect(() => roundRatioHalfUp(1, 0)).toThrow(/denominator/);
    expect(() => roundRatioHalfUp(1.5, 2)).toThrow(/integer/);
    expect(() => roundRatioHalfUp(2 ** 53, 2)).toThrow(/safe/);
  });
});
