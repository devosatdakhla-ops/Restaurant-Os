import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import { DocumentLanguage } from '../../app/document-language.js';
import { initI18n } from '../../app/i18n.js';
import { readStoredLanguage } from '../../app/language.js';
import { LanguageSwitcher } from './language-switcher.js';

describe('language', () => {
  beforeEach(async () => {
    localStorage.clear();
    await (await initI18n()).changeLanguage('ar');
  });

  it('starts in Arabic, which reads right to left', () => {
    render(
      <>
        <DocumentLanguage />
        <LanguageSwitcher />
      </>,
    );

    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(screen.getByRole('button', { name: 'Français' })).toBeTruthy();
  });

  it('switches to French, mirrors the page and remembers the choice', async () => {
    render(
      <>
        <DocumentLanguage />
        <LanguageSwitcher />
      </>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Français' }));

    await waitFor(() => {
      expect(document.documentElement.lang).toBe('fr');
    });
    expect(document.documentElement.dir).toBe('ltr');
    expect(localStorage.getItem('ros.lang')).toBe('fr');
    expect(screen.getByRole('button', { name: 'العربية' })).toBeTruthy();
  });

  it('restores the language chosen on an earlier visit', () => {
    localStorage.setItem('ros.lang', 'fr');

    expect(readStoredLanguage()).toBe('fr');
  });

  it('falls back to Arabic when nothing usable was stored', () => {
    expect(readStoredLanguage()).toBe('ar');

    localStorage.setItem('ros.lang', 'klingon');

    expect(readStoredLanguage()).toBe('ar');
  });
});
