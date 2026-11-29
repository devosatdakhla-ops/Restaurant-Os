import { DEFAULT_LANG, type Lang, LANGS, toLang } from '@ros/shared/locales';
import { Button } from '@ros/ui';
import { useTranslation } from 'react-i18next';

import { switchLanguage } from '../../app/i18n.js';

/** Offers the other language. The label is that language's own name. */
export function LanguageSwitcher() {
  const { t, i18n } = useTranslation();
  const current = toLang(i18n.language);
  const other: Lang = LANGS.find((lang) => lang !== current) ?? DEFAULT_LANG;

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => void switchLanguage(other)}
    >
      {t('language.other')}
    </Button>
  );
}
