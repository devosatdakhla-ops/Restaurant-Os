import { type Minor, minor } from '../money.js';
import { roundRatioHalfUp } from '../rounding.js';

/** Tax rate in basis points: 1000 is 10%. Validated at runtime, since rates come from stored data. */
export type BasisPoints = number;

/** A full rate. Rates are whole basis points from 0 to this value. */
export const WHOLE_RATE: BasisPoints = 10_000;

export interface LineTax {
  /** Amount without tax. */
  net: Minor;
  /** Tax included in the gross amount. */
  tax: Minor;
}

function assertRate(rate: BasisPoints): void {
  if (!Number.isInteger(rate) || rate < 0 || rate > WHOLE_RATE) {
    throw new RangeError(
      `Tax rate must be a whole number of basis points from 0 to ${WHOLE_RATE}, got ${rate}`,
    );
  }
}

/**
 * Splits a tax-inclusive amount into net and tax.
 *
 * Only the net is rounded; the tax is what remains. So `net + tax === gross`
 * always, with no rounding residue to place anywhere.
 */
export function splitTaxInclusive(gross: Minor, rate: BasisPoints): LineTax {
  assertRate(rate);
  const net = minor(roundRatioHalfUp(gross * WHOLE_RATE, WHOLE_RATE + rate));
  return { net, tax: minor(gross - net) };
}

/** Adds tax on top of a net amount: the tax is `net × rate`, rounded half away from zero. */
export function splitTaxExclusive(net: Minor, rate: BasisPoints): LineTax {
  assertRate(rate);
  return { net, tax: minor(roundRatioHalfUp(net * rate, WHOLE_RATE)) };
}
