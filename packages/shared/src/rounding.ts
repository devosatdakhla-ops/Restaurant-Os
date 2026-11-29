function assertSafeInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${name} must be a safe integer, got ${value}`);
  }
}

/** Rounds half away from zero: 2.5 becomes 3, and -2.5 becomes -3. */
export function roundHalfUp(value: number): number {
  return Math.sign(value) * Math.round(Math.abs(value));
}

/**
 * Rounds `numerator / denominator` half away from zero, exactly.
 *
 * The division is done in whole numbers, so binary floating point cannot push
 * a value across the half the way `Math.round(1.005 * 100)` lands on 100.
 */
export function roundRatioHalfUp(
  numerator: number,
  denominator: number,
): number {
  if (!Number.isSafeInteger(denominator) || denominator <= 0) {
    throw new RangeError(
      `denominator must be a positive safe integer, got ${denominator}`,
    );
  }
  assertSafeInteger(numerator, 'numerator');

  const dividend = BigInt(numerator);
  const divisor = BigInt(denominator);
  const sign = dividend < 0n ? -1n : 1n;
  // For a non-negative dividend, BigInt division truncates, which is the floor we need.
  const rounded = (2n * sign * dividend + divisor) / (2n * divisor);
  return Number(sign * rounded);
}
