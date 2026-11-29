import { type Lang } from '@ros/shared/locales';
import i18next, { type i18n } from 'i18next';
import { initReactI18next } from 'react-i18next';

import ar from '../locales/ar/common.js';
import fr from '../locales/fr/common.js';
import { readStoredLanguage, storeLanguage } from './language.js';

const resources = { ar: { common: ar }, fr: { common: fr } } as const;

// Gives `t()` and `useTranslation()` exact key types, in every language.
declare module 'i18next' {
  interface CustomTypeOptions {
    resources: typeof resources;
    defaultNS: 'common';
  }
}

/** Starts i18next once, in the remembered language. Later calls only return it. */
export async function initI18n(): Promise<i18n> {
  if (!i18next.isInitialized) {
    await i18next.use(initReactI18next).init({
      resources,
      lng: readStoredLanguage(),
      fallbackLng: 'ar',
      defaultNS: 'common',
      // React escapes what it renders; a second escape would show &amp; on screen.
      interpolation: { escapeValue: false },
    });
  }
  return i18next;
}

/** Switches the whole interface and remembers the choice for the next visit. */
export async function switchLanguage(lang: Lang): Promise<void> {
  await i18next.changeLanguage(lang);
  storeLanguage(lang);
}
