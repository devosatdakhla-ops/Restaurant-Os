/** Languages the product speaks. Arabic first. */
export const LANGS = ['ar', 'fr'] as const;

export type Lang = (typeof LANGS)[number];

export const DEFAULT_LANG: Lang = 'ar';

/** Reading direction of each language. Every layout must follow it. */
export const DIRECTION_BY_LANG: Record<Lang, 'rtl' | 'ltr'> = {
  ar: 'rtl',
  fr: 'ltr',
};

/**
 * Narrows a language tag to one the product speaks. Accepts regional forms
 * such as `ar-MA`, and falls back to the default language for anything else.
 */
export function toLang(tag: string | undefined): Lang {
  if (tag !== undefined) {
    for (const lang of LANGS) {
      if (tag === lang || tag.startsWith(`${lang}-`)) {
        return lang;
      }
    }
  }
  return DEFAULT_LANG;
}
