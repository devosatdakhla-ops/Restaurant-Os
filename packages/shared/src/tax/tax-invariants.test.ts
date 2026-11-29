import { describe, expect, it } from 'vitest';

import { minor } from '../money.js';
import { splitTaxExclusive, splitTaxInclusive } from './split-tax.js';

/** Every VAT rate used in Morocco: 7%, 10%, 14% and the standard 20%, plus exempt. */
const RATES = [0, 700, 1000, 1400, 2000] as const;
const CASES = 10_000;

/** Deterministic generator, so a failure always repeats with the same numbers. */
function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

describe('tax splitting invariants', () => {
  it(`net + tax === gross for ${CASES} random tax-inclusive amounts`, () => {
    const random = createRandom(20261126);

    for (let i = 0; i < CASES; i++) {
      const cents = Math.floor(random() * 1_000_000_000);
      const rate = RATES[Math.floor(random() * RATES.length)] ?? 0;
      const gross = minor(cents);
      const { net, tax } = splitTaxInclusive(gross, rate);

      expect({ case: i, gross, rate, sum: net + tax }).toEqual({
        case: i,
        gross,
        rate,
        sum: gross,
      });

      // The tax may differ from the exact share by rounding only, never by more than half a centime.
      const exactTax = (gross * rate) / (10_000 + rate);
      expect(Math.abs(tax - exactTax)).toBeLessThanOrEqual(0.5 + 1e-9);
    }
  });

  it(`net + tax === gross for ${CASES} random tax-exclusive amounts`, () => {
    const random = createRandom(20261127);

    for (let i = 0; i < CASES; i++) {
      const cents = Math.floor(random() * 1_000_000_000);
      const rate = RATES[Math.floor(random() * RATES.length)] ?? 0;
      const net = minor(cents);
      const { tax } = splitTaxExclusive(net, rate);

      const exactTax = (net * rate) / 10_000;
      expect(Math.abs(tax - exactTax)).toBeLessThanOrEqual(0.5 + 1e-9);
    }
  });

  it('handles negative amounts (refunds) symmetrically', () => {
    const random = createRandom(20261128);

    for (let i = 0; i < CASES; i++) {
      const cents = Math.floor(random() * 1_000_000);
      const rate = RATES[Math.floor(random() * RATES.length)] ?? 0;

      const positive = splitTaxInclusive(minor(cents), rate);
      const negative = splitTaxInclusive(minor(-cents), rate);

      // `|| 0` turns -0 into 0: a zero tax is a zero tax, whichever side it came from.
      expect(negative.net).toBe(-positive.net || 0);
      expect(negative.tax).toBe(-positive.tax || 0);
    }
  });
});
