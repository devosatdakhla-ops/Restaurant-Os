import { describe, expect, it } from 'vitest';

import { parseDirham } from './dirham.js';

/**
 * The dirham parser: the only door between the price the manager types and
 * the centimes the system stores. It reads digits, never floats.
 */
describe('parseDirham', () => {
  it('reads whole and fractional amounts, with a dot or a comma', () => {
    expect(parseDirham('25')).toBe(2500);
    expect(parseDirham('25.5')).toBe(2550);
    expect(parseDirham('25.50')).toBe(2550);
    expect(parseDirham('12,5')).toBe(1250);
    expect(parseDirham('0.99')).toBe(99);
    expect(parseDirham('0')).toBe(0);
  });

  it('tolerates the whitespace a paste leaves behind', () => {
    expect(parseDirham(' 25.50 ')).toBe(2550);
  });

  it('refuses what is not one amount', () => {
    expect(parseDirham('')).toBeUndefined();
    expect(parseDirham('25.555')).toBeUndefined();
    expect(parseDirham('12.')).toBeUndefined();
    expect(parseDirham('٤')).toBeUndefined();
    expect(parseDirham('-5')).toBeUndefined();
    expect(parseDirham('1 000')).toBeUndefined();
    expect(parseDirham('abc')).toBeUndefined();
  });

  it('refuses amounts wider than the schema holds', () => {
    expect(parseDirham('1000000')).toBeUndefined();
    expect(parseDirham('999999.99')).toBe(99_999_999);
  });
});
