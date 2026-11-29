import { describe, expect, it } from 'vitest';

import { formatMoney } from './format-money.js';
import { type Minor, minor } from './money.js';

/** Number part alone, formatted by the engine's own Moroccan data. */
function moroccanNumber(lang: 'ar' | 'fr', value: number): string {
  const formatter = new Intl.NumberFormat(`${lang}-MA`, {
    numberingSystem: 'latn',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return formatter.format(value);
}

describe('formatMoney', () => {
  it('always uses Western digits, as written in Morocco', () => {
    expect(formatMoney(minor(123450), 'ar')).not.toMatch(/[\u0660-\u0669]/);
    expect(formatMoney(minor(123450), 'fr')).not.toMatch(/[\u0660-\u0669]/);
    expect(formatMoney(minor(123450), 'ar')).toMatch(/[0-9]/);
  });

  it('follows the Moroccan number format for each language', () => {
    expect(formatMoney(minor(123450), 'ar')).toContain(
      moroccanNumber('ar', 1234.5),
    );
    expect(formatMoney(minor(123450), 'fr')).toContain(
      moroccanNumber('fr', 1234.5),
    );
  });

  it('names the currency in each language', () => {
    expect(formatMoney(minor(123450), 'ar')).toContain('د.م.');
    expect(formatMoney(minor(123450), 'fr')).toContain('MAD');
  });

  it('always shows two decimals', () => {
    expect(formatMoney(minor(500), 'fr')).toContain(moroccanNumber('fr', 5));
    expect(formatMoney(minor(0), 'fr')).toContain(moroccanNumber('fr', 0));
    expect(formatMoney(minor(123456789), 'ar')).toContain(
      moroccanNumber('ar', 1234567.89),
    );
  });

  it('marks a refund with a minus sign', () => {
    expect(formatMoney(minor(-1250), 'fr')).toMatch(/-/);
    expect(formatMoney(minor(-1250), 'ar')).toMatch(/-/);
  });

  it('rejects an amount that is not in centimes', () => {
    expect(() => formatMoney(12.5 as Minor, 'fr')).toThrow(RangeError);
  });
});
