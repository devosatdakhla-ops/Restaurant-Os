/**
 * An amount of money in minor units (centimes). A branded integer: TypeScript
 * refuses a plain number where an amount is required, and nothing can carry a
 * fraction of a centime. 1 dirham is `minor(100)`.
 */
export type Minor = number & { readonly __brand: 'Minor' };

/** Builds an amount from a whole number of centimes. Throws on anything else. */
export function minor(cents: number): Minor {
  if (!Number.isSafeInteger(cents)) {
    throw new RangeError(
      `Money must be a safe integer number of centimes, got ${cents}`,
    );
  }
  // JavaScript has a negative zero; an amount has not. Normalize so two zeros are always equal.
  return (cents === 0 ? 0 : cents) as Minor;
}

/** Sums amounts. Throws if the total leaves the range that integers hold exactly. */
export function sumMinors(amounts: readonly Minor[]): Minor {
  let total = 0;
  for (const amount of amounts) {
    total += amount;
  }
  return minor(total);
}
