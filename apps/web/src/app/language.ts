import {
  DEFAULT_LANG,
  DIRECTION_BY_LANG,
  type Lang,
  LANGS,
} from '@ros/shared/locales';

const STORAGE_KEY = 'ros.lang';

/** The language chosen on an earlier visit, or the default. Never throws. */
export function readStoredLanguage(): Lang {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored !== null && (LANGS as readonly string[]).includes(stored)) {
      return stored as Lang;
    }
  } catch {
    // Storage can be unavailable (private mode, quota). The default language still works.
  }
  return DEFAULT_LANG;
}

export function storeLanguage(lang: Lang): void {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Not remembering a preference is fine; failing to switch would not be.
  }
}

/** Points the document at the language: screen readers and layout both follow these. */
export function applyDocumentLanguage(lang: Lang): void {
  document.documentElement.lang = lang;
  document.documentElement.dir = DIRECTION_BY_LANG[lang];
}
