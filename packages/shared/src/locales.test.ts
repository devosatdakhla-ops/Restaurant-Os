import { describe, expect, it } from 'vitest';

import { DIRECTION_BY_LANG, toLang } from './locales.js';

describe('toLang', () => {
  it('accepts the languages the product speaks', () => {
    expect(toLang('ar')).toBe('ar');
    expect(toLang('fr')).toBe('fr');
  });

  it('narrows a regional form to its language', () => {
    expect(toLang('ar-MA')).toBe('ar');
    expect(toLang('fr-MA')).toBe('fr');
  });

  it('falls back to Arabic, the first language, for anything else', () => {
    expect(toLang(undefined)).toBe('ar');
    expect(toLang('')).toBe('ar');
    expect(toLang('en-GB')).toBe('ar');
    expect(toLang('arabic')).toBe('ar');
  });
});

describe('DIRECTION_BY_LANG', () => {
  it('reads Arabic right to left and French left to right', () => {
    expect(DIRECTION_BY_LANG.ar).toBe('rtl');
    expect(DIRECTION_BY_LANG.fr).toBe('ltr');
  });
});
