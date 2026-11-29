/**
 * The price the manager types is in dirhams, and the price the system stores
 * is in centimes — an integer, so the money math never meets a float. This
 * parser is the only door between the two: it reads the text as digits, not
 * as a float, so `25.10` arrives as 2510 and never as 2509.99999.
 */

/** The widest price the schemas accept, in centimes. */
const MAX_MINOR = 99_999_999;

/**
 * A dirham amount as typed on the keyboard: `12`, `12.5`, `12,50` — a comma
 * is what a French keyboard leaves behind, and it means the same dot.
 * Answers the centimes, or `undefined` when the text is not one amount.
 */
export function parseDirham(text: string): number | undefined {
  const match = /^(\d{1,6})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  if (match === null) {
    return undefined;
  }
  const whole = match[1] ?? '0';
  const fraction = match[2] ?? '';
  const centimes = Number(whole) * 100 + Number(fraction.padEnd(2, '0') || '0');
  if (centimes > MAX_MINOR) {
    return undefined;
  }
  return centimes;
}
