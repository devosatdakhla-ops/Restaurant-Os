import { toLang } from '@ros/shared/locales';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { applyDocumentLanguage } from './language.js';

/** Keeps `<html lang dir>` in step with the active language. Rendered once, at the root. */
export function DocumentLanguage() {
  const { i18n } = useTranslation();
  const lang = toLang(i18n.language);

  useEffect(() => {
    applyDocumentLanguage(lang);
  }, [lang]);

  return null;
}
