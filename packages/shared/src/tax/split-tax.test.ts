import { describe, expect, it } from 'vitest';

import { minor } from '../money.js';
import {
  type BasisPoints,
  splitTaxExclusive,
  splitTaxInclusive,
} from './split-tax.js';

describe('splitTaxInclusive', () => {
  it('splits a tax-inclusive gross into net and tax', () => {
    // 120.00 MAD including 20% is 100.00 net and 20.00 tax.
    expect(splitTaxInclusive(minor(12000), 2000)).toEqual({
      net: minor(10000),
      tax: minor(2000),
    });
    // 110.00 including 10% is 100.00 net and 10.00 tax.
    expect(splitTaxInclusive(minor(11000), 1000)).toEqual({
      net: minor(10000),
      tax: minor(1000),
    });
  });

  it('rounds the net half away from zero and derives the tax, so the two always add up', () => {
    // 1.00 including 20%: 0.8333... becomes 0.83, leaving 0.17 of tax.
    expect(splitTaxInclusive(minor(100), 2000)).toEqual({
      net: minor(83),
      tax: minor(17),
    });
    // 0.03 including 20%: 0.025 rounds to 0.03, leaving no tax.
    expect(splitTaxInclusive(minor(3), 2000)).toEqual({
      net: minor(3),
      tax: minor(0),
    });
  });

  it('treats a zero rate as all net', () => {
    expect(splitTaxInclusive(minor(500), 0)).toEqual({
      net: minor(500),
      tax: minor(0),
    });
  });

  it('keeps the sign of a refund', () => {
    expect(splitTaxInclusive(minor(-12000), 2000)).toEqual({
      net: minor(-10000),
      tax: minor(-2000),
    });
  });

  it('rejects a rate outside 0% to 100%', () => {
    expect(() => splitTaxInclusive(minor(100), 10001 as BasisPoints)).toThrow(
      RangeError,
    );
    expect(() => splitTaxInclusive(minor(100), -1 as BasisPoints)).toThrow(
      RangeError,
    );
  });
});

describe('splitTaxExclusive', () => {
  it('adds tax on top of a net price', () => {
    expect(splitTaxExclusive(minor(10000), 2000)).toEqual({
      net: minor(10000),
      tax: minor(2000),
    });
  });

  it('rounds the tax half away from zero', () => {
    // 0.05 + 20% is exactly 0.01.
    expect(splitTaxExclusive(minor(5), 2000)).toEqual({
      net: minor(5),
      tax: minor(1),
    });
    // 0.25 + 14% is 0.035, which rounds to 0.04.
    expect(splitTaxExclusive(minor(25), 1400)).toEqual({
      net: minor(25),
      tax: minor(4),
    });
  });

  it('keeps the sign of a refund', () => {
    expect(splitTaxExclusive(minor(-10000), 2000)).toEqual({
      net: minor(-10000),
      tax: minor(-2000),
    });
  });
});
